-- Companion pairing belongs to the extension and order-phone installers.
-- Keep their capabilities separate from staff screens, staff PINs and owner Auth.
create table private.service_companions (
  id public.ulid primary key, business_id public.ulid not null, outlet_id public.ulid not null,
  name text not null check (name=btrim(name) and length(name) between 1 and 80),
  kind text not null check (kind in ('extension','order-phone')),
  sources text[] not null check (cardinality(sources) between 1 and 5 and array_ndims(sources)=1
    and array_position(sources,null) is null and
    ((kind='extension' and sources <@ array['foodpanda','pathao']::text[])
      or (kind='order-phone' and sources <@ array['whatsapp','bkash','nagad','calls','staff-group']::text[]))),
  token_hash bytea not null unique check (octet_length(token_hash)=32),
  enrolled_at public.utc_ms not null, expires_at public.utc_ms not null check (expires_at>enrolled_at),
  revoked_at public.utc_ms check (revoked_at>=enrolled_at),
  foreign key (business_id,outlet_id) references public.outlets(business_id,id) on delete cascade,
  unique (business_id,outlet_id,id)
);
create function private.unique_service_sources() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if cardinality(new.sources)<>(select count(distinct source) from unnest(new.sources) source)
    or exists(select 1 from private.devices d where d.id=new.id) then
    raise invalid_parameter_value using message='Check the paired device and its sources.';
  end if;
  return new;
end $$;
revoke all on function private.unique_service_sources() from public,anon,authenticated,service_role;
create trigger unique_service_sources before insert or update of sources,id on private.service_companions
  for each row execute function private.unique_service_sources();

create table private.service_requests (
  id public.ulid primary key, event_id public.ulid unique not null, check (id<>event_id),
  ordinal bigint generated always as identity,
  business_id public.ulid not null, outlet_id public.ulid not null, member_id public.ulid not null,
  requested_at public.utc_ms not null,
  targets public.ulid[] not null check (cardinality(targets)>0),
  foreign key (business_id,outlet_id) references public.outlets(business_id,id) on delete cascade,
  foreign key (business_id,member_id) references public.members(business_id,id)
);
create index service_requests_current on private.service_requests(business_id,outlet_id,ordinal desc);
create index service_requests_actor on private.service_requests(business_id,member_id);
create table private.service_companion_reports (
  device_id public.ulid primary key references private.service_companions(id) on delete cascade,
  request_id public.ulid references private.service_requests(id),
  reported_at public.utc_ms not null,
  state text not null check (state in ('ready','stopped','permission','battery','sound')),
  sources jsonb not null check (jsonb_typeof(sources)='array' and jsonb_array_length(sources)<=5)
);
create index service_companion_report_request on private.service_companion_reports(request_id);
alter table private.service_companions enable row level security;
alter table private.service_companions force row level security;
alter table private.service_requests enable row level security;
alter table private.service_requests force row level security;
alter table private.service_companion_reports enable row level security;
alter table private.service_companion_reports force row level security;
revoke all on private.service_companions, private.service_requests, private.service_companion_reports
  from public,anon,authenticated,service_role;
revoke all on sequence private.service_requests_ordinal_seq from public,anon,authenticated,service_role;

-- Requests are idempotent under their original ID. A delayed retry of an
-- earlier request never moves it to the front or expands the recipient set.
create function private.start_service(outlet public.ulid,expected jsonb,request_id public.ulid,event_id public.ulid)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare scope jsonb; business public.ulid; actor public.ulid; at_ms public.utc_ms;
  selected public.ulid[]; saved private.service_requests;
