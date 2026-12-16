-- Built-in checks work without a connected agent. Native alarm and capture
-- tasks keep their original IDs, actions, thresholds and delivery rules.
create table private.check_settings (
 business_id public.ulid not null, outlet_id public.ulid primary key, actor public.ulid not null,
 revision bigint not null, settings jsonb not null, scanned_at timestamptz,
 foreign key(business_id,outlet_id) references public.outlets(business_id,id) on delete cascade,
 foreign key(business_id,actor) references public.members(business_id,id)
);
create index check_settings_actor on private.check_settings(business_id,actor);
create table private.check_cases (
 business_id public.ulid not null, outlet_id public.ulid not null, rule text not null,
 subject text not null, task_id public.ulid primary key, linked boolean not null, active boolean not null,
 observed_at timestamptz not null,
 foreign key(business_id,outlet_id,task_id) references public.tasks(business_id,outlet_id,id) on delete cascade
);
create index check_cases_outlet on private.check_cases(business_id,outlet_id,task_id);
create unique index check_cases_active on private.check_cases(outlet_id,rule,subject) where active;
create table private.check_queue (
 outlet_id public.ulid primary key references private.check_settings(outlet_id) on delete cascade
);
alter table private.check_settings enable row level security;
alter table private.check_settings force row level security;
alter table private.check_cases enable row level security;
alter table private.check_cases force row level security;
alter table private.check_queue enable row level security;
alter table private.check_queue force row level security;
revoke all on private.check_settings,private.check_cases,private.check_queue from public,anon,authenticated,service_role;

