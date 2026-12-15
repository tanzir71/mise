-- Outlet policy and short-lived reservations. Only a trusted command handler may
-- consume a reservation, in the same transaction as its actual shop command.
create table private.operator_rules (
 business_id public.ulid not null, outlet_id public.ulid primary key,
 revision public.ordinal not null, settings jsonb not null,
 foreign key (business_id,outlet_id) references public.outlets(business_id,id) on delete cascade
);
create table private.operator_work (
 id public.ulid primary key, business_id public.ulid not null, outlet_id public.ulid not null,
 agent_id public.ulid not null, rule_version public.ordinal not null,
 subject text not null check(subject in ('order','chat','supplier','member')),
 subject_id public.ulid not null, label text not null, original jsonb not null,
 task_id public.ulid unique, expires_at timestamptz not null,
 closed_at timestamptz, reason text check(reason in ('used','person','policy','expired','revoked')),
 check ((closed_at is null)=(reason is null)),
 foreign key (business_id,outlet_id) references public.outlets(business_id,id) on delete cascade,
 foreign key (business_id,agent_id) references public.members(business_id,id),
 foreign key (business_id,outlet_id,task_id) references public.tasks(business_id,outlet_id,id)
);
create unique index operator_one_handler on private.operator_work(outlet_id,subject,subject_id) where closed_at is null;
create index operator_handoffs on private.operator_work(outlet_id,subject,subject_id,expires_at) where reason='person';
create index operator_refunds on private.operator_work(outlet_id,subject_id) where reason='used' and original->>'kind'='refund';
create index operator_recent on private.operator_work(outlet_id,closed_at desc);
create index operator_by_agent on private.operator_work(business_id,agent_id);
create index operator_by_task on private.operator_work(business_id,outlet_id,task_id);
alter table private.operator_rules enable row level security;
alter table private.operator_rules force row level security;
alter table private.operator_work enable row level security;
alter table private.operator_work force row level security;
revoke all on private.operator_rules,private.operator_work from public,anon,authenticated,service_role;

create function private.operator_default() returns jsonb language sql immutable security invoker set search_path='' as $$
 select '{"modes":{"reply":"watch","order":"watch","courier":"watch","refund":"watch","supplier":"watch","staff":"watch"},
 "paused":true,"cap":0,"refundCap":0,"discountBps":0,"quietStart":0,"quietEnd":0}'::jsonb
$$;
create function private.operator_integer(n jsonb,maximum bigint) returns boolean language sql immutable security invoker set search_path='' as $$
 select coalesce(jsonb_typeof(n)='number' and n::text ~ '^(0|[1-9][0-9]{0,15})$' and n::text::numeric<=maximum,false)
$$;
create function private.operator_audit(b public.ulid,o public.ulid,actor public.ulid,kind text,action text,prior jsonb,result jsonb)
returns void language sql volatile security invoker set search_path='' as $$
 insert into public.events(id,business_id,outlet_id,actor_type,actor_id,command,before_data,after_data,at)
 values(private.public_order_attempt_id(sha256(convert_to(gen_random_uuid()::text,'UTF8'))),b,o,kind,actor,action,
 coalesce(prior,'null'::jsonb),result,floor(extract(epoch from clock_timestamp())*1000)::bigint)
$$;
-- A closed review remains readable, but cannot be reopened or used as a second grant.
alter function private.owner_task_projection(public.tasks) rename to owner_task_before_operator;
create function private.owner_task_projection(t public.tasks) returns json
language plpgsql stable security invoker set search_path='' as $$
declare base json; w private.operator_work; choices jsonb; reversible boolean;
begin
 base:=private.owner_task_before_operator(t);
 if (t.actions->0->>'kind') is distinct from 'operator-review' then return base;end if;
 select * into strict w from private.operator_work where task_id=t.id and outlet_id=t.outlet_id and business_id=t.business_id;
 reversible:=w.closed_at is null and t.status='resolved' and (base->>'undoable')::boolean;
 choices:=case when w.closed_at is not null then '[]' when t.status='open' then '["allow","no"]'
   when reversible then '["undo"]' else '[]' end;
 return (base::jsonb||jsonb_build_object('source','operator','actions',choices,'undoable',reversible,
   'fingerprint',encode(sha256(convert_to((base->>'fingerprint')||'|'||w.id||'|'||coalesce(w.reason,'pending'),'UTF8')),'hex')))::json;
