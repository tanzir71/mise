-- An installation explicitly assigns one scoped agent to an outlet's watch.
-- The private key and trigger URL never appear in the manager RPC.
create table private.operator_monitors (
 outlet_id public.ulid primary key references public.outlets(id) on delete cascade,
 agent_id public.ulid not null references private.operator_keys(agent_id) on delete cascade,
 revision bigint not null default 1, opens int not null check(opens between 0 and 1439),
 closes int not null check(closes between 0 and 1439), watch boolean not null, wake boolean not null,
 since timestamptz not null, wake_since timestamptz not null, alerted timestamptz, tested timestamptz, pinged timestamptz,
 listed timestamptz, probe_shift public.ulid, chat_count int, last_scan timestamptz
);
create index operator_monitors_agent on private.operator_monitors(agent_id);
alter table private.operator_monitors enable row level security;
alter table private.operator_monitors force row level security;
revoke all on private.operator_monitors from public,anon,authenticated,service_role;

-- A key lookup, token refresh, malformed request or failed tool is not a
-- heartbeat. The test requires both tools, on the same active shift.
alter function private.operator_command(text,text,jsonb) rename to operator_command_before_monitor;
revoke all on function private.operator_command_before_monitor(text,text,jsonb) from public,anon,authenticated,service_role;
create function private.operator_command(p_hash text,p_op text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare reply jsonb; k private.operator_keys; stamp timestamptz;
begin
 reply:=private.operator_command_before_monitor(p_hash,p_op,p_args);
 if p_op='check' then return reply;end if;
 stamp:=clock_timestamp();
 update private.operator_keys set checked_at=stamp where fingerprint=p_hash returning * into strict k;
 if p_op in ('ping','next_tasks') and k.shift_id is not null and coalesce(reply->'paused','false')='false' then
  update private.operator_monitors as x
    set probe_shift=k.shift_id,
      pinged=case when p_op='ping' then stamp when x.probe_shift=k.shift_id then x.pinged end,
      listed=case when p_op='next_tasks' then stamp when x.probe_shift=k.shift_id then x.listed end,
      chat_count=case when p_op='next_tasks' then jsonb_array_length(reply->'chats')
         when x.probe_shift=k.shift_id then x.chat_count end
    where x.outlet_id=k.outlet_id and x.agent_id=k.agent_id and stamp>=x.tested
      and stamp<x.tested+interval '5 minutes' and (x.pinged is null or x.listed is null);
 end if;
 return reply;
end $$;
revoke all on function private.operator_command(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.operator_command(text,text,jsonb) to service_role;

create function private.operator_monitor_resume() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if new.settings->'paused'='false' and (tg_op='INSERT' or old.settings->'paused'='true') then
  update private.operator_monitors set since=clock_timestamp() where outlet_id=new.outlet_id;
 end if;
 return null;
end $$;
revoke all on function private.operator_monitor_resume() from public,anon,authenticated,service_role;
create trigger operator_monitor_resume after insert or update on private.operator_rules
 for each row execute function private.operator_monitor_resume();

create function private.operator_setup(p_outlet_id public.ulid,p_action text,p_revision bigint,p_value jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare o public.ulid:=p_outlet_id; scope jsonb:=private.owner_task_access(o);
 b public.ulid:=scope->>'businessId'; actor public.ulid:=scope->>'memberId';
 m private.operator_monitors; agents jsonb; result jsonb; stamp timestamptz; paused boolean; zone text;
begin
 if p_action is null or p_action not in ('read','save','test') then raise invalid_parameter_value;end if;
 if p_action<>'read' then
  perform 1 from public.outlets where id=o for update;
  if scope is distinct from private.owner_task_access(o) then raise insufficient_privilege;end if;
 end if;
 stamp:=clock_timestamp();
 select s.timezone,coalesce((r.settings->>'paused')::boolean,true) into strict zone,paused
 from public.outlets s left join private.operator_rules r on r.outlet_id=s.id where s.id=o;
 select * into m from private.operator_monitors where outlet_id=o;
 select coalesce(jsonb_agg(x order by x."id"),'[]') into agents from (
   select k.agent_id as id,n.name::text as "nameJson",floor(extract(epoch from k.checked_at)*1000)::bigint as "lastAt",
     floor(extract(epoch from k.expires_at)*1000)::bigint as "expiresAt",
     k.shift_id is not null as "onShift",k.tools @> array['ping','next_tasks','start_shift'] as "canTest"
    from private.operator_keys k join public.members n on n.id=k.agent_id and n.business_id=b
    join public.member_outlets a on a.member_id=n.id and a.business_id=b and a.outlet_id=o
    where k.outlet_id=o and k.business_id=b and n.role='agent' and n.active and k.revoked_at is null and k.expires_at>stamp
 ) x;
 if p_action<>'read' then
  if p_revision is distinct from coalesce(m.revision,0) then raise sqlstate 'PT409' using message='Refresh agent setup.';end if;
  if p_action='save' then
    if p_value is null or not private.staff_exact(p_value::json,array['agentId','closes','opens','wake','watch'])
       or not private.operator_integer(p_value->'opens',1439) or not private.operator_integer(p_value->'closes',1439)
       or jsonb_typeof(p_value->'watch') is distinct from 'boolean' or jsonb_typeof(p_value->'wake') is distinct from 'boolean'
       or jsonb_typeof(p_value->'agentId') is distinct from 'string' then raise invalid_parameter_value;end if;
    if not agents @> jsonb_build_array(jsonb_build_object('id',p_value->>'agentId')) then raise insufficient_privilege;end if;
    insert into private.operator_monitors as x(outlet_id,agent_id,opens,closes,watch,wake,since,wake_since)
     values(o,p_value->>'agentId',(p_value->>'opens')::int,(p_value->>'closes')::int,(p_value->>'watch')::boolean,
      (p_value->>'wake')::boolean,stamp,stamp)
     on conflict(outlet_id) do update set agent_id=excluded.agent_id,opens=excluded.opens,closes=excluded.closes,
      watch=excluded.watch,wake=excluded.wake,revision=x.revision+1,
      wake_since=case when x.agent_id<>excluded.agent_id or x.wake<>excluded.wake then stamp else x.wake_since end,
      since=case when (x.agent_id,x.opens,x.closes,x.watch) is distinct from (excluded.agent_id,excluded.opens,excluded.closes,excluded.watch)
        then stamp else x.since end,
      alerted=case when x.agent_id=excluded.agent_id then x.alerted end,
      tested=case when x.agent_id=excluded.agent_id then x.tested end,
      pinged=case when x.agent_id=excluded.agent_id then x.pinged end,
      listed=case when x.agent_id=excluded.agent_id then x.listed end,
      chat_count=case when x.agent_id=excluded.agent_id then x.chat_count end,
      probe_shift=case when x.agent_id=excluded.agent_id then x.probe_shift end
     returning * into m;
    perform private.operator_audit(b,o,actor,'member','operator.monitor',null,p_value);
  else
    if p_value is not null or paused or m.agent_id is null
      or not agents @> jsonb_build_array(jsonb_build_object('id',m.agent_id,'canTest',true)) then raise insufficient_privilege;end if;
    update private.operator_monitors set tested=stamp,listed=null,pinged=null,probe_shift=null,chat_count=null,
      revision=revision+1 where outlet_id=o returning * into strict m;
    perform private.operator_audit(b,o,actor,'member','operator.test',null,jsonb_build_object('agentId',m.agent_id));
  end if;
 end if;
 result:=jsonb_build_object('scope',scope,'timezone',zone,'paused',paused,'agents',agents,
    'now',floor(extract(epoch from stamp)*1000)::bigint,'revision',coalesce(m.revision,0),'agentId',m.agent_id,
    'opens',m.opens,'closes',m.closes,'watch',coalesce(m.watch,false),'wake',coalesce(m.wake,false),
    'scanAt',floor(extract(epoch from m.last_scan)*1000)::bigint,'alertAt',floor(extract(epoch from m.alerted)*1000)::bigint,
    'testAt',floor(extract(epoch from m.tested)*1000)::bigint,'pingAt',floor(extract(epoch from m.pinged)*1000)::bigint,
    'listAt',floor(extract(epoch from m.listed)*1000)::bigint,'chats',m.chat_count);
 return result;
end $$;
create function public.operator_setup(p_outlet_id public.ulid,p_action text,p_revision bigint,p_value jsonb)
returns jsonb language sql security invoker set search_path='' as $$select private.operator_setup($1,$2,$3,$4)$$;
revoke all on function public.operator_setup(public.ulid,text,bigint,jsonb),private.operator_setup(public.ulid,text,bigint,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.operator_setup(public.ulid,text,bigint,jsonb),private.operator_setup(public.ulid,text,bigint,jsonb)
 to authenticated;

-- Opening hours use the outlet's time zone. Equal times mean continuous
-- operation. A new opening, resume or real check-in starts a fresh grace period.
create function private.operator_open_since(stamp timestamptz,zone text,opens int,closes int)
returns timestamptz language plpgsql stable strict security invoker set search_path='' as $$
declare local_at timestamp:=stamp at time zone zone;
 mins int:=extract(hour from local_at)::int*60+extract(minute from local_at)::int;
begin
 if opens=closes then return '-infinity';end if;
 if (opens<closes and (mins<opens or mins>=closes)) or (opens>closes and mins>=closes and mins<opens) then return null;end if;
 return ((local_at::date - case when mins<opens then 1 else 0 end)::timestamp + make_interval(mins=>opens)) at time zone zone;
end $$;

create function private.check_operator_heartbeats(stamp timestamptz)
returns int language plpgsql security invoker set search_path='' as $$
declare x record; opened timestamptz; gap timestamptz; task public.ulid; total int:=0;
 ms bigint:=floor(extract(epoch from stamp)*1000)::bigint;
begin
 for x in
   select m.*,k.business_id,k.checked_at,o.timezone from private.operator_monitors m
    join public.outlets o on o.id=m.outlet_id
    join private.operator_keys k on k.agent_id=m.agent_id and k.outlet_id=o.id and k.business_id=o.business_id
    join public.members n on n.id=k.agent_id and n.business_id=k.business_id
    join public.member_outlets a on a.member_id=n.id and a.business_id=n.business_id and a.outlet_id=o.id
    join private.operator_rules r on r.outlet_id=o.id
    where m.watch and r.settings->'paused'='false' and n.active and n.role='agent'
      and k.revoked_at is null and k.expires_at>stamp
    order by m.outlet_id for update of k,m skip locked
 loop
   update private.operator_monitors set last_scan=stamp where outlet_id=x.outlet_id;
   opened:=private.operator_open_since(stamp,x.timezone,x.opens,x.closes);
   if opened is null then continue;end if;
   gap:=greatest(opened,x.since,x.checked_at);
   if stamp-gap<interval '15 minutes' or coalesce(x.alerted>=gap,false) then continue;end if;
   task:=private.public_order_attempt_id(sha256(convert_to(gen_random_uuid()::text,'UTF8')));
   insert into public.tasks(id,business_id,outlet_id,kind,title,body,actions,assignee,status,due_at,created_at,updated_at)
    values(task,x.business_id,x.outlet_id,'check',to_json('Agent missed a check-in'::text),
      to_json('No check-in for 15 minutes during opening hours. Review the Inbox and restart the agent if needed.'::text),
      '[]','owner','open',ms,ms,ms);
   insert into private.owner_task_definitions values(task,x.business_id,x.outlet_id,'check',null,'""',true,x.agent_id);
   update private.operator_monitors set alerted=stamp where outlet_id=x.outlet_id;
   total:=total+1;
 end loop;
 return total;
end $$;
create function private.monitor_operators() returns int language sql security definer set search_path='' set lock_timeout='3s'
 as $$select private.check_operator_heartbeats(clock_timestamp())$$;
create function public.monitor_operators() returns int language sql security invoker set search_path=''
 as $$select private.monitor_operators()$$;
revoke all on function private.operator_open_since(timestamptz,text,int,int),private.check_operator_heartbeats(timestamptz),
 private.monitor_operators(),public.monitor_operators() from public,anon,authenticated,service_role;
grant execute on function private.monitor_operators(),public.monitor_operators() to service_role;

-- Private scheduled dispatch coalesces all currently open urgent generations
-- for a single configured agent. A timed-out external request is never replayed.
create table private.operator_wakes (
 task_id public.ulid not null, generation bigint not null, claimed_at timestamptz not null,
 primary key(task_id,generation), foreign key(task_id,generation)
 references private.urgent_inbox_generations(task_id,generation) on delete cascade
);
alter table private.operator_wakes enable row level security;
alter table private.operator_wakes force row level security;
revoke all on private.operator_wakes from public,anon,authenticated,service_role;

create function private.claim_operator_wake(p_outlet public.ulid,p_agent public.ulid) returns boolean
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare since_ms bigint; stamp timestamptz:=clock_timestamp();
begin
 select floor(extract(epoch from greatest(m.wake_since,m.since))*1000)::bigint into since_ms
 from private.operator_monitors m join private.operator_keys k on k.agent_id=m.agent_id and k.outlet_id=m.outlet_id
 join private.operator_rules r on r.outlet_id=m.outlet_id
 join public.members n on n.id=k.agent_id and n.business_id=k.business_id
 join public.member_outlets a on a.member_id=n.id and a.business_id=n.business_id and a.outlet_id=k.outlet_id
 where m.outlet_id=p_outlet and m.agent_id=p_agent and m.wake and r.settings->'paused'='false'
  and n.role='agent' and n.active and k.revoked_at is null and k.expires_at>stamp for update of m,k;
 if not found then return false;end if;
 insert into private.operator_wakes
 select g.task_id,g.generation,stamp from private.urgent_inbox_generations g
 join private.urgent_inbox_tasks t on t.task_id=g.task_id and t.generation=g.generation and t.active
 where g.outlet_id=p_outlet and g.created_at>=since_ms and g.state<>'cancelled'
 order by g.task_id,g.generation on conflict do nothing;
 return found;
end $$;
create function public.claim_operator_wake(p_outlet public.ulid,p_agent public.ulid) returns boolean
language sql security invoker set search_path='' as $$select private.claim_operator_wake($1,$2)$$;
revoke all on function private.claim_operator_wake(public.ulid,public.ulid),public.claim_operator_wake(public.ulid,public.ulid)
 from public,anon,authenticated,service_role;
grant execute on function private.claim_operator_wake(public.ulid,public.ulid),public.claim_operator_wake(public.ulid,public.ulid)
 to service_role;
