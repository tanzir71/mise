-- The only cross-member entry point is the authenticated, outlet-scoped Team RPC.
-- Link and PIN reads resolve identity inside the existing attendance boundary.
create index if not exists performance_outlet_taps on public.events (outlet_id,at,order_id)
 where actor_type='member' and command in ('order.status','kitchen.acknowledge','kitchen.ready');
create index if not exists performance_undone on public.events (outlet_id,undo_of) where undo_of is not null;

create function private.performance_rows(shop public.ulid,person public.ulid,until_ms public.utc_ms)
returns jsonb language sql stable security invoker set search_path='' as $$
with zone as (
 select s.timezone tz,s.business_id biz,(to_timestamp(until_ms/1000.0) at time zone s.timezone)::date today
 from public.outlets s where s.id=shop
), bounds as (
 select *, (extract(epoch from ((today-27)::timestamp at time zone tz))*1000)::bigint since_ms from zone
), traffic as (
 select date_trunc('hour',to_timestamp(o.created_at/1000.0) at time zone z.tz) slot,count(*) orders
 from public.orders o cross join bounds z
 where o.business_id=z.biz and o.outlet_id=shop and o.created_at between z.since_ms and until_ms
 group by 1
), busy as (
 select slot from traffic where orders>=greatest(3,(select 2*avg(orders) from traffic))
), taps as materialized (
 select e.id,e.actor_member_id who,e.command,e.order_id,e.at,e.before_data prev,e.after_data following
 from public.events e cross join bounds z
 where e.outlet_id=shop and e.business_id=z.biz and e.actor_type='member'
 and e.command in ('order.status','kitchen.acknowledge','kitchen.ready')
 and e.at between z.since_ms and until_ms and (person is null or e.actor_member_id=person)
 and not exists(select 1 from public.events u where u.outlet_id=shop and u.undo_of=e.id)
), kitchen_steps as (
 -- A single Ready tap can generate several status changes. Never count its synthetic transitions.
 select t.id receipt,t.who,t.order_id,t.command,(t.following->>'occurredAt')::bigint at_ms,step.id,step.n
 from taps t cross join lateral json_array_elements_text(t.following->'transitionEventIds') with ordinality step(id,n)
 where t.command in ('kitchen.acknowledge','kitchen.ready')
), order_taps as (
 select t.who,coalesce(k.at_ms,t.at) at_ms,
 case when k.command='kitchen.acknowledge' and k.n=1 then 'seen'
 when k.command='kitchen.ready' and t.following->>'status' in ('ready','ready_called') then 'ready'
 when k.command is not null then null
 when t.following->>'status' in ('kitchen_seen','making') then 'seen'
 when t.following->>'status' in ('ready','ready_called') then 'ready'
 when t.following->>'status' in ('confirmed','accepted') then 'confirm'
 when t.prev->>'status' in ('out','delivering') and t.following->>'status' in ('done','delivered')
 and t.following->>'type'='delivery' and t.following->>'source' not in ('foodpanda','pathao') then 'trip' end kind,
 (t.prev->>'statusChangedAt')::bigint previous_ms,(t.following->>'createdAt')::bigint created_ms,
 case when t.following->>'type'<>'delivery' then (t.following->>'scheduledFor')::bigint end deadline
 from taps t left join kitchen_steps k on k.id=t.id and k.who=t.who and k.order_id=t.order_id
 where t.command='order.status'
), arrivals as (
 -- Ignore entries after a break and shifts predating the recorded schedule.
 select c.member_id who,c.at at_ms,p.profile->'shift' shift,
 to_timestamp(c.at/1000.0) at time zone z.tz local_time,z.tz
 from public.check_ins c cross join bounds z
 join private.staff_profiles p on p.outlet_id=shop and p.business_id=z.biz
 where c.member_id=p.member_id and c.business_id=z.biz and c.outlet_id=shop
 and (person is null or c.member_id=person) and c.type='in'
 and c.at between z.since_ms-86400000 and until_ms and p.updated_at<=c.at
 and jsonb_typeof(p.profile->'shift')='object'
), shifts as (
 select *,local_time::date - case when (shift->>'end')::int < (shift->>'start')::int
 and local_time::time < make_time((shift->>'end')::int/60,(shift->>'end')::int%60,0)
 then 1 else 0 end shift_day from arrivals
), check_ins as (
 select who, min(at_ms) at_ms,shift_day,shift,tz from shifts
 where shift->'days' @> jsonb_build_array(extract(dow from shift_day)::integer)
 and ((shift->>'end')::int<(shift->>'start')::int or local_time::time<make_time((shift->>'end')::int/60,(shift->>'end')::int%60,0))
 group by who,shift_day,shift,tz
), facts as (
 select who,at_ms,kind,
 case when kind='confirm' then at_ms-created_ms when kind in ('trip','seen') then at_ms-previous_ms end elapsed,
 case when kind='ready' and deadline>=created_ms then at_ms<=deadline end punctual
 from order_taps where kind is not null and at_ms>=created_ms
 union all
 select who,at_ms,'clock',null,at_ms<=(extract(epoch from ((shift_day::timestamp+make_interval(mins=>(shift->>'start')::int)) at time zone tz))*1000)::bigint from check_ins
), slices as (
 select who,kind,elapsed,punctual,today,date_trunc('hour',to_timestamp(at_ms/1000.0) at time zone tz) slot
 from facts cross join bounds where at_ms between since_ms and until_ms and (elapsed is null or elapsed>=0)
), grouped as (
 select who,kind,today-slot::date age,extract(hour from slot)::integer hour_of_day,
 exists(select 1 from busy where busy.slot=slices.slot) rush,
 count(*) n,coalesce(sum(elapsed),0) ms,count(punctual) measured,count(*) filter(where punctual) on_time
 from slices group by who,kind,today,slot
)
select coalesce(jsonb_agg(jsonb_build_object('memberId',who,'kind',kind,'age',age,'hour',hour_of_day,
 'rush',rush,'n',n,'ms',ms,'measured',measured,'onTime',on_time) order by who,age,hour_of_day,kind),'[]'::jsonb) from grouped