-- A missing key disables a rule. The value is the configured threshold, not a
-- SQL expression. All clocks and monetary comparisons stay server-side.
create function private.valid_builtin_checks(data jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare r record; maximum int;
begin
 if jsonb_typeof(data) is distinct from 'object' then return false;end if;
 for r in select * from jsonb_each(data) loop
  maximum:=case r.key
   when 'kitchen' then 1440 when 'portal' then 1440 when 'rider' then 1440
   when 'payment' then 1440 when 'cash' then 1000000000 when 'cod' then 3
   when 'stock' then 100 when 'short' then 200 when 'missed' then 1440
   when 'regular' then 3650 when 'payday' then 1000000000 when 'channel' then 1440
   when 'dinnerAt' then 1439 end;
  if maximum is null or not private.operator_integer(r.value,maximum)
    or (r.value='0' and r.key not in ('kitchen','portal','payment','missed','channel','dinnerAt'))
    then return false;end if;
 end loop;
 return true;
end $$;

create function private.manage_checks(p_outlet_id public.ulid,p_revision bigint,p_settings jsonb) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare o public.ulid:=p_outlet_id; scope jsonb:=private.owner_task_access(o);
 b public.ulid:=scope->>'businessId'; actor_id public.ulid:=scope->>'memberId'; prior private.check_settings; s private.check_settings;
begin
 if p_settings is not null then
  if not private.valid_builtin_checks(p_settings) then raise invalid_parameter_value;end if;
  perform 1 from public.outlets where id=o for update;
  if scope is distinct from private.owner_task_access(o) then raise insufficient_privilege;end if;
  select * into prior from private.check_settings where outlet_id=o;
  if p_revision is distinct from coalesce(prior.revision,0) then raise sqlstate 'PT409' using message='Refresh the checks for this outlet.';end if;
  insert into private.check_settings as x(business_id,outlet_id,actor,revision,settings)
    values(b,o,actor_id,1,p_settings)
    on conflict(outlet_id) do update set actor=excluded.actor,revision=x.revision+1,settings=excluded.settings;
  perform private.operator_audit(b,o,actor_id,'member','checks.settings',prior.settings,p_settings);
  insert into private.check_queue values(o) on conflict do nothing;
 end if;
 select * into s from private.check_settings where outlet_id=o;
 return jsonb_build_object('scope',scope,'revision',coalesce(s.revision,0),'settings',coalesce(s.settings,'{}'),
    'counts',coalesce((select jsonb_object_agg(x.rule,x.n) from (
      select c.rule,count(*) n from private.check_cases c join public.tasks t on t.id=c.task_id
        where c.outlet_id=o and c.active and t.status in ('open','waiting') group by c.rule) x),'{}'),
    'scannedAt',floor(extract(epoch from s.scanned_at)*1000)::bigint,
    'timezone',(select timezone from public.outlets where id=o),'currency',(select currency from public.outlets where id=o));
end $$;
create function public.manage_checks(p_outlet_id public.ulid,p_revision bigint,p_settings jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.manage_checks($1,$2,$3)$$;
revoke all on function private.valid_builtin_checks(jsonb),private.manage_checks(public.ulid,bigint,jsonb),
 public.manage_checks(public.ulid,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.manage_checks(public.ulid,bigint,jsonb),
 public.manage_checks(public.ulid,bigint,jsonb) to authenticated;

-- The operator monitor remains independent. Link its actual urgent task as
-- one of the system checks instead of inferring silence from client clocks.
alter table private.operator_monitors add column alert_task_id public.ulid references public.tasks(id) on delete set null;
create index operator_monitor_alert_task on private.operator_monitors(alert_task_id) where alert_task_id is not null;
create or replace function private.check_operator_heartbeats(stamp timestamptz)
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
   update private.operator_monitors set alerted=stamp,alert_task_id=task where outlet_id=x.outlet_id;
   total:=total+1;
 end loop;
 return total;
end $$;

-- Companion reports repeat regularly. Keep the start of a continuous sign-out
-- so frequent polling cannot restart the grace period.
create table private.channel_gaps (
 device_id public.ulid not null references private.service_companions(id) on delete cascade,
 source text not null, since public.utc_ms not null, primary key(device_id,source)
);
alter table private.channel_gaps enable row level security;
alter table private.channel_gaps force row level security;
revoke all on private.channel_gaps from public,anon,authenticated,service_role;
create function private.track_channel_gaps() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then delete from private.channel_gaps where device_id=old.device_id;return null;end if;
 delete from private.channel_gaps g where device_id=new.device_id and not exists(
  select 1 from jsonb_array_elements(new.sources) item where item->>'source'=g.source and item->>'state'='signed-out');
 insert into private.channel_gaps select new.device_id,item->>'source',new.reported_at
  from jsonb_array_elements(new.sources) item where item->>'state'='signed-out' on conflict do nothing;
 return null;
end $$;
revoke all on function private.track_channel_gaps() from public,anon,authenticated,service_role;
create trigger track_channel_gaps after insert or update or delete on private.service_companion_reports
 for each row execute function private.track_channel_gaps();
insert into private.channel_gaps select r.device_id,item->>'source',r.reported_at
 from private.service_companion_reports r cross join lateral jsonb_array_elements(r.sources) item
 where item->>'state'='signed-out' on conflict do nothing;

-- Return facts only from records that already belong to this outlet. The
-- optional linked task owns its own resolution and is never recreated here.
create function private.check_candidates(o public.ulid,stamp timestamptz,cfg jsonb)
returns table(rule text,subject text,linked_id public.ulid,title text,body text,urgent boolean)
language plpgsql stable security invoker set search_path='' as $$
declare zone text; today date; ms bigint:=floor(extract(epoch from stamp)*1000)::bigint;
 dinner int:=coalesce((cfg->>'dinnerAt')::int,1140); seats int;
begin
 select timezone into strict zone from public.outlets where id=o;
 today:=(stamp at time zone zone)::date;
 -- Existing source tasks are visible immediately as before. The optional
 -- follow-up threshold determines when the check board picks them up.
 return query
 select r.name,t.id::text,t.id,null::text,null::text,false from (
   select 'kitchen' as name,k.task_id from private.kitchen_alarm_tasks k where k.outlet_id=o and cfg?'kitchen'
   union all select 'portal',p.task_id from private.portal_order_reviews p where p.outlet_id=o and cfg?'portal'
   union all select 'payment',s.task_id from private.payment_sources s where s.outlet_id=o and cfg?'payment'
 ) r join public.tasks t on t.id=r.task_id and t.outlet_id=o
 where t.status in ('open','waiting') and ms-t.created_at>=(cfg->>r.name)::bigint*60000;

 if cfg?'rider' then
  return query select 'rider'::text,d.id::text,null::public.ulid,'Check pickup for '||d.number,
    'This delivery is still waiting for pickup. Contact the rider and check the order status.',true
   from public.orders d where d.outlet_id=o and d.type='delivery' and d.status in ('ready','booked')
   and d.status_changed_at<=ms-(cfg->>'rider')::bigint*60000;
 end if;
 if cfg?'cash' then
  return query select 'cash'::text,c.id::text,null::public.ulid,'Review the cash count for '||c.day::text,
   'Counted cash exceeds the recorded amount. Check walk-in sales and the till before recording any difference.',false
   from public.day_closings c where c.outlet_id=o and c.voided_at is null
    and c.difference-c.added_walk_in>=(cfg->>'cash')::bigint;
 end if;
 if cfg?'cod' then
  return query select 'cod'::text,d.id::text,null::public.ulid,'Review cash on delivery for '||d.number,
    'Recent deliveries to this buyer were returned. Review the history and ask about an advance before packing.',true
   from public.orders d where d.outlet_id=o and d.type='delivery' and d.status in ('new','to_confirm','confirmed','accepted')
    and d.payment->>'method'='cash' and d.payment->>'status'='pending'
    and (d.customer_id is not null or d.customer_phone is not null)
    and (select count(*) from (select p.status from public.orders p
       where p.outlet_id=o and p.sequence<d.sequence and p.type='delivery' and p.status in ('returned','delivered','done')
       and (case when d.customer_id is not null then p.customer_id=d.customer_id else p.customer_phone=d.customer_phone end)
       order by p.sequence desc limit 3) recent where recent.status='returned')>=(cfg->>'cod')::int;
 end if;
 if cfg?'stock' then
  return query select 'stock'::text,s.id::text,null::public.ulid,'Restock '||left(s.name::json#>>'{}',80),
    'Below target. Check the count and review a supplier order for '||
    (ceil((s.target-s.on_hand)::numeric/s.pack_size)*s.pack_size)::text||' '||left(s.unit::json#>>'{}',40)||'.',false
   from public.stock_items s where s.outlet_id=o and s.archived_at is null and s.target>0
    and s.on_hand::numeric*100<s.target::numeric*(cfg->>'stock')::int;
 end if;

 if cfg?'short' then
  select count(*) into seats from private.staff_profiles p join public.members m on m.id=p.member_id and m.business_id=p.business_id
   join public.member_outlets a on a.member_id=m.id and a.outlet_id=p.outlet_id and a.business_id=p.business_id
   cross join lateral (select (p.profile->'shift'->>'start')::int as starts,(p.profile->'shift'->>'end')::int as ends,
     p.profile->'shift'->'days' as days) s
   where p.outlet_id=o and m.active and
    ((s.days @> to_jsonb(extract(dow from today+1)::int) and dinner>=s.starts and (s.ends<s.starts or dinner<s.ends))
     or (s.ends<s.starts and dinner<s.ends and s.days @> to_jsonb(extract(dow from today)::int)));
  if seats<(cfg->>'short')::int then
    return query select 'short'::text,(today+1)::text,null::public.ulid,'Cover the dinner shift on '||(today+1)::text,
      seats::text||' scheduled, '||(cfg->>'short')||' needed. Confirm availability with the staff group.',false;
  end if;
 end if;
 if cfg?'missed' then
  return query select 'missed'::text,p.member_id||'/'||d.day::text,null::public.ulid,'Check attendance for '||left(m.name::json#>>'{}',72),
    'No check-in was recorded for the usual shift. Confirm attendance with the team.',true
   from private.staff_profiles p join public.members m on m.id=p.member_id and m.business_id=p.business_id
   join public.member_outlets a on a.member_id=m.id and a.outlet_id=p.outlet_id and a.business_id=p.business_id
   cross join lateral (select (p.profile->'shift'->>'start')::int as starts,(p.profile->'shift'->>'end')::int as ends,
     p.profile->'shift'->'days' as days) s
   cross join lateral (values(today),(today-1)) d(day)
   cross join lateral (select (d.day+make_interval(mins=>s.starts)) at time zone zone as begins,
      (d.day+make_interval(mins=>s.ends+case when s.ends<s.starts then 1440 else 0 end)) at time zone zone as ends) h
   where p.outlet_id=o and m.active and s.days @> to_jsonb(extract(dow from d.day)::int)
    and stamp>=h.begins+make_interval(mins=>(cfg->>'missed')::int) and stamp<h.ends
    and not exists(select 1 from public.check_ins c where c.outlet_id=o and c.member_id=p.member_id and c.type='in'
      and c.at between floor(extract(epoch from h.begins-interval '1 hour')*1000)::bigint and ms);
 end if;

 if cfg?'regular' then
  return query select 'regular'::text,c.id::text,null::public.ulid,'Check in with '||left(c.name::json#>>'{}',72),
    'A regular guest has not ordered recently. Check contact preferences before following up.',false
   from public.customers c join public.orders d on d.customer_id=c.id and d.business_id=c.business_id
   where d.outlet_id=o and c.archived_at is null and d.status in ('delivered','collected','done')
    group by c.id having count(*)>=3 and max(d.status_changed_at)<=ms-(cfg->>'regular')::bigint*86400000;
 end if;
 if cfg?'payday' then
  return query select 'payday'::text,a.id||'/'||today::text,null::public.ulid,'Review a khata reminder for '||left(c.name::json#>>'{}',68),
    'This account has a balance on its reminder day. Check the khata before sending a message.',false
   from public.credit_accounts a join public.customers c on c.id=a.customer_id and c.business_id=a.business_id
   where a.outlet_id=o and c.archived_at is null and a.reminder->>'enabled'='true'
    and a.reminder->>'dayOfMonth'~'^(?:[1-9]|[12][0-9]|3[01])$'
    and (a.reminder->>'dayOfMonth'=extract(day from today)::int::text
      or (extract(day from today+1)=1 and (a.reminder->>'dayOfMonth')>extract(day from today)::int::text
        and length(a.reminder->>'dayOfMonth')=2))
    and (select sum(case e.type when 'payment' then -e.amount when 'refund' then 0 else e.amount end)
      from public.credit_entries e where e.outlet_id=o and e.account_id=a.id and e.currency=a.currency)>=(cfg->>'payday')::bigint;
 end if;

 if cfg?'channel' then
  return query select 'channel'::text,t.id::text,t.id,null::text,null::text,false from private.operator_monitors m
    join public.tasks t on t.id=m.alert_task_id and t.outlet_id=m.outlet_id
    where m.outlet_id=o and t.status in ('open','waiting');
  return query select 'channel'::text,d.id||'/'||(entry->>'source'),null::public.ulid,'Reconnect '||(entry->>'source'),
    'The shop computer reported a signed-out delivery portal. Sign in on that computer and check for missed orders.',true
   from private.service_companions d join private.service_companion_reports r on r.device_id=d.id
   cross join lateral jsonb_array_elements(r.sources) entry
   join private.channel_gaps g on g.device_id=d.id and g.source=entry->>'source'
   where d.outlet_id=o and d.kind='extension' and d.revoked_at is null and d.expires_at>ms
     and entry->>'state'='signed-out' and g.since<=ms-(cfg->>'channel')::bigint*60000;
 end if;
end $$;

create function private.run_outlet_checks(o public.ulid,stamp timestamptz)
returns int language plpgsql security invoker set search_path='' as $$
declare cfg private.check_settings; r record; task public.ulid; seen public.ulid[]:='{}'; created int:=0;
 ms bigint:=floor(extract(epoch from stamp)*1000)::bigint;
begin
 select * into cfg from private.check_settings where outlet_id=o for update skip locked;
 if not found then return 0;end if;
 for r in select * from private.check_candidates(o,stamp,cfg.settings) order by rule,subject loop
  -- A resolved alert stays quiet until the condition clears. Reuse an open
  -- alert if the condition briefly cleared before anyone handled the task.
  select c.task_id into task from private.check_cases c join public.tasks t on t.id=c.task_id
    where c.rule=r.rule and c.outlet_id=o and c.subject=r.subject and (c.active or t.status<>'resolved')
    order by c.active desc,c.observed_at desc limit 1;
  if found then
   update private.check_cases set active=true where task_id=task and not active;
  else
   task:=r.linked_id;
   if task is null then
    task:=private.public_order_attempt_id(sha256(convert_to(gen_random_uuid()::text,'UTF8')));
    insert into public.tasks(id,business_id,outlet_id,kind,title,body,actions,assignee,status,due_at,created_at,updated_at)
      values(task,cfg.business_id,o,'check',to_json(r.title),to_json(r.body),'[]','owner','open',ms,ms,ms);
    insert into private.owner_task_definitions values(task,cfg.business_id,o,'check',null,'""',r.urgent,cfg.actor);
    insert into public.events(id,business_id,outlet_id,actor_type,actor_id,command,before_data,after_data,at)
      values(private.public_order_attempt_id(sha256(convert_to(gen_random_uuid()::text,'UTF8'))),
       cfg.business_id,o,'system','mise','checks.open','null',json_build_object('rule',r.rule,'taskId',task),ms);
    created:=created+1;
   end if;
   insert into private.check_cases values(cfg.business_id,o,r.rule,r.subject,task,r.linked_id is not null,true,stamp)
    on conflict(task_id) do update set active=true;
  end if;
  seen:=array_append(seen,task);
 end loop;
 update private.check_cases set active=false where outlet_id=o and active and not (task_id=any(seen));
 update private.check_settings set scanned_at=stamp where outlet_id=o;
 return created;
end $$;

-- Tell the human reader that the system opened this task. Keep all existing
-- Inbox actions, role checks, receipts and Undo decisions in their own handler.
alter function private.owner_task_projection(public.tasks) rename to owner_task_before_checks;
create function private.owner_task_projection(t public.tasks) returns json
language plpgsql stable security invoker set search_path='' as $$
declare data json:=private.owner_task_before_checks(t);
begin
 if exists(select 1 from private.check_cases c where c.task_id=t.id and not c.linked) then
  return (data::jsonb||jsonb_build_object('authorJson','"Mise checks"'))::json;
 end if;
 return data;
end $$;

-- Queue once per transaction. The deferred drain sees the complete record
-- including its linked rows, and cannot invalidate a user's original write.
create function private.queue_outlet_checks() returns trigger
language plpgsql security definer set search_path='' as $$
declare o public.ulid;
begin
 if tg_table_name='service_companion_reports' then
   select outlet_id into o from private.service_companions where id=case when tg_op='DELETE' then old.device_id else new.device_id end;
 else o:=case when tg_op='DELETE' then old.outlet_id else new.outlet_id end;
 end if;
 if exists(select 1 from private.check_settings where outlet_id=o and settings<>'{}') then
   insert into private.check_queue values(o) on conflict do nothing;
 end if;
 return null;
end $$;
create function private.drain_outlet_checks() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 delete from private.check_queue where outlet_id=new.outlet_id;
 begin
   perform private.run_outlet_checks(new.outlet_id,clock_timestamp());
 exception when others then
   -- Leave the previous scan timestamp intact. The scheduled sweep retries.
   raise warning 'Mise checks deferred to the next sweep (%)',sqlstate;
 end;
 return null;
end $$;
create constraint trigger check_outlet_changes after insert on private.check_queue
 deferrable initially deferred for each row execute function private.drain_outlet_checks();
do $$ declare source regclass;
begin
 foreach source in array array['public.orders'::regclass,'public.day_closings','public.stock_items',
   'private.staff_profiles','public.check_ins','public.credit_accounts','public.credit_entries',
   'private.payment_sources','private.portal_order_reviews','private.kitchen_alarm_tasks',
   'private.service_companion_reports'] loop
  execute format('create trigger queue_checks after insert or update or delete on %s for each row execute function private.queue_outlet_checks()',source);
 end loop;
end $$;

create trigger queue_agent_gap after update of alert_task_id on private.operator_monitors
 for each row execute function private.queue_outlet_checks();

create function private.run_builtin_checks() returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare o public.ulid; created int:=0; failed int:=0;
begin
 for o in select outlet_id from private.check_settings where settings<>'{}' order by outlet_id loop
  begin
   created:=created+private.run_outlet_checks(o,clock_timestamp());
  exception when others then failed:=failed+1;
  end;
 end loop;
 return jsonb_build_object('created',created,'failed',failed);
end $$;
create function public.run_builtin_checks() returns jsonb language sql security invoker set search_path=''
 as $$select private.run_builtin_checks()$$;
revoke all on function private.check_candidates(public.ulid,timestamptz,jsonb),
 private.run_outlet_checks(public.ulid,timestamptz),private.owner_task_projection(public.tasks),
 private.queue_outlet_checks(),private.drain_outlet_checks(),private.run_builtin_checks(),public.run_builtin_checks()
 from public,anon,authenticated,service_role;
grant execute on function private.run_builtin_checks(),public.run_builtin_checks() to service_role;
