-- Keep existing keys and shop settings least-privileged. Legacy six-mode
-- saves leave both new permissions off, even after an older client reconnects.
alter table private.operator_work drop constraint operator_work_subject_check,
 add constraint operator_work_subject_check check(subject in ('order','chat','supplier','member','stock'));
create trigger operator_stock_handoff after update or delete on public.stock_items
 for each row execute function private.operator_handoff('stock');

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
      or private.staff_exact((p_value->'modes')::json,array['courier','order','refund','reply','staff','status','stock','supplier']))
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
   'create_order','confirm_order','update_order_status','update_stock'];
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

-- Queue summaries use the same outlet and tool grants as the command. Include
-- their contents in the long-poll cursor. Never include phone or address here.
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
 'orders',case when k.tools && array['confirm_order','update_order_status'] then coalesce((select jsonb_agg(x) from (
   select r.id,r.revision,r.number,r.status,r.type,r.business_type as "businessType",r.total,r.currency
   from public.orders r where r.outlet_id=k.outlet_id and r.status not in ('cancelled','returned','done','delivered','collected')
   order by r.updated_at desc,r.id limit 100) x),'[]'::jsonb) else '[]'::jsonb end,
 'stock',case when 'update_stock'=any(k.tools) then coalesce((select jsonb_agg(x) from (
   select s.id,s.revision,s.name::text as "nameJson",s.unit::text as "unitJson",s.on_hand as "onHand"
   from public.stock_items s where s.outlet_id=k.outlet_id and s.archived_at is null
   order by s.updated_at desc,s.id limit 100) x),'[]'::jsonb) else '[]'::jsonb end,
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