$$;
revoke all on function private.performance_rows(public.ulid,public.ulid,public.utc_ms) from public,anon,authenticated,service_role;
create function private.read_team_performance(shop public.ulid) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare viewer public.ulid;clock_ms public.utc_ms;biz public.ulid;names jsonb;
begin
 viewer:=private.public_shop_actor(shop);
 select business_id into biz from public.members where id=viewer and active and role in ('owner','manager');
 if not found then raise insufficient_privilege using message='Reopen Team as an active manager.';end if;
 clock_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 select jsonb_agg(jsonb_build_object('id',m.id,'nameJson',m.name::text,'role',m.role) order by m.id)
 into names from public.members m where m.business_id=biz and m.role<>'agent'
 and (m.role='owner' or exists(select 1 from public.member_outlets a where a.member_id=m.id and a.business_id=biz and a.outlet_id=shop));
 return jsonb_build_object('v',1,'state','team','memberId',viewer,'outletId',shop,'serverAt',clock_ms,
 'names',coalesce(names,'[]'::jsonb),'rows',private.performance_rows(shop,null,clock_ms));
end $$;
revoke all on function private.read_team_performance(public.ulid) from public,anon,authenticated,service_role;
grant execute on function private.read_team_performance(public.ulid) to authenticated;
create function public.read_team_performance(p_outlet_id public.ulid) returns jsonb
language sql security invoker set search_path='' as $$ select private.read_team_performance(p_outlet_id) $$;
revoke all on function public.read_team_performance(public.ulid) from public,anon,authenticated,service_role;
grant execute on function public.read_team_performance(public.ulid) to authenticated;

-- Only the two service-only wrappers below can supply the result of the fresh scoped read.
create function private.my_performance(resolved jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare shop public.ulid;person public.ulid;clock_ms public.utc_ms;
begin
 if resolved->>'state'='limited' then return resolved;end if;
 if resolved->>'state' is distinct from 'view' then return jsonb_build_object('v',1,'state','missing');end if;
 shop:=(resolved#>>'{view,outletId}')::public.ulid;
 person:=(resolved#>>'{view,memberId}')::public.ulid;
 clock_ms:=(resolved#>>'{view,serverAt}')::public.utc_ms;
 if person is null or shop is null or clock_ms is null or not exists(
  select 1 from private.staff_profiles p where p.outlet_id=shop and p.member_id=person
  and p.profile#>'{permissions,viewOwnPerformance}'='true'::jsonb for share)
 then return jsonb_build_object('v',1,'state','missing');end if;
 return jsonb_build_object('v',1,'state','performance','memberId',person,'outletId',shop,'serverAt',clock_ms,
 'rows',private.performance_rows(shop,person,clock_ms));
end $$;
revoke all on function private.my_performance(jsonb) from public,anon,authenticated,service_role;

create function private.staff_link_performance(secret text,global_limit integer,link_limit integer) returns jsonb
language sql security definer set search_path='' set lock_timeout='2s' as $$
 select private.my_performance(private.visit_staff_link(secret,'read',null,null,global_limit,link_limit))
$$;
revoke all on function private.staff_link_performance(text,integer,integer) from public,anon,authenticated,service_role;
grant execute on function private.staff_link_performance(text,integer,integer) to service_role;
create function public.staff_link_performance(p_token text,p_global_limit integer,p_link_limit integer) returns jsonb
language sql security invoker set search_path='' as $$ select private.staff_link_performance(p_token,p_global_limit,p_link_limit) $$;
revoke all on function public.staff_link_performance(text,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.staff_link_performance(text,integer,integer) to service_role;

create function private.staff_device_performance(device_secret text,session_secret text,request_limit integer) returns jsonb
language sql security definer set search_path='' set lock_timeout='2s' as $$
 select private.my_performance(private.visit_staff_device(device_secret,session_secret,'read',null,null,request_limit))
$$;
revoke all on function private.staff_device_performance(text,text,integer) from public,anon,authenticated,service_role;
grant execute on function private.staff_device_performance(text,text,integer) to service_role;
create function public.staff_device_performance(p_device_token text,p_session_token text,p_request_limit integer) returns jsonb
language sql security invoker set search_path='' as $$ select private.staff_device_performance(p_device_token,p_session_token,p_request_limit) $$;
revoke all on function public.staff_device_performance(text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.staff_device_performance(text,text,integer) to service_role;