begin
  scope:=private.owner_task_access(outlet);
  if scope is distinct from expected or request_id is null or event_id is null or request_id=event_id then
    raise insufficient_privilege using message='Check this outlet and member again.';
  end if;
  business:=(scope->>'businessId')::public.ulid;
  actor:=(scope->>'memberId')::public.ulid;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('service:'||outlet::text,0));
  if private.owner_task_access(outlet) is distinct from scope then
    raise insufficient_privilege using message='Check the selected outlet again.';
  end if;
  select r.* into saved from private.service_requests r where r.id=request_id;
  if found then
    if saved.business_id<>business or saved.outlet_id<>outlet or saved.member_id<>actor or saved.event_id<>event_id then
      raise insufficient_privilege using message='Open the original request.';
    end if;
  else
    at_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    select array_agg(c.id order by c.id) into selected from private.service_companions c
      where c.business_id=business and c.outlet_id=outlet and c.revoked_at is null
        and c.enrolled_at<=at_ms and c.expires_at>at_ms;
    if selected is null then raise invalid_parameter_value using message='Pair a shop PC or order phone first.'; end if;
    insert into private.service_requests(id,event_id,business_id,outlet_id,member_id,requested_at,targets)
      values(request_id,event_id,business,outlet,actor,at_ms,selected) returning * into saved;
    insert into public.events(id,business_id,outlet_id,actor_type,actor_id,command,before_data,after_data,at)
      values(event_id,business,outlet,'member',actor,'service.start','null',
        jsonb_build_object('id',request_id,'devices',cardinality(selected))::json,at_ms);
  end if;
  return jsonb_build_object('v',1,'access',scope,'id',saved.id,'eventId',saved.event_id,
    'at',saved.requested_at,'devices',cardinality(saved.targets));
end $$;
revoke all on function private.start_service(public.ulid,jsonb,public.ulid,public.ulid) from public,anon,authenticated,service_role;
grant execute on function private.start_service(public.ulid,jsonb,public.ulid,public.ulid) to authenticated;
create function public.start_service(p_outlet_id public.ulid,p_expected jsonb,p_id public.ulid,p_event_id public.ulid)
returns jsonb language sql security invoker set search_path='' as $$
  select private.start_service(p_outlet_id,p_expected,p_id,p_event_id)
$$;
revoke all on function public.start_service(public.ulid,jsonb,public.ulid,public.ulid) from public,anon,authenticated,service_role;
grant execute on function public.start_service(public.ulid,jsonb,public.ulid,public.ulid) to authenticated;

