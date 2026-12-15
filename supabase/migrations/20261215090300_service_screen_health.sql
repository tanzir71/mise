-- A phone-verified operator sees only screen status for an assigned outlet.
-- Reports are operational state. No device credentials, PINs, customer data
-- or staff journal rows are copied to the desk or its ordinary shop backup.
create table private.service_screen_reports (
  business_id public.ulid not null,
  outlet_id public.ulid not null,
  device_id public.ulid primary key,
  session_id public.ulid not null references private.device_sessions(id) on delete cascade,
  state text not null check (state in ('ready','stopped','sound')),
  reported_at public.utc_ms not null,
  foreign key (business_id,outlet_id,device_id)
    references private.devices(business_id,outlet_id,id) on delete cascade
);
create index service_screen_by_session on private.service_screen_reports(session_id);
alter table private.service_screen_reports enable row level security;
alter table private.service_screen_reports force row level security;
revoke all on private.service_screen_reports from public,anon,authenticated,service_role;

-- A signed-in screen can report only itself. The normal device and PIN
-- checks stay authoritative. The server supplies the time and the device ID.
create function private.report_service_screen(device_secret text, session_secret text, health text)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
  access jsonb;
  device public.ulid;
  at_ms public.utc_ms;
begin
  if health is null or health not in ('ready','stopped','sound') then
    raise invalid_parameter_value using message='Choose a screen status.';
  end if;
  access := private.read_device_session(device_secret,session_secret);
  if access is null then return null; end if;
  device := (access->>'deviceId')::public.ulid;
  perform 1 from private.devices d where d.id=device and d.revoked_at is null for update;
  if not found then return null; end if;
  -- Check both proofs again after acquiring the per-screen lock. A delayed
  -- packet from an earlier session cannot overwrite a newer sign-in report.
  access := private.read_device_session(device_secret,session_secret);
  at_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if access is null or (access->>'deviceId')::public.ulid<>device
    or (access->>'expiresAt')::bigint<=at_ms
    or not (access->'permissions' ? 'orders.read'
      or (access->>'mode'='counter' and access->'permissions' ? 'counter.sell')) then
    return null;
  end if;
  if not exists(select 1 from private.devices d where d.id=device
      and d.revoked_at is null and d.expires_at>at_ms)
    or not exists(select 1 from private.device_sessions s where s.id=(access->>'sessionId')::public.ulid
      and s.device_id=device and s.revoked_at is null and s.expires_at>at_ms for share) then
    return null;
  end if;
  if exists(
    select 1 from private.service_screen_reports r
    join private.device_sessions previous on previous.id=r.session_id
    join private.device_sessions incoming on incoming.id=(access->>'sessionId')::public.ulid
    where r.device_id=device and previous.id<>incoming.id and previous.created_at>incoming.created_at
  ) then return null; end if;
  insert into private.service_screen_reports(business_id,outlet_id,device_id,session_id,state,reported_at)
    values((access->>'businessId')::public.ulid,(access->>'outletId')::public.ulid,
      device,(access->>'sessionId')::public.ulid,health,at_ms)
    on conflict(device_id) do update set session_id=excluded.session_id,
      state=excluded.state, reported_at=excluded.reported_at;
  return jsonb_build_object('v',1,'deviceId',device,'state',health,'at',at_ms);
end $$;
revoke all on function private.report_service_screen(text,text,text) from public,anon,authenticated,service_role;
grant execute on function private.report_service_screen(text,text,text) to service_role;
create function public.report_service_screen(p_device_token text,p_session_token text,p_state text)
returns jsonb language sql security invoker set search_path='' as $$
  select private.report_service_screen(p_device_token,p_session_token,p_state)
$$;
revoke all on function public.report_service_screen(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.report_service_screen(text,text,text) to service_role;

-- Revalidate the reporting session on every desk read. Revocation, loss of
-- permission, a replaced PIN or logout invalidate a green check immediately.
create function private.service_screen_devices(business public.ulid,outlet public.ulid,at_ms public.utc_ms)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'businessId',d.business_id,'outletId',d.outlet_id,
    'name',d.name,'kind',d.mode,'enrolledAt',d.created_at,'expiresAt',d.expires_at,
    'sources','[]'::jsonb,
    'report',case when s.id is not null and p.member_id is not null and m.id is not null
      and d.expires_at>at_ms and r.reported_at<=at_ms
      and private.staff_device_allowed(d,p) and
        ('orders.read'=any(private.device_staff_permissions(d,m))
        or (d.mode='counter' and 'counter.sell'=any(private.device_staff_permissions(d,m))))
      then jsonb_build_object('at',r.reported_at,'requestId',null,'state',r.state,'sources','[]'::jsonb)
      else null end
  ) order by d.id),'[]'::jsonb)
  from private.devices d
  left join private.service_screen_reports r on r.device_id=d.id and r.business_id=d.business_id and r.outlet_id=d.outlet_id
  left join private.device_sessions s on s.id=r.session_id and s.device_id=d.id and s.business_id=d.business_id
    and s.outlet_id=d.outlet_id and s.revoked_at is null and s.expires_at>at_ms
  left join private.staff_pins p on p.business_id=d.business_id and p.member_id=s.member_id and p.revision=s.pin_revision
  left join public.members m on m.business_id=d.business_id and m.id=s.member_id
  where d.business_id=business and d.outlet_id=outlet and d.revoked_at is null
$$;
revoke all on function private.service_screen_devices(public.ulid,public.ulid,public.utc_ms) from public,anon,authenticated,service_role;

create function private.service_snapshot(outlet public.ulid)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare scope jsonb; at_ms public.utc_ms;
begin
  scope := private.owner_task_access(outlet);
  at_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  return jsonb_build_object('v',1,'access',scope,'at',at_ms,'request',null,
    'devices',private.service_screen_devices((scope->>'businessId')::public.ulid,outlet,at_ms));
end $$;
revoke all on function private.service_snapshot(public.ulid) from public,anon,authenticated,service_role;
grant execute on function private.service_snapshot(public.ulid) to authenticated;
create function public.service_snapshot(p_outlet_id public.ulid)
returns jsonb language sql security invoker set search_path='' as $$
  select private.service_snapshot(p_outlet_id)
$$;
revoke all on function public.service_snapshot(public.ulid) from public,anon,authenticated,service_role;
grant execute on function public.service_snapshot(public.ulid) to authenticated;