-- A reservation pins the validated command and the precise description seen
-- in Inbox. Consume it only within the transaction that writes the change.
create function private.review_shop_action(outlet public.outlets,agent public.ulid,request_id public.ulid,
 cmd jsonb,subject_kind text,target public.ulid,label_text text,amount numeric,details text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare o public.ulid:=outlet.id; policy private.operator_rules; cfg jsonb; k text:=cmd->>'kind'; mode text;
 source_revision bigint:=(cmd->>'revision')::bigint;
 w private.operator_work; question public.ulid; decision text; stamp bigint; mins integer; start_at integer; end_at integer; local_time time;
begin
 select * into strict policy from private.operator_rules where outlet_id=o for share;
 cfg:=policy.settings;mode:=cfg->'modes'->>k;
 if mode is null or mode not in ('ask','alone') or cfg->'paused' is distinct from 'false'::jsonb
    or amount is null or amount<0 or amount>(cfg->>'cap')::numeric then raise insufficient_privilege;end if;
 cmd:=cmd||jsonb_build_object('details',details,'label',label_text,'amount',amount);
 perform private.close_operator_work(o,'expired');
 perform private.close_operator_work(o,'revoked');
 select * into w from private.operator_work where id=request_id for update;
 if found then
   if w.outlet_id<>o or w.agent_id<>agent or w.original<>cmd or w.rule_version<>policy.revision or w.closed_at is not null then
     raise sqlstate 'PT409' using message='This request changed or ended.';end if;
   if w.task_id is not null then
     perform 1 from public.tasks where id=w.task_id for update;
     select s.decision into decision from private.owner_task_states s where s.task_id=w.task_id;
   end if;

 end if;
 -- Recheck time after waiting for record and review locks, including overnight windows.
 local_time:=(clock_timestamp() at time zone outlet.timezone)::time;
 mins:=extract(hour from local_time)::int*60+extract(minute from local_time)::int;
 start_at:=(cfg->>'quietStart')::int;end_at:=(cfg->>'quietEnd')::int;
 if (start_at<end_at and mins>=start_at and mins<end_at) or (start_at>end_at and (mins>=start_at or mins<end_at))
    or w.expires_at<=clock_timestamp() then raise insufficient_privilege using message='Outside the allowed time.';end if;
 if w.id is null then
   if exists(select 1 from private.operator_work where outlet_id=o and subject=subject_kind and subject_id=target
        and (closed_at is null or (reason='person' and expires_at>clock_timestamp() and original->'revision'=cmd->'revision')))
      or (select count(*) from private.operator_work where outlet_id=o and closed_at is null)>=100 then
     raise sqlstate 'PT409' using message='Another request is in progress.';end if;
   stamp:=floor(extract(epoch from clock_timestamp())*1000);
   if mode='ask' then
     question:=private.public_order_attempt_id(sha256(convert_to('operator-review:'||request_id,'UTF8')));
     insert into public.tasks(id,business_id,outlet_id,kind,title,body,actions,assignee,status,due_at,created_at,updated_at)
      values(question,outlet.business_id,o,'question',to_json('Allow operator · '||replace(cmd->>'op','_',' ')||'?'),
       to_json(to_json(label_text)::text||' ('||target||', v'||source_revision||')'||chr(10)||details||chr(10)||'One action only. Expires in 15 minutes.'),
       '[{"kind":"operator-review"}]','owner','open',stamp+900000,stamp,stamp);
     insert into private.owner_task_definitions values(question,outlet.business_id,o,'decision',null,'""',false,agent);
   end if;
   insert into private.operator_work(id,business_id,outlet_id,agent_id,rule_version,subject,subject_id,label,original,task_id,expires_at)
    values(request_id,outlet.business_id,o,agent,policy.revision,subject_kind,target,label_text,cmd,question,clock_timestamp()+interval '15 minutes') returning * into w;
   perform private.operator_audit(outlet.business_id,o,agent,'agent','operator.propose',null,jsonb_build_object('requestId',request_id,
     'kind',k,'subjectId',target,'taskId',question,'amount',amount));
 end if;
 if mode='alone' or decision='allow' then
   perform private.close_operator_work(o,'used',request_id);
 end if;
 return jsonb_build_object('id',w.id,'taskId',w.task_id,'state',case when decision='no' then 'declined'
   when mode='ask' and decision is distinct from 'allow' then 'waiting' else 'ready' end);
end $$;
revoke all on function private.review_shop_action(public.outlets,public.ulid,public.ulid,jsonb,text,public.ulid,text,numeric,text)
 from public,anon,authenticated,service_role;

alter function private.operator_command(text,text,jsonb) rename to operator_command_before_shop;
revoke all on function private.operator_command_before_shop(text,text,jsonb) from public,anon,authenticated,service_role;

-- Only the server-to-server command handler receives a source snapshot. It
-- runs the shared shop commands and returns their projected changes. Repeat
-- every access, policy and source check under lock on the second call.
create function private.operator_shop(p_hash text,p_op text,p_args jsonb,plan jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
<<shop>>
declare
 k private.operator_keys; outlet public.outlets; business public.businesses; old_action private.operator_receipts;
 prev private.operator_receipts; undoing boolean:=p_op='undo'; op text:=p_op; expected text[];
 o public.ulid; req public.ulid; target public.ulid; rev bigint; category text; subject_kind text;
 label_text text; total numeric:=0; proposed jsonb; cmd jsonb; result jsonb; details text; source_json text;
 chat public.inbox_items; ord public.orders; stock public.stock_items; item public.items;
 line jsonb; catalogue json[]:='{}'; moves json; previous_event public.events; seq bigint;
 source_hash text; stamp bigint; event jsonb:=plan->'event'; changed jsonb:=plan->'changed'; movement jsonb:=plan->'movement';
begin
 select s.* into outlet from public.outlets s join private.operator_keys a on s.id=a.outlet_id
    where a.fingerprint=p_hash and a.revoked_at is null and a.expires_at>clock_timestamp() for update of s;
 if not found or p_args is null or jsonb_typeof(p_args)<>'object' or octet_length(p_args::text)>16384
   or jsonb_typeof(p_args->'requestId') is distinct from 'string' then raise insufficient_privilege;end if;
 o:=outlet.id;req:=(p_args->>'requestId')::public.ulid;
 -- The shared access check also locks the member and its outlet assignment.
 perform private.operator_command_before_shop(p_hash,'check','{}');
 select * into strict k from private.operator_keys where fingerprint=p_hash and outlet_id=o;
 if k.shift_id is null or p_op is null or not p_op=any(k.tools)
   or not exists(select 1 from private.operator_rules where outlet_id=o and settings->'paused'='false')
   then raise insufficient_privilege;end if;
 select * into old_action from private.operator_receipts r where r.agent_id=k.agent_id and r.id=req;
 if found then
   if old_action.original<>p_args or old_action.op<>p_op then raise sqlstate 'PT409' using message='Use the original action.';end if;
   return old_action.result||jsonb_build_object('replayed',true,'withdrawn',old_action.withdrawn_at is not null);
 end if;
 if undoing then
   select * into prev from private.operator_receipts r where r.agent_id=k.agent_id and r.id=p_args->>'originalId'
     and r.withdrawn_at is null and r.op in ('create_order','confirm_order','update_order_status','update_stock') for update;
   if not found or not prev.op=any(k.tools) then raise insufficient_privilege;end if;
   op:=prev.op;
 end if;
 expected:=case when undoing then array['originalId','requestId']
   when op='create_order' then array['address','chatId','currency','deliveryFee','lines','name','phone','requestId','revision','type']
   when op='confirm_order' then array['orderId','requestId','revision']
   when op='update_order_status' then array['orderId','requestId','revision','status']
   when op='update_stock' then array['note','quantity','reason','requestId','revision','stockId'] end;
 if expected is null or not private.staff_exact(p_args::json,expected) or
   (not undoing and not private.operator_integer(p_args->'revision',9007199254740991)) then raise invalid_parameter_value;end if;
 target:=case when undoing then prev.result->>'recordId' else coalesce(p_args->>'chatId',p_args->>'orderId',p_args->>'stockId') end;
 rev:=(case when undoing then prev.result->>'revision' else p_args->>'revision' end)::bigint;
 category:=case op when 'create_order' then 'order' when 'update_stock' then 'stock' else 'status' end;
 if not exists(select 1 from private.operator_rules where outlet_id=o and settings->'modes'->>category in ('ask','alone'))
   then raise insufficient_privilege;end if;
 select * into strict business from public.businesses where id=k.business_id for share;
 if op='create_order' and not undoing then
   subject_kind:='chat';
   select * into chat from public.inbox_items where id=target and outlet_id=o and revision=rev and not archived
     and kind in ('order','question','unclassified') for update;
   if not found or not 'read_chat'=any(k.tools) or exists(
     select 1 from private.operator_work where outlet_id=o and subject='chat' and subject_id=target and reason='used'
       and original->>'op'='create_order' and original->'revision'=p_args->'revision')
     then raise insufficient_privilege;end if;
   if p_args->>'currency' is distinct from outlet.currency or jsonb_typeof(p_args->'lines')<>'array'
     or jsonb_array_length(p_args->'lines') not between 1 and 20
     or p_args->>'type' not in ('pickup','delivery') or not private.operator_integer(p_args->'deliveryFee',9007199254740991)
     or exists(select 1 from unnest(array['address','name','phone','type','chatId']) f where jsonb_typeof(p_args->f)<>'string')
     or (p_args->>'type'='pickup' and (p_args->>'address'<>'' or p_args->'deliveryFee'<>'0'))
     then raise invalid_parameter_value;end if;
   label_text:='Chat · '||left(chat.title::json#>>'{}',120);
   total:=(p_args->>'deliveryFee')::numeric;
   for line in select value from jsonb_array_elements(p_args->'lines') loop
     if not private.staff_exact(line::json,array['itemId','quantity','unitPrice'])
       or not private.operator_integer(line->'quantity',10000) or (line->>'quantity')::int<=0
       or not private.operator_integer(line->'unitPrice',9007199254740991)
       or jsonb_typeof(line->'itemId')<>'string' then raise invalid_parameter_value;end if;
     select * into item from public.items where id=line->>'itemId' and outlet_id=o and available and not is_sample
       and price=(line->>'unitPrice')::bigint and price>0 for share;
     if not found then raise invalid_parameter_value;end if;
     catalogue:=array_append(catalogue,row_to_json(item));
     total:=total+item.price::numeric*(line->>'quantity')::int;
   end loop;
   select coalesce(max(sequence),0)+1 into seq from public.orders where outlet_id=o;
 elsif op='update_stock' then
   subject_kind:='stock';
   select * into stock from public.stock_items where id=shop.target and outlet_id=o and revision=rev and archived_at is null for update;
   if not found or (undoing and stock.event_id<>prev.result->>'eventId') then raise insufficient_privilege;end if;
   if not undoing and (jsonb_typeof(p_args->'quantity')<>'number' or jsonb_typeof(p_args->'note')<>'string'
     or length(p_args->>'note')>500 or p_args->>'reason' not in ('used','received','waste','count'))
     then raise invalid_parameter_value;end if;
   label_text:='Stock · '||left(stock.name::json#>>'{}',120);
   if undoing then
     -- Revision equality rules out a later count. Include only the original
     -- and the most recent preceding count which has not been reversed.
     select json_agg(m order by m.revision) into moves from public.stock_moves m
       where m.outlet_id=o and m.stock_item_id=target and (m.id=prev.result->>'moveId' or m.id=(
        select c.id from public.stock_moves c where c.stock_item_id=target and c.outlet_id=o and c.reason='count'
         and c.revision<rev and not exists(select 1 from public.stock_moves u where u.undo_of=c.id)
         order by c.revision desc limit 1));
   end if;
 else
   subject_kind:='order';
   select * into ord from public.orders where id=target and outlet_id=o and revision=rev and currency=outlet.currency
     and orders.total is not null for update;
   if not found or (undoing and ord.event_id<>prev.result->>'eventId') then raise insufficient_privilege;end if;
   label_text:='Order · '||ord.number;total:=ord.total;
   if undoing then
     select * into strict previous_event from public.events where id=ord.event_id and outlet_id=o and actor_type='agent'
        and actor_id=k.agent_id and order_id=ord.id and order_revision=rev;
   end if;
 end if;
 source_json:=json_build_object('business',business,'outlet',outlet,'actor',k.agent_id,'shift',k.shift_id,'op',op,
   'order',ord,'chat',chat,'sequence',seq,'items',catalogue,'stock',stock,'moves',moves,'previous',previous_event,
   'original',prev.result,'args',p_args)::text;
 source_hash:=encode(sha256(convert_to(source_json,'UTF8')),'hex');
 stamp:=floor(extract(epoch from clock_timestamp())*1000);
 if plan is null then
   return jsonb_build_object('state','project','contextJson',source_json,'fingerprint',source_hash,'at',stamp);
 end if;
 if plan->>'fingerprint' is distinct from source_hash or (event->>'at')::bigint not between stamp-20000 and stamp+1000
   or event->>'actor_type' is distinct from 'agent' or event->>'actor_id' is distinct from k.agent_id
   or event->>'business_id' is distinct from k.business_id or event->>'outlet_id' is distinct from o
   or changed->>'business_id' is distinct from k.business_id or changed->>'outlet_id' is distinct from o
   or changed->>'event_id' is distinct from event->>'id' or jsonb_typeof(plan->'details') is distinct from 'string'
   or (changed->>'revision')::bigint is distinct from (case when subject_kind='chat' then 1 else rev+1 end)
   or (subject_kind<>'chat' and changed->>'id' is distinct from target)
   then raise invalid_parameter_value;end if;
 details:=plan->>'details';
 if length(details) not between 1 and 3500 then raise invalid_parameter_value;end if;
 cmd:=jsonb_build_object('kind',category,'op',p_op,'target',target,'revision',rev,'args',p_args);
 proposed:=private.review_shop_action(outlet,k.agent_id,req,cmd,subject_kind,target,label_text,total,details);
 if proposed->>'state'<>'ready' then return proposed;end if;
 if k.expires_at<=clock_timestamp() then raise insufficient_privilege;end if;
 perform private.write_confirmation_record('events',event,false);
 result:=jsonb_build_object('state',case when undoing then 'undone' else 'saved' end,'requestId',req,
   'recordId',changed->>'id','revision',changed->'revision','eventId',event->>'id');
 if subject_kind='stock' then
   if movement->>'business_id' is distinct from k.business_id or movement->>'outlet_id' is distinct from o
     or movement->>'created_by' is distinct from k.agent_id or movement->>'event_id' is distinct from event->>'id'
     or movement->>'stock_item_id' is distinct from target or movement->'after_quantity' is distinct from changed->'on_hand'
     or (movement->>'before_quantity')::numeric is distinct from stock.on_hand then raise invalid_parameter_value;end if;
   update public.stock_items set on_hand=(changed->>'on_hand')::numeric,revision=rev+1,event_id=event->>'id',
     last_counted_at=(changed->>'last_counted_at')::bigint,updated_at=(event->>'at')::bigint where id=shop.target;
   insert into public.stock_moves(id,business_id,outlet_id,stock_item_id,revision,name,unit,before_quantity,after_quantity,
       delta,reason,source,note,created_by,event_id,count_batch_id,undo_of,created_at,updated_at)
     values(movement->>'id',k.business_id,o,target,rev+1,stock.name,stock.unit,stock.on_hand,(changed->>'on_hand')::numeric,
       (movement->>'delta')::numeric,movement->>'reason',movement->>'source',(movement->>'note')::json,k.agent_id,
       event->>'id',movement->>'count_batch_id',movement->>'undo_of',(event->>'at')::bigint,(event->>'at')::bigint);
   result:=result||jsonb_build_object('moveId',movement->>'id','onHand',changed->'on_hand');
 else
   if (changed->>'total')::numeric is distinct from total or changed->>'currency' is distinct from outlet.currency
     or event->>'order_id' is distinct from changed->>'id' or changed->>'status_event_id' is distinct from event->>'id'
     then raise invalid_parameter_value;end if;
   if subject_kind='chat' then
     insert into public.orders(id,business_id,outlet_id,revision,business_type,sequence,number,source,source_text,
       customer_name,customer_phone,type,status,status_changed_at,status_event_id,lines,subtotal,delivery_fee,discount,
       total,currency,timezone,address,payment,handled_by,created_by,event_id,created_at,updated_at)
     values(changed->>'id',k.business_id,o,1,business.business_type,seq,changed->>'number','paste',chat.text,
       (changed->>'customer_name')::json,changed->>'customer_phone',changed->>'type',changed->>'status',
       (event->>'at')::bigint,event->>'id',(changed->>'lines')::json,(changed->>'subtotal')::bigint,
       (p_args->>'deliveryFee')::bigint,0,total,outlet.currency,outlet.timezone,(changed->>'address')::json,
       (changed->>'payment')::json,k.agent_id,k.agent_id,event->>'id',(event->>'at')::bigint,(event->>'at')::bigint);
   else
     update public.orders set status=changed->>'status',revision=rev+1,event_id=event->>'id',status_event_id=event->>'id',
       status_changed_at=(changed->>'status_changed_at')::bigint,updated_at=(event->>'at')::bigint where id=target;
   end if;
   result:=result||jsonb_build_object('number',changed->>'number','status',changed->>'status','total',total,'currency',outlet.currency);
 end if;
 if undoing then
   update private.operator_receipts set withdrawn_at=clock_timestamp() where agent_id=k.agent_id and id=prev.id;
   result:=result||jsonb_build_object('originalId',prev.id);
 end if;
 insert into private.operator_receipts(agent_id,id,op,original,result) values(k.agent_id,req,p_op,p_args,result);
 perform private.operator_audit(k.business_id,o,k.agent_id,'agent','operator.'||p_op,null,result);
 return result;
end $$;
revoke all on function private.operator_shop(text,text,jsonb,jsonb) from public,anon,authenticated,service_role;

create function private.operator_command(p_hash text,p_op text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
begin
 if p_op in ('create_order','confirm_order','update_order_status','update_stock')
    or (p_op='undo' and exists(select 1 from private.operator_receipts r join private.operator_keys k on k.agent_id=r.agent_id
        where k.fingerprint=p_hash and r.id=p_args->>'originalId'
          and r.op in ('create_order','confirm_order','update_order_status','update_stock'))) then
   return private.operator_shop(p_hash,p_op,p_args,null);
 end if;
 return private.operator_command_before_shop(p_hash,p_op,p_args);
end $$;
create function public.finish_operator_shop(p_hash text,p_op text,p_args jsonb,p_plan jsonb)
returns jsonb language sql security invoker set search_path='' as $$select private.operator_shop($1,$2,$3,$4)$$;
revoke all on function private.operator_command(text,text,jsonb),public.finish_operator_shop(text,text,jsonb,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function private.operator_command(text,text,jsonb),private.operator_shop(text,text,jsonb,jsonb),
 public.finish_operator_shop(text,text,jsonb,jsonb) to service_role;