-- A service-role adapter forwards only the proof of the reporting companion.
-- Neither the device nor the adapter chooses the outlet, report clock or action.
create function private.visit_service_companion(secret text,health jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare d private.service_companions; latest private.service_requests; previous private.service_companion_reports;
  at_ms public.utc_ms; status text; entry jsonb; source text; response text;
  seen text[]:='{}'; ack public.ulid; command jsonb;
begin
  if secret is null or secret!~'^[A-Za-z0-9_-]{43}$' then return null; end if;
  select c.* into d from private.service_companions c where c.token_hash=sha256(convert_to(secret,'UTF8'))
    and c.revoked_at is null for update;
  if not found then return null; end if;
  at_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if d.expires_at<=at_ms or d.enrolled_at>at_ms then return null; end if;
  select r.* into latest from private.service_requests r where r.business_id=d.business_id
    and r.outlet_id=d.outlet_id order by r.ordinal desc limit 1;
  if latest.id is not null and not (d.id=any(latest.targets)) then latest:=null; end if;
  select r.* into previous from private.service_companion_reports r where r.device_id=d.id;
  if health is not null then
    if jsonb_typeof(health)<>'object' or octet_length(health::text)>2048 or
      health-array['requestId','state','sources']<>'{}'::jsonb or
      not (health ?& array['requestId','state','sources']) or
      jsonb_typeof(health->'requestId') not in ('string','null') or
      jsonb_typeof(health->'state')<>'string' or jsonb_typeof(health->'sources')<>'array' then
      raise invalid_parameter_value using message='Check the status report.';
    end if;
    if (health->>'requestId') is distinct from latest.id::text then
      raise invalid_parameter_value using message='Refresh the current service request.';
    end if;
    status:=health->>'state';
    if (status not in ('ready','stopped','permission') and
       not (d.kind='order-phone' and status in ('sound','battery'))) or
       jsonb_array_length(health->'sources')>cardinality(d.sources) then
      raise invalid_parameter_value using message='Check the device state.';
    end if;
    for entry in select value from jsonb_array_elements(health->'sources') loop
      if jsonb_typeof(entry)<>'object' or entry-array['source','state']<>'{}'::jsonb
         or not (entry ?& array['source','state']) or jsonb_typeof(entry->'state')<>'string'
         or jsonb_typeof(entry->'source')<>'string' then
        raise invalid_parameter_value using message='Check the source status.';
      end if;
      source:=entry->>'source'; response:=entry->>'state';
      if not (source=any(d.sources)) or source=any(seen) or
        not (response in ('listening','stopped')
          or (d.kind='extension' and response in ('opening','signed-out','recipe-broken'))
          or (d.kind='order-phone' and response='permission')
          or (source='staff-group' and response='muted')) then
        raise invalid_parameter_value using message='Report only configured sources.';
      end if;
      seen:=array_append(seen,source);
    end loop;
    ack:=latest.id;
    insert into private.service_companion_reports(device_id,request_id,reported_at,state,sources)
      values(d.id,ack,at_ms,status,health->'sources')
      on conflict(device_id) do update set request_id=excluded.request_id, reported_at=excluded.reported_at,
        state=excluded.state,sources=excluded.sources;
  else
    ack:=previous.request_id;
  end if;
  if latest.id is not null and latest.id is distinct from ack and at_ms>=latest.requested_at and at_ms-latest.requested_at<90000 then
    command:=jsonb_build_object('id',latest.id,'deviceId',d.id,'at',latest.requested_at,
      'action',case when d.kind='extension' then 'open-tabs' else 'report' end,'sources',to_jsonb(d.sources));
  end if;
  return jsonb_build_object('v',1,'deviceId',d.id,'at',at_ms,'requestId',latest.id,'command',command);
end $$;
revoke all on function private.visit_service_companion(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.visit_service_companion(text,jsonb) to service_role;
create function public.visit_service_companion(p_device_token text,p_health jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select private.visit_service_companion(p_device_token,p_health)
$$;
revoke all on function public.visit_service_companion(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.visit_service_companion(text,jsonb) to service_role;

create or replace function private.service_snapshot(outlet public.ulid)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare scope jsonb; at_ms public.utc_ms; business public.ulid; latest private.service_requests; devices jsonb;
begin
  scope:=private.owner_task_access(outlet);
  business:=(scope->>'businessId')::public.ulid;
  select r.* into latest from private.service_requests r where r.business_id=business
    and r.outlet_id=outlet order by r.ordinal desc limit 1;
  at_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',c.id,'businessId',c.business_id,'outletId',c.outlet_id,'kind',c.kind,'name',c.name,
    'enrolledAt',c.enrolled_at,'expiresAt',c.expires_at,'sources',to_jsonb(c.sources),
    'report',case when r.device_id is null then null else jsonb_build_object(
      'at',r.reported_at,'requestId',r.request_id,'state',r.state,'sources',r.sources) end
  ) order by c.id),'[]'::jsonb) into devices
  from private.service_companions c
  left join private.service_companion_reports r on r.device_id=c.id and r.reported_at<=at_ms
  where c.business_id=business and c.outlet_id=outlet and c.revoked_at is null and c.enrolled_at<=at_ms;
  return jsonb_build_object('v',1,'access',scope,'at',at_ms,
    'request',case when latest.id is null then null else jsonb_build_object(
      'id',latest.id,'at',latest.requested_at,'memberId',latest.member_id,
      'targets',(select coalesce(jsonb_agg(c.id order by c.id),'[]'::jsonb)
        from private.service_companions c where c.business_id=business and c.outlet_id=outlet
          and c.revoked_at is null and c.id=any(latest.targets))) end,
    'devices',devices||private.service_screen_devices(business,outlet,at_ms));
end $$;
