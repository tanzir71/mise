-- Allow a shop to enable matching independently of order and refund access.
-- Earlier policy shapes leave matching disabled. Existing keys keep their grants.
alter table private.operator_work drop constraint operator_work_subject_check,
 add constraint operator_work_subject_check check(subject in ('order','chat','supplier','member','stock','payment'));
create trigger operator_payment_handoff after update or delete on public.payments
 for each row execute function private.operator_handoff('payment');
create trigger operator_supplier_handoff after update or delete on public.suppliers
 for each row execute function private.operator_handoff('supplier');

create or replace function private.manage_operator(p_outlet_id public.ulid,p_action text,p_revision bigint,p_value jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare scope jsonb:=private.owner_task_access(p_outlet_id); b public.ulid:=scope->>'businessId'; actor public.ulid:=scope->>'memberId';
 o public.ulid:=p_outlet_id; cfg jsonb; version bigint; w public.ulid; result jsonb;
begin
 if p_action is null or p_action not in ('read','save','take') then raise invalid_parameter_value; end if;
 if p_action<>'read' then
   perform 1 from public.outlets where id=o for update;
   if scope is distinct from private.owner_task_access(o) then raise insufficient_privilege;end if;
 end if;
 select settings,revision into cfg,version from private.operator_rules where outlet_id=o;
 cfg:=coalesce(cfg,private.operator_default());version:=coalesce(version,0);
 perform private.close_operator_work(o,'expired');
 perform private.close_operator_work(o,'revoked');
 if p_action<>'read' and p_revision is distinct from version then raise sqlstate 'PT409' using message='Refresh the current permissions.';end if;
 if p_action='save' then
   if p_value is null or not private.staff_exact(p_value::json,array['cap','discountBps','modes','paused','quietEnd','quietStart','refundCap'])
    or jsonb_typeof(p_value->'paused') is distinct from 'boolean'
    or not (private.staff_exact((p_value->'modes')::json,array['courier','order','refund','reply','staff','supplier'])
      or private.staff_exact((p_value->'modes')::json,array['courier','order','refund','reply','staff','status','stock','supplier'])
      or private.staff_exact((p_value->'modes')::json,array['courier','order','payment','refund','reply','staff','status','stock','supplier']))
    or exists(select 1 from jsonb_each(p_value->'modes') where value not in ('"watch"','"ask"','"alone"'))
    or not private.operator_integer(p_value->'cap',9007199254740991) or not private.operator_integer(p_value->'refundCap',9007199254740991)
    or not private.operator_integer(p_value->'discountBps',10000)
    or not private.operator_integer(p_value->'quietStart',1439) or not private.operator_integer(p_value->'quietEnd',1439)
    then raise invalid_parameter_value using message='Check all six permissions and limits.';end if;
   perform private.close_operator_work(o,'policy');
   perform private.operator_audit(b,o,actor,'member','operator.settings',cfg,p_value);
   version:=version+1;cfg:=p_value;
   insert into private.operator_rules values(b,o,version,cfg)
     on conflict(outlet_id) do update set settings=excluded.settings,revision=excluded.revision;
 elsif p_action='take' then
   if p_value is not null then
    select id into strict w from private.operator_work where id=(p_value#>>'{}')::public.ulid and outlet_id=o and closed_at is null;
   end if;
   perform private.close_operator_work(o,'person',w);
   perform private.operator_audit(b,o,actor,'member','operator.take_over',null,jsonb_build_object('requestId',w));
 end if;
 select jsonb_build_object('scope',scope,'revision',version,'settings',cfg,'currency',s.currency,'timezone',s.timezone,
  'work',coalesce((select jsonb_agg(row_data order by active desc,stamp desc) from (
   select x.closed_at is null as active,coalesce(x.closed_at,x.expires_at) stamp,
    jsonb_build_object('id',x.id,'agentJson',m.name::text,'label',x.label,'subject',x.subject,'subjectId',x.subject_id,
      'kind',x.original->>'kind','state',coalesce(x.reason,case when d.decision='no' then 'declined'
          when x.task_id is not null and d.decision is distinct from 'allow' then 'waiting' else 'ready' end),
      'at',floor(extract(epoch from coalesce(x.closed_at,x.expires_at))*1000)::bigint) row_data
   from private.operator_work x join public.members m on m.id=x.agent_id left join private.owner_task_states d on d.task_id=x.task_id
   where x.outlet_id=o order by active desc,stamp desc limit 100
  ) activity),'[]'::jsonb)) into result from public.outlets s where s.id=o;
 return result;
end $$;

create or replace function private.operator_key(p_outlet_id public.ulid,p_agent_id public.ulid,p_name text,p_hash text,p_tools text[],p_expiry public.utc_ms)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare scope jsonb:=private.owner_task_access(p_outlet_id);b public.ulid:=scope->>'businessId';actor public.ulid:=scope->>'memberId';
 o public.ulid:=p_outlet_id;agent public.ulid:=p_agent_id;stamp bigint:=floor(extract(epoch from clock_timestamp())*1000);
 allowed text[]:=array['start_shift','end_shift','ping','next_tasks','wait_for_work','read_chat','reply','ask_human','note','hand_over','undo',
   'create_order','confirm_order','update_order_status','update_stock','book_courier','match_payment','draft_supplier_order'];
begin
 if scope->>'role'<>'owner' then raise insufficient_privilege;end if;
 perform 1 from public.outlets where id=o for update;
 if scope is distinct from private.owner_task_access(o) then raise insufficient_privilege;end if;
 if agent is not null then
   if p_name is null and p_hash is null and p_tools is null and p_expiry is null and exists(
     select 1 from private.operator_keys where agent_id=agent and outlet_id=o and revoked_at is not null
   ) then return jsonb_build_object('agentId',agent,'outletId',o,'revoked',true);end if;
   if p_name is not null or p_hash is not null or p_tools is not null or p_expiry is not null then raise invalid_parameter_value;end if;
   update private.operator_keys set revoked_at=clock_timestamp(),shift_id=null where agent_id=agent and outlet_id=o and revoked_at is null;
   if not found then raise insufficient_privilege;end if;
   update public.members set active=false,updated_at=greatest(stamp,updated_at) where id=agent and role='agent' and business_id=b;
   perform private.operator_audit(b,o,actor,'member','operator.revoke',null,jsonb_build_object('agentId',agent));
   return jsonb_build_object('agentId',agent,'outletId',o,'revoked',true);
 end if;
 if p_hash is null or p_hash!~'^[0-9a-f]{64}$' or p_expiry is null or p_expiry<=stamp or p_expiry>stamp+7776000000
   or p_name is null or length(btrim(p_name)) not between 1 and 80 or p_tools is null or cardinality(p_tools) not between 1 and 32
   or not p_tools<@allowed or not array['start_shift','end_shift','ping']<@p_tools
   or cardinality(p_tools)<>(select count(distinct t) from unnest(p_tools) t) then raise invalid_parameter_value;end if;
 -- A repeat after a lost enrollment response must identify the same agent.
 select k.agent_id into agent from private.operator_keys k join public.members m on m.id=k.agent_id
   where k.outlet_id=o and k.fingerprint=p_hash and k.tools=p_tools and k.revoked_at is null
   and k.expires_at=to_timestamp(p_expiry::double precision/1000) and m.active and m.role='agent'
   and m.name::json#>>'{}'=btrim(p_name);
 if found then return jsonb_build_object('agentId',agent,'outletId',o,'expiresAt',p_expiry,'tools',p_tools);end if;
 agent:=private.public_order_attempt_id(sha256(convert_to(gen_random_uuid()::text,'UTF8')));
 insert into public.members(id,business_id,name,role,permissions,created_at,updated_at)
 values(agent,b,to_json(btrim(p_name)),'agent','{}',stamp,stamp);
 insert into public.member_outlets(business_id,member_id,outlet_id) values(b,agent,o);
 insert into private.operator_keys(agent_id,business_id,outlet_id,fingerprint,tools,expires_at)
 values(agent,b,o,p_hash,p_tools,to_timestamp(p_expiry::double precision/1000));
 perform private.operator_audit(b,o,actor,'member','operator.connect',null,jsonb_build_object('agentId',agent,'tools',p_tools,'expiresAt',p_expiry));
 return jsonb_build_object('agentId',agent,'outletId',o,'expiresAt',p_expiry,'tools',p_tools);
end $$;

-- Only the recorded receipt and source fingerprints can authorize a match.
-- Use the same order, sale and khata candidate predicates as the human view.
create function private.operator_payment_options(business public.ulid,outlet public.ulid,payment public.ulid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare source json:=private.payment_source_projection(payment);rows jsonb;page_size int:=5;
begin
 if source->>'outletId' is distinct from outlet or source->>'businessId' is distinct from business
   or source->>'status' is distinct from 'unmatched' then return null;end if;
 with recorded as materialized ((
  select s.created_at as at,s.id as financial_id,case when s.order_id is null then 'sale' else 'order' end kind,
   c.target
  from public.sales s cross join lateral(select private.payment_match_target(business,outlet,case when s.order_id is null then 'sale' else 'order' end,coalesce(s.order_id,s.id)) target offset 0) c
  where s.business_id=business and s.outlet_id=outlet and s.amount=(source->>'amount')::bigint and s.currency=source->>'currency'
   and s.method=source->>'method' and s.voided_at is null and s.method<>'credit' and s.closing_id is null
   and private.confirmation_json_equal(s.method_name,(source->>'methodNameJson')::json)
   and not exists(select 1 from private.payment_source_states m where m.financial_kind='sale' and m.financial_id=s.id and m.payment_id<>payment)
   and c.target is not null and c.target->>'financialId'=s.id::text order by s.created_at desc,kind desc,s.id desc limit page_size)
  union all
  (select e.created_at,e.id,'credit',c.target from public.credit_entries e
   cross join lateral(select private.payment_match_target(business,outlet,'credit',e.id) target offset 0) c
  where e.business_id=business and e.outlet_id=outlet and e.amount=(source->>'amount')::bigint and e.currency=source->>'currency'
   and e.type='payment' and e.reversal_of is null and private.confirmation_json_equal(e.method_name,(source->>'methodNameJson')::json)
   and(case when private.confirmation_json_equal(e.method_name,'"Cash"'::json) then 'cash' when private.confirmation_json_equal(e.method_name,'"Card"'::json) then 'card' else 'wallet' end)=source->>'method'
   and not exists(select 1 from private.payment_source_states m where m.financial_kind='credit' and m.financial_id=e.id and m.payment_id<>payment)
   and c.target is not null order by e.created_at desc,e.id desc limit page_size)

 ) select coalesce(jsonb_agg(x.target order by x.at desc,x.kind desc,x.financial_id desc),'[]'::jsonb) into rows
 from (select * from recorded order by at desc,kind desc,financial_id desc limit page_size) x;
 return jsonb_build_object('id',payment,'revision',source->'revision','fingerprint',source->>'fingerprint',
   'amount',source->'amount','currency',source->>'currency','receivedAt',source->'receivedAt',
   'method',source->>'method','methodNameJson',source->>'methodNameJson','targets',rows);
end $$;
revoke all on function private.operator_payment_options(public.ulid,public.ulid,public.ulid) from public,anon,authenticated,service_role;

create or replace function private.operator_queue(k private.operator_keys) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare view_data jsonb;
begin
 select jsonb_build_object(
 'currency',(select currency from public.outlets where id=k.outlet_id),
 'catalogue',case when 'create_order'=any(k.tools) then coalesce((select jsonb_agg(x) from (
   select i.id,i.name::text as "nameJson",i.unit::text as "unitJson",i.price as "unitPrice"
   from public.items i where i.outlet_id=k.outlet_id and i.available and not i.is_sample and i.price>0
   order by i.id limit 100) x),'[]'::jsonb) else '[]'::jsonb end,
 'orders',case when k.tools && array['confirm_order','update_order_status','book_courier'] then coalesce((select jsonb_agg(x) from (
   select r.id,r.revision,r.number,r.status,r.type,r.business_type as "businessType",r.total,r.currency
   from public.orders r where r.outlet_id=k.outlet_id and r.status not in ('cancelled','returned','done','delivered','collected')
   order by r.updated_at desc,r.id limit 100) x),'[]'::jsonb) else '[]'::jsonb end,
 'stock',case when 'update_stock'=any(k.tools) then coalesce((select jsonb_agg(x) from (
   select s.id,s.revision,s.name::text as "nameJson",s.unit::text as "unitJson",s.on_hand as "onHand"
   from public.stock_items s where s.outlet_id=k.outlet_id and s.archived_at is null
   order by s.updated_at desc,s.id limit 100) x),'[]'::jsonb) else '[]'::jsonb end,
 'payments',case when 'match_payment'=any(k.tools) then coalesce((select jsonb_agg(
   private.operator_payment_options(k.business_id,k.outlet_id,q.payment_id) order by q.received_at desc,q.payment_id)
   from (select s.payment_id,p.received_at from private.payment_source_states s join public.payments p on p.id=s.payment_id
     where s.outlet_id=k.outlet_id and s.reason is null and s.match_kind is null
     order by p.received_at desc,s.payment_id limit 20) q),'[]'::jsonb) else '[]'::jsonb end,
 'supplierItems',case when 'draft_supplier_order'=any(k.tools) then coalesce((select jsonb_agg(q) from (
    select s.id as "supplierId",s.name::text as "supplierJson",s.revision as "supplierRevision",
       i.id as "itemId",i.name::text as "nameJson",i.unit::text as "unitJson",i.revision as "itemRevision",
       i.on_hand as "onHand",i.target,i.pack_size as "packSize"
    from public.stock_items i join public.suppliers s on s.id=i.supplier_id and s.outlet_id=i.outlet_id
    where s.outlet_id=k.outlet_id and s.archived_at is null and i.archived_at is null
    order by i.on_hand<=i.low_at desc,i.id limit 100) q),'[]'::jsonb) else '[]'::jsonb end,
 'chats',case when 'read_chat'=any(k.tools) then coalesce((select jsonb_agg(x) from (
   select i.id,i.revision,i.title::text as "titleJson" from public.inbox_items i
   where i.outlet_id=k.outlet_id and not i.archived and i.kind in ('unclassified','question','order')
   order by i.updated_at desc,i.id limit 50) x),'[]'::jsonb) else '[]'::jsonb end,
 'holds',coalesce((select jsonb_agg(x) from (
   select w.id,w.subject,w.subject_id as "subjectId",w.original->>'kind' as kind,w.task_id as "taskId",
    case when d.decision='no' then 'declined' when w.task_id is null or d.decision='allow' then 'ready' else 'waiting' end state
   from private.operator_work w left join private.owner_task_states d on d.task_id=w.task_id
   where w.agent_id=k.agent_id and w.outlet_id=k.outlet_id and w.closed_at is null and w.expires_at>clock_timestamp()
   order by w.id limit 100) x),'[]'::jsonb),
 'inbox',coalesce((select jsonb_agg(x) from (
   select r.id,r.op,t.status,d.decision from private.operator_receipts r join public.tasks t on t.id=r.task_id
   left join private.owner_task_states d on d.task_id=r.task_id
   where r.agent_id=k.agent_id and r.withdrawn_at is null order by r.at desc,r.id limit 50) x),'[]'::jsonb)
 ) into view_data;
 return view_data||jsonb_build_object('cursor',encode(sha256(convert_to(view_data::text,'UTF8')),'hex'));
end $$;

create function private.operator_money(currency text,amount numeric) returns text
language sql immutable strict security invoker set search_path='' as $$
 select currency||' '||case
     when currency in ('BDT','INR') then to_char(amount/100,'FM99,99,99,99,99,99,990.00')
     when currency='IDR' then translate(to_char(amount/100,'FM999,999,999,999,990.00'),',.','.,')
     when currency in ('USD','KES') then to_char(amount/100,'FM999,999,999,999,990.00')
     else amount||' minor units' end
$$;
revoke all on function private.operator_money(text,numeric) from public,anon,authenticated,service_role;


-- Link metadata only. The observed source and the exact recorded receipt
-- must both still exist. Neither matching nor undo can write a financial row.
create function private.operator_link_receipt(k private.operator_keys,outlet public.outlets,args jsonb,prev private.operator_receipts)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare undoing boolean:=prev.id is not null; spec jsonb:=coalesce(prev.original,args);
 payment public.ulid:=spec->>'paymentId'; receipt public.ulid:=spec->>'targetId'; kind text:=spec->>'targetKind';
 req public.ulid:=args->>'requestId'; b public.ulid:=k.business_id; o public.ulid:=k.outlet_id;
 state private.payment_source_states; before_image json; after_image json; candidate json; stamp bigint;
 review jsonb; details text; ev public.ulid:=private.public_order_attempt_id(sha256(convert_to(gen_random_uuid()::text,'UTF8')));
begin
 if not private.staff_exact(spec::json,array['fingerprint','paymentId','requestId','revision','targetFingerprint','targetId','targetKind'])
   or not private.operator_integer(spec->'revision',9007199254740991) or kind not in ('order','sale','credit')
   or exists(select 1 from unnest(array['fingerprint','paymentId','targetFingerprint','targetId','targetKind']) f
     where jsonb_typeof(spec->f)<>'string') then raise invalid_parameter_value;end if;
 select * into state from private.payment_source_states s where s.payment_id=payment and s.outlet_id=o for update;
 if not found or state.revision>=9007199254740991 then raise insufficient_privilege;end if;
 perform 1 from public.payments p where p.id=payment and p.outlet_id=o for update;
 before_image:=private.payment_source_projection(payment);
 if undoing then
   if state.last_action_id<>prev.id or before_image->>'fingerprint' is distinct from prev.result->>'fingerprint'
     or before_image->>'status' is distinct from 'matched' then raise insufficient_privilege;end if;
 elsif before_image->>'status' is distinct from 'unmatched' or state.revision<>(spec->>'revision')::bigint
   or before_image->>'fingerprint' is distinct from spec->>'fingerprint' then raise insufficient_privilege;
 end if;
 if kind='order' then perform 1 from public.orders r where r.id=receipt and r.outlet_id=o for share;end if;
 if kind='credit' then perform 1 from public.credit_entries c where c.id=receipt and c.outlet_id=o for share;
 else perform 1 from public.sales s where s.outlet_id=o and (case when kind='order' then s.order_id else s.id end)=receipt for share;end if;
 candidate:=private.payment_match_target(b,o,kind,receipt);
 if candidate is null or candidate->>'fingerprint' is distinct from spec->>'targetFingerprint'
   or candidate->>'amount' is distinct from before_image->>'amount' or candidate->>'currency' is distinct from before_image->>'currency'
   or candidate->>'method' is distinct from before_image->>'method'
   or not private.confirmation_json_equal((candidate->>'methodNameJson')::json,(before_image->>'methodNameJson')::json)
   or exists(select 1 from private.payment_source_states s where s.payment_id<>payment
     and s.financial_kind=case when kind='credit' then 'credit' else 'sale' end and s.financial_id=candidate->>'financialId')
   then raise insufficient_privilege;end if;
 details:=case when undoing then 'Unlink ' else 'Link ' end||kind||' receipt '||receipt||chr(10)||
   (candidate->>'methodNameJson')||' · '||private.operator_money(candidate->>'currency',(candidate->>'amount')::numeric)||
   chr(10)||'The recorded payment stays unchanged.';
 review:=private.review_shop_action(outlet,k.agent_id,req,jsonb_build_object('kind','payment','op',case when undoing then 'undo' else 'match_payment' end,
   'revision',state.revision,'target',payment,'args',args),'payment',payment,'Payment · '||payment,(candidate->>'amount')::numeric,details);
 if review->>'state'<>'ready' then return review;end if;
 stamp:=floor(extract(epoch from clock_timestamp())*1000);
 update private.payment_source_states s set revision=s.revision+1,last_action_id=req,
  match_kind=case when not undoing then kind end,match_id=case when not undoing then receipt end,
  financial_kind=case when undoing then null when kind='credit' then 'credit' else 'sale' end,
  financial_id=case when not undoing then candidate->>'financialId' end,target=case when not undoing then candidate end
  where s.payment_id=payment;
 update public.payments p set order_id=case when not undoing and kind='order' then receipt end,
   sale_id=case when not undoing and kind='sale' then receipt end,credit_entry_id=case when not undoing and kind='credit' then receipt end,
   updated_at=stamp where p.id=payment;
 perform private.refresh_payment_source_task(payment);
 after_image:=private.payment_source_projection(payment);
 if after_image->>'status' is distinct from (case when undoing then 'unmatched' else 'matched' end) then raise invalid_parameter_value;end if;
 insert into public.events(id,business_id,outlet_id,actor_type,actor_id,command,before_data,after_data,at,undo_of)
 values(ev,b,o,'agent',k.agent_id,case when undoing then 'payment-source.undo' else 'payment-source.link' end,
  before_image,after_image,stamp,prev.result->>'eventId');
 return jsonb_build_object('state',case when undoing then 'undone' else 'matched' end,'eventId',ev,
   'paymentId',payment,'revision',state.revision+1,'fingerprint',after_image->>'fingerprint');
end $$;
revoke all on function private.operator_link_receipt(private.operator_keys,public.outlets,jsonb,private.operator_receipts)
 from public,anon,authenticated,service_role;


-- Prepare a recipient-specific message for the human delivery path. Only
-- M60's carrier integration can confirm a consignment. No invented booking,
-- sent timestamp, stock receipt or accounts payable entry is created here.
create function private.operator_dispatch(k private.operator_keys,outlet public.outlets,op text,args jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare o public.ulid:=k.outlet_id; req public.ulid:=args->>'requestId'; target_id public.ulid;
 supplier public.suppliers; item public.stock_items; ord public.orders; rev bigint;
 category text; subject_kind text; label_text text; total numeric; review jsonb;
 recipient text; prepared text; title text; stamp bigint; task public.ulid;
begin
 if args->>'currency' is distinct from outlet.currency then raise invalid_parameter_value;end if;
 if op='book_courier' then
   if not private.staff_exact(args::json,array['carrier','currency','fee','orderId','requestId','revision'])
     or not private.operator_integer(args->'revision',9007199254740991)
     or not private.operator_integer(args->'fee',9007199254740991)
     or jsonb_typeof(args->'carrier')<>'string' or length(btrim(args->>'carrier')) not between 1 and 80
     or (args->>'carrier')~'[[:cntrl:]]' or jsonb_typeof(args->'orderId')<>'string' then raise invalid_parameter_value;end if;
   target_id:=args->>'orderId'; rev:=(args->>'revision')::bigint; total:=(args->>'fee')::numeric;
   select * into ord from public.orders where id=target_id and outlet_id=o and revision=rev and type='delivery'
     and currency=outlet.currency and orders.total is not null and customer_phone is not null
     and status in ('confirmed','kitchen_seen','cooking','ready','packed','accepted','packing') for update;
   if not found or exists(select 1 from private.operator_receipts r join private.operator_keys a on a.agent_id=r.agent_id
       where a.outlet_id=o and r.op='book_courier' and r.withdrawn_at is null and r.original->>'orderId'=target_id)
     then raise insufficient_privilege;end if;
   category:='courier';subject_kind:='order';label_text:='Order · '||ord.number;
   title:='Book courier by hand · '||ord.number;
   prepared:='Carrier '||(args->'carrier')::text||' · fee '||private.operator_money(outlet.currency,total)||chr(10)||
     'Order '||ord.number||' · '||private.operator_money(outlet.currency,ord.total)||' · '||(ord.payment->>'status')||chr(10)||
     (ord.customer_name::json#>>'{}')||' · '||ord.customer_phone||chr(10)||(ord.address::json#>>'{}');
 else
   if not private.staff_exact(args::json,array['currency','itemId','itemRevision','quantity','requestId','supplierId','supplierRevision','unitPrice'])
     or not private.operator_integer(args->'supplierRevision',9007199254740991)
     or not private.operator_integer(args->'itemRevision',9007199254740991)
     or not private.operator_integer(args->'quantity',10000) or (args->>'quantity')::int=0
     or not private.operator_integer(args->'unitPrice',9007199254740991) or (args->>'unitPrice')::bigint=0
     or jsonb_typeof(args->'supplierId')<>'string' or jsonb_typeof(args->'itemId')<>'string' then raise invalid_parameter_value;end if;
   target_id:=args->>'supplierId'; rev:=(args->>'supplierRevision')::bigint;
   select * into strict supplier from public.suppliers where id=target_id and outlet_id=o and archived_at is null and revision=rev for share;
   select * into strict item from public.stock_items where supplier_id=target_id and outlet_id=o and archived_at is null
     and id=args->>'itemId' and revision=(args->>'itemRevision')::bigint for share;
   total:=(args->>'quantity')::numeric*(args->>'unitPrice')::numeric;
   category:='supplier';subject_kind:='supplier';label_text:='Supplier · '||left(supplier.name::json#>>'{}',120);
   title:='Review supplier draft';recipient:=supplier.phone;
   prepared:='Hello '||(supplier.name::json#>>'{}')||', please confirm availability for '||
     (args->>'quantity')||' '||(item.unit::json#>>'{}')||' of '||(item.name::json#>>'{}')||
     ' at '||private.operator_money(outlet.currency,(args->>'unitPrice')::numeric)||' per unit. Quoted total '||
     private.operator_money(outlet.currency,total)||'.';
 end if;
 if prepared is null or length(prepared)>3000 then raise invalid_parameter_value;end if;
 review:=private.review_shop_action(outlet,k.agent_id,req,
   jsonb_build_object('kind',category,'op',op,'target',target_id,'revision',rev,'args',args),
   subject_kind,target_id,label_text,total,coalesce(recipient||chr(10),'')||to_json(prepared)::text);
 if review->>'state'<>'ready' then return review;end if;
 stamp:=floor(extract(epoch from clock_timestamp())*1000);
 task:=private.public_order_attempt_id(sha256(convert_to('operator-dispatch:'||k.agent_id||':'||req,'UTF8')));
 insert into public.tasks(id,business_id,outlet_id,kind,title,body,actions,assignee,status,due_at,created_at,updated_at)
 values(task,k.business_id,o,'chat',to_json(title),to_json(case when op='book_courier'
   then 'Check the current order before sharing. Send the request to your carrier, then confirm the consignment separately.'
   else 'Check the quote with this supplier before sending. Stock and balances stay unchanged.' end::text),
   '[]','owner','open',stamp,stamp,stamp);
 insert into private.owner_task_definitions values(task,k.business_id,o,'message',recipient,to_json(prepared),false,k.agent_id);
 return jsonb_build_object('state',case when op='book_courier' then 'manual_booking' else 'draft' end,'taskId',task);
end $$;
revoke all on function private.operator_dispatch(private.operator_keys,public.outlets,text,jsonb) from public,anon,authenticated,service_role;


alter function private.operator_command(text,text,jsonb) rename to operator_command_before_dispatch;
revoke all on function private.operator_command_before_dispatch(text,text,jsonb) from public,anon,authenticated,service_role;
create function private.operator_command(p_hash text,p_op text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare k private.operator_keys; outlet public.outlets; req public.ulid; old_action private.operator_receipts;
 prev private.operator_receipts; result jsonb; task public.ulid; stamp bigint;
begin
 if p_op is null or (p_op not in ('book_courier','draft_supplier_order','match_payment')
   and not (p_op='undo' and exists(select 1 from private.operator_receipts r join private.operator_keys a on a.agent_id=r.agent_id
    where a.fingerprint=p_hash and r.id=p_args->>'originalId' and r.op in ('book_courier','draft_supplier_order','match_payment'))))
   then return private.operator_command_before_dispatch(p_hash,p_op,p_args);end if;
 select s.* into outlet from public.outlets s join private.operator_keys a on s.id=a.outlet_id
   where a.fingerprint=p_hash and a.revoked_at is null and a.expires_at>clock_timestamp() for update of s;
 if not found or p_args is null or jsonb_typeof(p_args)<>'object' or octet_length(p_args::text)>16384
   or jsonb_typeof(p_args->'requestId') is distinct from 'string' then raise insufficient_privilege;end if;
 req:=(p_args->>'requestId')::public.ulid;
 perform private.operator_command_before_shop(p_hash,'check','{}');
 select * into strict k from private.operator_keys where fingerprint=p_hash and outlet_id=outlet.id;
 if k.shift_id is null or not p_op=any(k.tools)
   or not exists(select 1 from private.operator_rules where outlet_id=k.outlet_id and settings->'paused'='false')
   then raise insufficient_privilege;end if;
 select * into old_action from private.operator_receipts r where r.agent_id=k.agent_id and r.id=req;
 if found then
   if old_action.original<>p_args or old_action.op<>p_op then raise sqlstate 'PT409' using message='Use the original action.';end if;
   return old_action.result||jsonb_build_object('replayed',true,'withdrawn',old_action.withdrawn_at is not null);
 end if;
 if p_op='undo' then
   if not private.staff_exact(p_args::json,array['originalId','requestId']) or jsonb_typeof(p_args->'originalId')<>'string'
     then raise invalid_parameter_value;end if;
   select * into prev from private.operator_receipts r where r.agent_id=k.agent_id and r.id=p_args->>'originalId'
     and r.op in ('book_courier','draft_supplier_order','match_payment') and r.withdrawn_at is null for update;
   if not found or not prev.op=any(k.tools) then raise insufficient_privilege;end if;
 end if;
 if p_op='match_payment' or prev.op='match_payment' then
   result:=private.operator_link_receipt(k,outlet,p_args,prev);
 elsif p_op='undo' then
   if exists(select 1 from private.operator_work where id=req) then raise invalid_parameter_value;end if;
   perform 1 from public.tasks t where t.id=prev.task_id and t.outlet_id=k.outlet_id and t.status='open' for update;
   if not found or exists(select 1 from private.owner_task_states s where s.task_id=prev.task_id) then raise insufficient_privilege;end if;
   delete from private.owner_task_definitions where task_id=prev.task_id and created_by=k.agent_id;
   if not found then raise insufficient_privilege;end if;
   stamp:=floor(extract(epoch from clock_timestamp())*1000);
   update public.tasks set status='resolved',title=to_json('Withdrawn by operator'::text),updated_at=greatest(updated_at,stamp) where id=prev.task_id;
   result:=jsonb_build_object('state','withdrawn');
 else
   result:=private.operator_dispatch(k,outlet,p_op,p_args);
   task:=result->>'taskId';
 end if;
 if result->>'state' in ('waiting','declined') then return result;end if;
 if k.expires_at<=clock_timestamp() then raise insufficient_privilege;end if;
 if p_op='undo' then
   update private.operator_receipts set withdrawn_at=clock_timestamp() where agent_id=k.agent_id and id=prev.id;
   result:=result||jsonb_build_object('originalId',prev.id);
 end if;
 result:=result||jsonb_build_object('requestId',req);
 insert into private.operator_receipts(agent_id,id,op,original,result,task_id) values(k.agent_id,req,p_op,p_args,result,task);
 perform private.operator_audit(k.business_id,k.outlet_id,k.agent_id,'agent','operator.'||p_op,null,result);
 return result;
end $$;
revoke all on function private.operator_command(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.operator_command(text,text,jsonb) to service_role;
