-- M53 adds a browser view of the same scoped work. Completion only clears
-- the current operator's copy of one revision. It cannot close a human task,
-- acknowledge kitchen preparation or record a payment.
create table private.operator_completions (
 agent_id public.ulid not null, request_id public.ulid not null,
 subject text not null check(subject in ('chat','kitchen','payment')),
 source_id public.ulid not null, revision bigint not null check(revision>=0),
 primary key(agent_id,request_id),
 foreign key(agent_id,request_id) references private.operator_receipts(agent_id,id) on delete cascade
);
create index operator_completion_source on private.operator_completions(agent_id,subject,source_id,revision);
alter table private.operator_completions enable row level security;
alter table private.operator_completions force row level security;
revoke all on private.operator_completions from public,anon,authenticated,service_role;

alter function private.operator_queue(private.operator_keys) rename to operator_queue_before_console;
create function private.operator_queue(k private.operator_keys) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare data jsonb:=private.operator_queue_before_console(k)-'cursor'; console jsonb;
begin
 select jsonb_build_object(
   'shopJson',b.name::text,'outletJson',o.name::text,'agentJson',m.name::text,
   'timezone',o.timezone,'rules',r.settings,'policyRevision',r.revision,
   'kitchen',case when 'ask_human'=any(k.tools) then coalesce((select jsonb_agg(x) from (
     select t.id,t.updated_at as revision,a.raised_at as "raisedAt",d.number,d.id as "orderId"
     from private.kitchen_alarm_tasks a join public.tasks t on t.id=a.task_id join public.orders d on d.id=a.order_id
     where t.status='open' and t.outlet_id=k.outlet_id and d.outlet_id=k.outlet_id
     order by t.due_at,t.id limit 50) x),'[]'::jsonb) else '[]'::jsonb end,
   'completed',coalesce((select jsonb_agg(q) from (
     select c.subject,c.source_id as id,c.revision,c.request_id as "requestId"
     from private.operator_completions c join private.operator_receipts a on a.agent_id=c.agent_id and a.id=c.request_id
     where c.agent_id=k.agent_id and a.withdrawn_at is null order by a.at desc,a.id limit 200) q),'[]'::jsonb)
 ) into strict console from public.businesses b join public.outlets o on b.id=o.business_id
 join public.members m on m.business_id=b.id join private.operator_rules r on r.outlet_id=o.id
 where o.id=k.outlet_id and m.id=k.agent_id;
 data:=data||jsonb_build_object('console',console);
 return data||jsonb_build_object('cursor',encode(sha256(convert_to(data::text,'UTF8')),'hex'));
end $$;
revoke all on function private.operator_queue(private.operator_keys) from public,anon,authenticated,service_role;

