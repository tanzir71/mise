-- A verified owner provisions one distinct agent per key. Only the key's
-- SHA-256 fingerprint reaches the database. Never take an outlet from a tool.
create table private.operator_keys (
 agent_id public.ulid primary key, business_id public.ulid not null, outlet_id public.ulid not null,
 fingerprint text unique not null check(fingerprint~'^[0-9a-f]{64}$'), tools text[] not null,
 expires_at timestamptz not null, revoked_at timestamptz, shift_id public.ulid, checked_at timestamptz,
 foreign key (business_id,outlet_id) references public.outlets(business_id,id) on delete cascade,
 foreign key (business_id,agent_id) references public.members(business_id,id)
);
create index operator_keys_outlet on private.operator_keys(business_id,outlet_id,agent_id);
create table private.operator_receipts (
 agent_id public.ulid not null references private.operator_keys(agent_id) on delete cascade,
 id public.ulid not null, op text not null, original jsonb not null, result jsonb not null,
 task_id public.ulid unique references public.tasks(id), withdrawn_at timestamptz,
 at timestamptz not null default clock_timestamp(), primary key(agent_id,id)
);
create index operator_receipts_recent on private.operator_receipts(agent_id,at desc);
alter table private.operator_keys enable row level security;
alter table private.operator_keys force row level security;
alter table private.operator_receipts enable row level security;
alter table private.operator_receipts force row level security;
revoke all on private.operator_keys,private.operator_receipts from public,anon,authenticated,service_role;

create function private.operator_key(p_outlet_id public.ulid,p_agent_id public.ulid,p_name text,p_hash text,p_tools text[],p_expiry public.utc_ms)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare scope jsonb:=private.owner_task_access(p_outlet_id);b public.ulid:=scope->>'businessId';actor public.ulid:=scope->>'memberId';
 o public.ulid:=p_outlet_id;agent public.ulid:=p_agent_id;stamp bigint:=floor(extract(epoch from clock_timestamp())*1000);
 allowed text[]:=array['start_shift','end_shift','ping','next_tasks','wait_for_work','read_chat','reply','ask_human','note','hand_over','undo'];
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
create function public.operator_key(p_outlet_id public.ulid,p_agent_id public.ulid,p_name text,p_hash text,p_tools text[],p_expiry public.utc_ms)
returns jsonb language sql security invoker set search_path='' as $$select private.operator_key($1,$2,$3,$4,$5,$6)$$;
revoke all on function private.operator_key(public.ulid,public.ulid,text,text,text[],public.utc_ms),public.operator_key(public.ulid,public.ulid,text,text,text[],public.utc_ms) from public,anon,authenticated,service_role;
grant execute on function private.operator_key(public.ulid,public.ulid,text,text,text[],public.utc_ms),public.operator_key(public.ulid,public.ulid,text,text,text[],public.utc_ms) to authenticated;