end $$;

create function private.close_operator_work(o public.ulid,why text,work_id public.ulid default null)
returns void language plpgsql security invoker set search_path='' as $$
declare w private.operator_work;stamp bigint:=floor(extract(epoch from clock_timestamp())*1000);
begin
 for w in update private.operator_work x set closed_at=clock_timestamp(),reason=why
  where x.outlet_id=o and x.closed_at is null and (work_id is null or x.id=work_id)
    and (why<>'expired' or x.expires_at<=clock_timestamp())
    and (why<>'revoked' or not exists(select 1 from public.members m join public.member_outlets a on a.member_id=m.id and a.business_id=m.business_id
        where m.id=x.agent_id and m.business_id=x.business_id and m.active and m.role='agent' and a.outlet_id=o))
  returning x.* loop
   if w.task_id is not null then
     update public.tasks set status='resolved',updated_at=greatest(updated_at,stamp),
       body=to_json((body::json#>>'{}')||chr(10)||case why when 'used' then 'Approval used.' when 'person' then 'A person took over.'
        when 'policy' then 'Permissions changed.' when 'revoked' then 'Agent access removed.' else 'Review expired.' end)
       where id=w.task_id;
   end if;
   perform private.operator_audit(w.business_id,o,w.agent_id,'agent',case when why='used' then 'operator.consume' else 'operator.step_back' end,
     jsonb_build_object('requestId',w.id,'kind',w.original->>'kind','subjectId',w.subject_id),
     jsonb_build_object('reason',why,'subject',w.subject,'label',w.label));
 end loop;
end $$;

-- An update by a person wins even if it arrives from another device. A command
-- handler closes its own reservation before mutating the record in the same transaction.
create function private.operator_handoff() returns trigger language plpgsql security definer set search_path='' as $$
declare w public.ulid;
begin
 select id into w from private.operator_work where outlet_id=old.outlet_id and subject=tg_argv[0] and subject_id=old.id and closed_at is null;
 if w is not null then perform private.close_operator_work(old.outlet_id,'person',w);end if;
 return null;
end $$;
create trigger operator_order_handoff after update or delete on public.orders for each row execute function private.operator_handoff('order');
create trigger operator_chat_handoff after update or delete on public.inbox_items for each row execute function private.operator_handoff('chat');

-- Revocation invalidates the hold even if access is restored before the next read.
create function private.revoke_operator_work() returns trigger language plpgsql security definer set search_path='' as $$
declare w record; actor public.ulid; outlet public.ulid;
begin
 if tg_table_name='members' then actor:=old.id;
 else actor:=old.member_id;outlet:=old.outlet_id;end if;
 for w in select id,outlet_id from private.operator_work where agent_id=actor and closed_at is null and (outlet is null or outlet_id=outlet)
 loop perform private.close_operator_work(w.outlet_id,'revoked',w.id); end loop;
 return null;
end $$;
revoke all on function private.revoke_operator_work() from public,anon,authenticated,service_role;
create trigger operator_member_access after update of active,role on public.members for each row
 when (old.role='agent' and (not new.active or new.role<>'agent')) execute function private.revoke_operator_work();
create trigger operator_outlet_access after update or delete on public.member_outlets for each row execute function private.revoke_operator_work();

-- A stale Inbox view cannot record a late approval while a refresh is in flight.
create function private.check_operator_review() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.actions->0->>'kind'='operator-review' and exists(
  select 1 from private.operator_work where task_id=old.id and closed_at is null and expires_at<=clock_timestamp()
 ) then raise sqlstate 'PT409' using message='This operator question expired. Refresh Inbox.';end if;
 return new;
end $$;
revoke all on function private.check_operator_review() from public,anon,authenticated,service_role;
create trigger operator_question_expiry before update of status on public.tasks for each row
 when (old.kind='question') execute function private.check_operator_review();

-- Expired questions also close for people who only open Inbox.
alter function private.read_owner_task_page(public.ulid,text,public.utc_ms,public.ulid,bigint,integer) rename to read_owner_task_before_operator;
revoke all on function private.read_owner_task_before_operator(public.ulid,text,public.utc_ms,public.ulid,bigint,integer) from public,anon,authenticated,service_role;
create function private.read_owner_task_page(outlet public.ulid,task_filter text,after_at public.utc_ms,after_id public.ulid,expected_version bigint,page_size integer) returns json
language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
begin
 perform private.owner_task_access(outlet);
 perform private.close_operator_work(outlet,'expired');
 return private.read_owner_task_before_operator(outlet,task_filter,after_at,after_id,expected_version,page_size);
end $$;
revoke all on function private.read_owner_task_page(public.ulid,text,public.utc_ms,public.ulid,bigint,integer) from public,anon,authenticated,service_role;
grant execute on function private.read_owner_task_page(public.ulid,text,public.utc_ms,public.ulid,bigint,integer) to authenticated;

-- One human RPC for reading, optimistic settings changes and immediate takeover.
create function private.manage_operator(p_outlet_id public.ulid,p_action text,p_revision bigint,p_value jsonb) returns jsonb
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
    or not private.staff_exact((p_value->'modes')::json,array['courier','order','refund','reply','staff','supplier'])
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
create function public.manage_operator(p_outlet_id public.ulid,p_action text,p_revision bigint,p_value jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select private.manage_operator($1,$2,$3,$4) $$;

-- One closed command vocabulary. Category, cost and recipient are derived at
-- the boundary. No free-form tool name, instructions or assumed price.
create function private.operator_action(o public.ulid,agent public.ulid,request_id public.ulid,cmd jsonb,consume boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 outlet public.outlets; policy private.operator_rules; cfg jsonb; k text:=cmd->>'kind'; category text; mode text;
 subject_kind text; target public.ulid; label_text text; amount numeric:=0; limit_amount numeric; details text; expected text[];
 source_revision bigint; ord public.orders; quoted_price bigint; item_name text; target_name text;
 w private.operator_work; question public.ulid; decision text; stamp bigint; mins integer; start_at integer; end_at integer; local_time time;
begin
 select * into strict outlet from public.outlets where id=o for update;
 perform 1 from public.members m join public.member_outlets a on m.business_id=a.business_id and m.id=a.member_id
  where m.id=agent and m.business_id=outlet.business_id and m.role='agent' and m.active and a.outlet_id=o for share of a,m;
 if not found or request_id is null or consume is null then raise insufficient_privilege using message='Use an assigned operator.';end if;
 select * into policy from private.operator_rules where outlet_id=o;
 cfg:=policy.settings;
 category:=case k when 'discount' then 'refund' else k end;
 mode:=cfg->'modes'->>category;
 if k is null or k not in ('reply','order','courier','refund','discount','supplier','staff')
   or mode is null or mode not in ('ask','alone') or (cfg->>'paused')::boolean then
   raise insufficient_privilege using message='The operator cannot do this task.';end if;
 expected:=case when k in ('reply','staff') then array['kind','message','revision','target']
   when k in ('order','supplier') then array['currency','itemId','kind','quantity','revision','target','unitPrice']
   when k='courier' then array['amount','carrier','currency','kind','revision','target']
   else array['amount','currency','kind','revision','target'] end;
 if not private.staff_exact(cmd::json,expected) or jsonb_typeof(cmd->'target')<>'string'
   or not private.operator_integer(cmd->'revision',9007199254740991) or octet_length(cmd::text)>10000 then
   raise invalid_parameter_value using message='Use an exact, versioned command.';end if;
 target:=(cmd->>'target')::public.ulid;
 if k in ('reply','order') then
   subject_kind:='chat';
   select x.revision,left(x.title::json#>>'{}',120) into source_revision,target_name from public.inbox_items x
    where x.id=target and x.outlet_id=o and not x.archived and x.kind in ('order','question','unclassified') for update;
 elsif k='staff' then
   subject_kind:='member';
   select m.updated_at,left(m.name::json#>>'{}',120) into source_revision,target_name from public.members m
    join public.member_outlets a on m.id=a.member_id and a.business_id=m.business_id
    where m.id=target and a.outlet_id=o and m.active and m.role in ('staff','manager','kitchen','rider') for share of m,a;
 elsif k='supplier' then
   subject_kind:='supplier';
   select s.revision,left(s.name::json#>>'{}',120) into source_revision,target_name from public.suppliers s
    where s.id=target and s.outlet_id=o and s.archived_at is null for share;
 else
   subject_kind:='order';
   select * into ord from public.orders where id=target and outlet_id=o and currency=outlet.currency and total is not null
      and status not in ('cancelled','returned') for update;
   source_revision:=ord.revision;target_name:=ord.number;
 end if;
 if source_revision is null or source_revision<>(cmd->>'revision')::bigint then
   raise sqlstate 'PT409' using message='Review the current source in this outlet.';end if;
 label_text:=initcap(subject_kind)||' · '||target_name;
 if k in ('reply','staff') then
   if jsonb_typeof(cmd->'message')<>'string' or length(btrim(cmd->>'message')) not between 1 and 2000 then raise invalid_parameter_value;end if;
   details:='Message '||(cmd->'message')::text;
 else
   if cmd->>'currency' is distinct from outlet.currency then raise invalid_parameter_value;end if;
   if k in ('supplier','order') then
     if not private.operator_integer(cmd->'quantity',10000) or (cmd->>'quantity')::int=0
        or not private.operator_integer(cmd->'unitPrice',9007199254740991) or jsonb_typeof(cmd->'itemId')<>'string' then raise invalid_parameter_value;end if;
     quoted_price:=(cmd->>'unitPrice')::bigint;
     if k='order' then
       select left(i.name::json#>>'{}',120) into item_name from public.items i where i.id=cmd->>'itemId' and i.outlet_id=o
        and i.price=quoted_price and i.available and not i.is_sample for share;
     else
       select left(i.name::json#>>'{}',120) into item_name from public.stock_items i where i.id=cmd->>'itemId' and i.outlet_id=o
        and i.supplier_id=cmd->>'target' and i.archived_at is null for share;
     end if;
     if item_name is null or quoted_price<=0 then raise invalid_parameter_value using message='Check the item and price.';end if;
     amount:=quoted_price::numeric*(cmd->>'quantity')::int;
     details:=(cmd->>'quantity')||' × '||to_json(item_name)::text||' ('||(cmd->>'itemId')||')';
   else
     if not private.operator_integer(cmd->'amount',9007199254740991) then raise invalid_parameter_value;end if;
     amount:=(cmd->>'amount')::numeric;
     if k='courier' then
       if jsonb_typeof(cmd->'carrier')<>'string' or length(btrim(cmd->>'carrier')) not between 1 and 100 or ord.type<>'delivery' then raise invalid_parameter_value;end if;
       details:='Carrier '||(cmd->'carrier')::text;
     else
       if amount<=0 or amount>ord.total or (k='refund' and (ord.payment->>'status' is distinct from 'paid'
           or amount+coalesce((select sum((original->>'amount')::numeric) from private.operator_work where outlet_id=o and subject_id=target and reason='used' and original->>'kind'='refund'),0)>least(ord.total,(cfg->>'refundCap')::bigint)))
         or (k='discount' and (ord.payment->>'status' is distinct from 'pending' or (amount+ord.discount)*10000>ord.subtotal::numeric*(cfg->>'discountBps')::int))
        then raise insufficient_privilege using message='Check payment and the per-order limits.';end if;
       details:=initcap(k);
     end if;
   end if;
   limit_amount:=(cfg->>'cap')::numeric;
   if amount>limit_amount then raise insufficient_privilege using message='Over the spending limit.';end if;
   details:=details||' · '||outlet.currency||' '||case
     when outlet.currency in ('BDT','INR') then to_char(amount/100,'FM99,99,99,99,99,99,990.00')
     when outlet.currency='IDR' then translate(to_char(amount/100,'FM999,999,999,999,990.00'),',.','.,')
     when outlet.currency in ('USD','KES') then to_char(amount/100,'FM999,999,999,999,990.00')
     else amount||' minor units' end;
 end if;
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
 elsif consume then raise insufficient_privilege using message='Propose the command before using it.';
 end if;
 -- Recheck time after waiting for record and review locks, including overnight windows.
 local_time:=(clock_timestamp() at time zone outlet.timezone)::time;
 mins:=extract(hour from local_time)::int*60+extract(minute from local_time)::int;
 start_at:=(cfg->>'quietStart')::int;end_at:=(cfg->>'quietEnd')::int;
 if (start_at<end_at and mins>=start_at and mins<end_at) or (start_at>end_at and (mins>=start_at or mins<end_at))
    or w.expires_at<=clock_timestamp() then raise insufficient_privilege using message='Outside the allowed time.';end if;
 if consume then
   if mode='ask' and decision is distinct from 'allow' then raise insufficient_privilege using message='A person must allow this exact request.';end if;
   perform private.close_operator_work(o,'used',request_id);
   return w.original;
 end if;
 if w.id is null then
   if exists(select 1 from private.operator_work where outlet_id=o and subject=subject_kind and subject_id=target
        and (closed_at is null or (reason='person' and expires_at>clock_timestamp() and original->'revision'=cmd->'revision')))
      or (select count(*) from private.operator_work where outlet_id=o and closed_at is null)>=100 then
     raise sqlstate 'PT409' using message='Another request is in progress.';end if;
   stamp:=floor(extract(epoch from clock_timestamp())*1000);
   if mode='ask' then
     question:=private.public_order_attempt_id(sha256(convert_to('operator-review:'||request_id,'UTF8')));
     insert into public.tasks(id,business_id,outlet_id,kind,title,body,actions,assignee,status,due_at,created_at,updated_at)
      values(question,outlet.business_id,o,'question',to_json('Allow operator · '||case k when 'order' then 'new order' when 'supplier' then 'supplier order' when 'staff' then 'staff message' else k end||'?'),
       to_json(to_json(label_text)::text||' ('||target||', v'||source_revision||')'||chr(10)||details||chr(10)||'One action only. Expires in 15 minutes.'),
       '[{"kind":"operator-review"}]','owner','open',stamp+900000,stamp,stamp);
     insert into private.owner_task_definitions values(question,outlet.business_id,o,'decision',null,'""',false,agent);
   end if;
   insert into private.operator_work(id,business_id,outlet_id,agent_id,rule_version,subject,subject_id,label,original,task_id,expires_at)
    values(request_id,outlet.business_id,o,agent,policy.revision,subject_kind,target,label_text,cmd,question,clock_timestamp()+interval '15 minutes') returning * into w;
   perform private.operator_audit(outlet.business_id,o,agent,'agent','operator.propose',null,jsonb_build_object('requestId',request_id,
     'kind',k,'subjectId',target,'taskId',question,'amount',amount));
 end if;
 return jsonb_build_object('id',w.id,'taskId',w.task_id,'state',case when decision='no' then 'declined'
   when mode='ask' and decision is distinct from 'allow' then 'waiting' else 'ready' end);
end $$;

-- The service endpoint can propose work but gets no transferable authorization.
create function private.propose_operator_action(p_outlet_id public.ulid,p_agent_id public.ulid,p_id public.ulid,p_command jsonb)
returns jsonb language sql security definer set search_path='' as $$ select private.operator_action($1,$2,$3,$4,false) $$;
create function public.propose_operator_action(p_outlet_id public.ulid,p_agent_id public.ulid,p_id public.ulid,p_command jsonb)
returns jsonb language sql security invoker set search_path='' as $$ select private.propose_operator_action($1,$2,$3,$4) $$;
revoke all on function private.operator_default() from public,anon,authenticated,service_role;
revoke all on function private.operator_integer(jsonb,bigint) from public,anon,authenticated,service_role;
revoke all on function private.operator_audit(public.ulid,public.ulid,public.ulid,text,text,jsonb,jsonb) from public,anon,authenticated,service_role;
revoke all on function private.owner_task_projection(public.tasks) from public,anon,authenticated,service_role;
revoke all on function private.close_operator_work(public.ulid,text,public.ulid) from public,anon,authenticated,service_role;
revoke all on function private.operator_handoff() from public,anon,authenticated,service_role;
revoke all on function private.operator_action(public.ulid,public.ulid,public.ulid,jsonb,boolean) from public,anon,authenticated,service_role;
revoke all on function private.manage_operator(public.ulid,text,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.manage_operator(public.ulid,text,bigint,jsonb) to authenticated;
revoke all on function public.manage_operator(public.ulid,text,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.manage_operator(public.ulid,text,bigint,jsonb) to authenticated;
revoke all on function private.propose_operator_action(public.ulid,public.ulid,public.ulid,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.propose_operator_action(public.ulid,public.ulid,public.ulid,jsonb) to service_role;
revoke all on function public.propose_operator_action(public.ulid,public.ulid,public.ulid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.propose_operator_action(public.ulid,public.ulid,public.ulid,jsonb) to service_role;