alter function private.operator_command(text,text,jsonb) rename to operator_command_before_console;
revoke all on function private.operator_command_before_console(text,text,jsonb) from public,anon,authenticated,service_role;
create function private.operator_command(p_hash text,p_op text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare subject_kind text; row_id public.ulid; rev bigint; k private.operator_keys; o public.ulid;
 req public.ulid; old_action private.operator_receipts; reply jsonb; message text; w private.operator_work; source_op text;
begin
 -- Recover only this agent's already approved request. The normal command
 -- rechecks all permissions and consumes that decision under lock.
 if p_op='check' and private.staff_exact(p_args::json,array['approvedId']) then
   perform private.operator_command_before_console(p_hash,'check','{}');
   select * into strict k from private.operator_keys where fingerprint=p_hash and shift_id is not null;
   select x.* into strict w from private.operator_work x join private.owner_task_states d on d.task_id=x.task_id
     join private.operator_rules r on r.outlet_id=x.outlet_id and r.revision=x.rule_version
     where x.agent_id=k.agent_id and x.outlet_id=k.outlet_id and x.id=p_args->>'approvedId' and d.decision='allow'
      and x.closed_at is null and x.expires_at>clock_timestamp() and r.settings->'paused'='false';
   source_op:=case when w.original->>'kind'='reply' then 'reply' else w.original->>'op' end;
   if source_op is null or source_op not in ('reply','create_order','match_payment','undo') or not source_op=any(k.tools)
     then raise insufficient_privilege;end if;
   return jsonb_build_object('op',source_op,'args',case when source_op='reply' then jsonb_build_object(
     'requestId',w.id,'chatId',w.subject_id,'revision',w.original->'revision','message',w.original->'message')
     else w.original->'args' end);
 end if;
 if p_op is distinct from 'note' or not coalesce(p_args?'completion',false)
 then return private.operator_command_before_console(p_hash,p_op,p_args);end if;
 if not private.staff_exact(p_args::json,array['completion','requestId'])
   or not private.staff_exact((p_args->'completion')::json,array['id','revision','subject'])
   or jsonb_typeof(p_args->'requestId')<>'string' or jsonb_typeof(p_args->'completion'->'id')<>'string'
   or not private.operator_integer(p_args->'completion'->'revision',9007199254740991)
   then raise invalid_parameter_value;end if;
 req:=p_args->>'requestId';subject_kind:=p_args->'completion'->>'subject';row_id:=p_args->'completion'->>'id';
 rev:=(p_args->'completion'->>'revision')::bigint;
 select s.id into strict o from public.outlets s join private.operator_keys a on s.id=a.outlet_id
  where a.fingerprint=p_hash and a.revoked_at is null and a.expires_at>clock_timestamp() for update of s;
 perform private.operator_command_before_console(p_hash,'check','{}');
 select * into strict k from private.operator_keys where fingerprint=p_hash and outlet_id=o;
 if k.shift_id is null or not 'note'=any(k.tools) or not 'next_tasks'=any(k.tools)
   or not exists(select 1 from private.operator_rules where outlet_id=o and settings->'paused'='false')
   then raise insufficient_privilege;end if;
 select * into old_action from private.operator_receipts where agent_id=k.agent_id and id=req;
 if found then
  if old_action.op<>'note' or old_action.original<>p_args then raise invalid_parameter_value;end if;
  return old_action.result||jsonb_build_object('replayed',true,'withdrawn',old_action.withdrawn_at is not null);
 end if;
 if subject_kind='chat' and 'read_chat'=any(k.tools) then
   perform 1 from public.inbox_items where outlet_id=o and id=row_id and revision=rev and not archived and kind in ('question','order','unclassified') for share;
 elsif subject_kind='kitchen' and 'ask_human'=any(k.tools) then
   perform 1 from public.tasks t join private.kitchen_alarm_tasks a on a.task_id=t.id where t.id=row_id and t.outlet_id=o and t.updated_at=rev and t.status='open' for share of t;
 elsif subject_kind='payment' and 'match_payment'=any(k.tools) then
   perform 1 from private.payment_source_states p where p.outlet_id=o and p.payment_id=row_id and p.revision=rev and p.reason is null and p.match_kind is null for share;
 else raise insufficient_privilege;end if;
 if not found or exists(select 1 from private.operator_work hold where hold.outlet_id=o and hold.subject_id=row_id and hold.closed_at is null and hold.expires_at>clock_timestamp())
   or exists(select 1 from private.operator_completions c join private.operator_receipts r on r.agent_id=c.agent_id and r.id=c.request_id
     where c.agent_id=k.agent_id and c.subject=subject_kind and c.source_id=row_id and c.revision=rev and r.withdrawn_at is null)
   then raise sqlstate 'PT409' using message='Refresh the current task.';end if;
 message:='Operator finished the console task for '||subject_kind||' '||row_id||' (revision '||rev||'). The source stays available to the shop.';
 reply:=private.operator_command_before_console(p_hash,'note',jsonb_build_object('requestId',req,'note',message));
 update private.operator_receipts set original=p_args where agent_id=k.agent_id and id=req;
 insert into private.operator_completions values(k.agent_id,req,subject_kind,row_id,rev);
 return reply;
end $$;
revoke all on function private.operator_command(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.operator_command(text,text,jsonb) to service_role;