create function private.operator_queue(k private.operator_keys) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare view_data jsonb;
begin
 select jsonb_build_object(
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
revoke all on function private.operator_queue(private.operator_keys) from public,anon,authenticated,service_role;

-- A reply becomes a prepared message in the owner's Inbox. Delivery remains
-- explicitly manual until an installation connects a supported channel.
create function private.operator_task(k private.operator_keys,request_id public.ulid,op text,message text)
returns public.ulid language plpgsql security invoker set search_path='' as $$
declare task public.ulid:=private.public_order_attempt_id(sha256(convert_to('operator-task:'||k.agent_id||':'||request_id,'UTF8')));
 stamp bigint:=floor(extract(epoch from clock_timestamp())*1000);
 title text:=case op when 'reply' then 'Send prepared chat reply' when 'ask_human' then 'Operator question'
       when 'hand_over' then 'Operator handover' else 'Shift note' end;
begin
 insert into public.tasks(id,business_id,outlet_id,kind,title,body,actions,assignee,status,due_at,created_at,updated_at)
 values(task,k.business_id,k.outlet_id,case op when 'reply' then 'chat' when 'ask_human' then 'question' else 'check' end,
  to_json(title),to_json(case when op='reply' then (select w.label||' ('||w.subject_id||')'||chr(10)||message
      from private.operator_work w where w.id=request_id and w.agent_id=k.agent_id) else message end),
  '[]','owner','open',stamp,stamp,stamp);
 insert into private.owner_task_definitions values(task,k.business_id,k.outlet_id,
  case op when 'reply' then 'message' when 'ask_human' then 'decision' else 'check' end,null,
  to_json(case when op='reply' then message else '' end),false,k.agent_id);
 return task;
end $$;
revoke all on function private.operator_task(private.operator_keys,public.ulid,text,text) from public,anon,authenticated,service_role;

create function private.operator_command(p_hash text,p_op text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare k private.operator_keys; old_action private.operator_receipts; held_request public.ulid; o public.ulid;
 request_id public.ulid; task public.ulid; proposed jsonb; result jsonb; cmd jsonb; message text; expected text[];w record;
begin
 select outlet_id into o from private.operator_keys where fingerprint=p_hash and revoked_at is null and expires_at>clock_timestamp();
 if not found or p_op is null or p_args is null or jsonb_typeof(p_args)<>'object' or octet_length(p_args::text)>16384 then raise insufficient_privilege;end if;
 if p_op not in ('check','next_tasks','wait_for_work','read_chat') then perform 1 from public.outlets where id=o for update;end if;
 select * into k from private.operator_keys where fingerprint=p_hash and outlet_id=o and revoked_at is null and expires_at>clock_timestamp() for update;
 if not found or (p_op<>'check' and not p_op=any(k.tools)) then raise insufficient_privilege;end if;
 perform 1 from public.members m join public.member_outlets a on a.member_id=m.id and a.business_id=m.business_id
  where m.id=k.agent_id and m.business_id=k.business_id and m.active and m.role='agent' and a.outlet_id=o for share of m,a;
 if not found then raise insufficient_privilege;end if;
 if p_op='check' and p_args='{}' then return jsonb_build_object('tools',k.tools);end if;
 if p_op='ping' and p_args='{}' then
   update private.operator_keys set checked_at=clock_timestamp() where agent_id=k.agent_id and shift_id is not null;
   return jsonb_build_object('shiftId',k.shift_id,'outletId',o,'agentId',k.agent_id,
    'paused',coalesce((select (settings->>'paused')::boolean from private.operator_rules where outlet_id=o),true));
 end if;
 if p_op<>'end_shift' and not exists(select 1 from private.operator_rules where outlet_id=o and settings->'paused'='false') then raise insufficient_privilege;end if;
 if p_op not in ('start_shift','end_shift') and k.shift_id is null then raise insufficient_privilege;end if;
 if p_op='next_tasks' and p_args='{}' then return private.operator_queue(k);end if;
 if p_op='wait_for_work' and private.staff_exact(p_args::json,array['cursor','timeout']) and jsonb_typeof(p_args->'cursor')='string'
   and p_args->>'cursor'~'^[0-9a-f]{64}$' and private.operator_integer(p_args->'timeout',300) and (p_args->>'timeout')::int>=1
 then return private.operator_queue(k);end if;
 if p_op='read_chat' and private.staff_exact(p_args::json,array['chatId']) and jsonb_typeof(p_args->'chatId')='string' then
   select jsonb_build_object('chatId',i.id,'revision',i.revision,'titleJson',i.title::text,'textJson',i.text::text,'untrusted',true) into result
   from public.inbox_items i where i.id=p_args->>'chatId' and i.outlet_id=o and not i.archived and i.kind in ('unclassified','order','question');
   if not found then raise insufficient_privilege;end if;
   return result;
 end if;
 expected:=case p_op when 'start_shift' then array['requestId'] when 'end_shift' then array['requestId']
   when 'reply' then array['chatId','message','requestId','revision'] when 'note' then array['note','requestId']
   when 'ask_human' then array['question','requestId'] when 'hand_over' then array['holdId','note','requestId']
   when 'undo' then array['originalId','requestId'] end;
 if expected is null or not private.staff_exact(p_args::json,expected) or jsonb_typeof(p_args->'requestId')<>'string' then raise invalid_parameter_value;end if;
 request_id:=(p_args->>'requestId')::public.ulid;
 select * into old_action from private.operator_receipts r where r.agent_id=k.agent_id and r.id=request_id;
 if found then
   if old_action.original<>p_args or old_action.op<>p_op then raise sqlstate 'PT409' using message='Use the original action.';end if;
   return old_action.result||jsonb_build_object('replayed',true,'withdrawn',old_action.withdrawn_at is not null);
 end if;
 if p_op<>'reply' and exists(select 1 from private.operator_work where id=request_id) then raise invalid_parameter_value;end if;
 if p_op in ('start_shift','end_shift') then
   if (p_op='start_shift')=(k.shift_id is not null) then raise sqlstate 'PT409' using message='Check the active shift.';end if;
   if p_op='end_shift' then
     update private.operator_work set expires_at=clock_timestamp() where outlet_id=o and agent_id=k.agent_id and closed_at is null;
     perform private.close_operator_work(o,'expired');
   end if;
   update private.operator_keys set checked_at=clock_timestamp(),shift_id=case when p_op='start_shift' then request_id end where agent_id=k.agent_id;
   result:=jsonb_build_object('state',case when p_op='start_shift' then 'started' else 'ended' end,'shiftId',coalesce(k.shift_id,request_id),'outletId',o);
 elsif p_op='undo' then
   if jsonb_typeof(p_args->'originalId')<>'string' then raise invalid_parameter_value;end if;
   select * into old_action from private.operator_receipts r where r.agent_id=k.agent_id and r.id=p_args->>'originalId'
     and r.op in ('note','reply','ask_human') and r.withdrawn_at is null for update;
   if not found then raise insufficient_privilege;end if;
   perform 1 from public.tasks t where t.id=old_action.task_id and t.outlet_id=o and t.status='open' for update;
   if not found or exists(select 1 from private.owner_task_states s where s.task_id=old_action.task_id) then raise insufficient_privilege;end if;
   delete from private.owner_task_definitions where task_id=old_action.task_id and created_by=k.agent_id;
   if not found then raise insufficient_privilege;end if;
   update public.tasks set status='resolved',title=to_json('Withdrawn by operator'::text),updated_at=greatest(updated_at,floor(extract(epoch from clock_timestamp())*1000)::bigint) where id=old_action.task_id;
   update private.operator_receipts set withdrawn_at=clock_timestamp() where agent_id=k.agent_id and id=old_action.id;
   result:=jsonb_build_object('state','withdrawn','originalId',old_action.id);
 else
   if p_op='reply' then
     cmd:=jsonb_build_object('kind','reply','target',p_args->'chatId','revision',p_args->'revision','message',p_args->'message');
     proposed:=private.operator_action(o,k.agent_id,request_id,cmd,false);
     if proposed->>'state'<>'ready' then return proposed;end if;
     cmd:=private.operator_action(o,k.agent_id,request_id,cmd,true);
     message:=cmd->>'message';
   else
     if jsonb_typeof(coalesce(p_args->'note',p_args->'question')) is distinct from 'string' then raise invalid_parameter_value;end if;
     message:=coalesce(p_args->>'note',p_args->>'question');
     if length(btrim(message)) not between 1 and 2000 then raise invalid_parameter_value;end if;
     if p_op='hand_over' then
       if jsonb_typeof(p_args->'holdId')<>'string' then raise invalid_parameter_value;end if;
       held_request:=(p_args->>'holdId')::public.ulid;
       select x.id,x.label,x.subject_id into w from private.operator_work x where x.id=held_request and x.outlet_id=o
         and x.agent_id=k.agent_id and x.closed_at is null and x.expires_at>clock_timestamp() for update;
       if not found then raise insufficient_privilege;end if;
       perform private.close_operator_work(o,'person',w.id);
       message:=w.label||' ('||w.subject_id||')'||chr(10)||message;
     end if;
   end if;
   task:=private.operator_task(k,request_id,p_op,message);
   result:=jsonb_build_object('state',case when p_op='reply' then 'manual_delivery' else 'in_inbox' end,'taskId',task);
 end if;
 result:=result||jsonb_build_object('requestId',request_id);
 insert into private.operator_receipts(agent_id,id,op,original,result,task_id) values(k.agent_id,request_id,p_op,p_args,result,task);
 perform private.operator_audit(k.business_id,o,k.agent_id,'agent','operator.'||p_op,null,result);
 return result;
end $$;
create function public.operator_command(p_hash text,p_op text,p_args jsonb)
returns jsonb language sql security invoker set search_path='' as $$select private.operator_command($1,$2,$3)$$;
revoke all on function private.operator_command(text,text,jsonb),public.operator_command(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.operator_command(text,text,jsonb),public.operator_command(text,text,jsonb) to service_role;
