-- A code selects a pending request. Only a signed-in, assigned operator
-- comparing the device's own fingerprint can grant access to this outlet.
create table private.service_invitations (
  id public.ulid primary key,
  business_id public.ulid not null, outlet_id public.ulid not null,
  kind text not null check (kind in ('extension','order-phone')),
  name text not null check (name=btrim(name) and length(name) between 1 and 80 and name!~'[[:cntrl:]]'),
  sources text[] not null check (cardinality(sources) between 1 and 5 and array_ndims(sources)=1
    and array_position(sources,null) is null and
    ((kind='extension' and sources <@ array['foodpanda','pathao']::text[])
      or (kind='order-phone' and sources <@ array['whatsapp','bkash','nagad','calls','staff-group']::text[]))),
  code text not null check ((kind='extension' and code~'^[0-9]{6}$') or
      (kind='order-phone' and code~'^[0-9a-f]{64}$')),
  issued_at public.utc_ms not null, expires_at public.utc_ms not null check (expires_at=issued_at+600000),
  closed_at public.utc_ms check (closed_at>=issued_at),
  accepted_id public.ulid check (accepted_id is null or closed_at is not null),
  foreign key (business_id,outlet_id) references public.outlets(business_id,id) on delete cascade
);
create index service_invitation_outlet on private.service_invitations(business_id,outlet_id);
create unique index service_invitation_current on private.service_invitations(outlet_id,kind) where closed_at is null;
create unique index service_invitation_code on private.service_invitations(code) where closed_at is null;
create index service_invitation_timeout on private.service_invitations(expires_at) where closed_at is null;
create table private.service_claims (
  id public.ulid primary key, invitation_id public.ulid not null references private.service_invitations(id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash)=32),
  claimed_at public.utc_ms not null
);
create index service_claim_invitation on private.service_claims(invitation_id);
create table private.service_pairing_changes (
  event_id public.ulid primary key,
  business_id public.ulid not null, outlet_id public.ulid not null, member_id public.ulid not null,
  choice jsonb not null,
  foreign key (business_id,outlet_id) references public.outlets(business_id,id) on delete cascade,
  foreign key (business_id,member_id) references public.members(business_id,id)
);
create index service_change_actor on private.service_pairing_changes(business_id,member_id);
create index service_change_outlet on private.service_pairing_changes(business_id,outlet_id);
alter table private.service_invitations enable row level security;
alter table private.service_invitations force row level security;
alter table private.service_claims enable row level security;
alter table private.service_claims force row level security;
alter table private.service_pairing_changes enable row level security;
alter table private.service_pairing_changes force row level security;
revoke all on private.service_invitations,private.service_claims,private.service_pairing_changes
  from public,anon,authenticated,service_role;

-- The device creates its own credential. The adapter sends only its hash.
-- An exact retry can recover an approval even after the original reply was lost.
create function private.claim_service_pairing(ticket public.ulid,device_kind text,invite_code text,proof text)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare invitation private.service_invitations; claim private.service_claims;
  device private.service_companions; at_ms public.utc_ms; fingerprint text;
begin
  if ticket is null or proof is null or proof!~'^[a-f0-9]{64}$' or
     device_kind is null or device_kind not in ('extension','order-phone') or invite_code is null or
     (device_kind='extension' and invite_code!~'^[0-9]{6}$') or
     (device_kind='order-phone' and invite_code!~'^[0-9a-f]{64}$') then return null; end if;
  select c.* into claim from private.service_claims c where c.id=ticket;
  if found then
    if claim.token_hash<>decode(proof,'hex') then return null; end if;
    select i.* into invitation from private.service_invitations i where i.id=claim.invitation_id for update;
  else
    select i.* into invitation from private.service_invitations i
      where i.code=invite_code and i.kind=device_kind and i.closed_at is null for update;
  end if;
  if invitation.id is null or invitation.kind<>device_kind or invitation.code<>invite_code or
     invitation.id=ticket then return null; end if;
  at_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if invitation.issued_at>at_ms then return null; end if;
  fingerprint:=private.device_pairing_verification(decode(proof,'hex'));
  if invitation.closed_at is not null then
    if invitation.accepted_id is distinct from ticket or claim.id is null then return null; end if;
    select d.* into device from private.service_companions d
      where d.id=ticket and d.token_hash=claim.token_hash and d.revoked_at is null
        and d.enrolled_at<=at_ms and d.expires_at>at_ms and d.kind=device_kind
        and d.business_id=invitation.business_id and d.outlet_id=invitation.outlet_id;
    if not found then return null; end if;
    return jsonb_build_object('v',1,'id',ticket,'kind',device_kind,'state','approved',
      'verification',fingerprint,'expiresAt',device.expires_at,'sources',device.sources);
  end if;
  if invitation.expires_at<=at_ms then return null; end if;
  if claim.id is null then
    -- Check again under the invitation lock to serialize duplicate requests.
    select c.* into claim from private.service_claims c where c.id=ticket;
    if found then
      if claim.invitation_id<>invitation.id or claim.token_hash<>decode(proof,'hex') then return null; end if;
    else
      if (select count(*) from private.service_claims c where c.invitation_id=invitation.id)>=5 or
        exists(select 1 from private.devices d where d.id=ticket or d.token_hash=decode(proof,'hex')) or
        exists(select 1 from private.service_companions d where d.id=ticket or d.token_hash=decode(proof,'hex'))
        then return null; end if;
      insert into private.service_claims(id,invitation_id,token_hash,claimed_at)
        values(ticket,invitation.id,decode(proof,'hex'),at_ms) on conflict do nothing;
      if not found then return null; end if;
    end if;
  end if;
  return jsonb_build_object('v',1,'id',ticket,'kind',device_kind,'state','waiting',
    'verification',fingerprint,'expiresAt',invitation.expires_at,'sources','[]'::jsonb);
end $$;
revoke all on function private.claim_service_pairing(public.ulid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function private.claim_service_pairing(public.ulid,text,text,text) to service_role;
create function public.claim_service_pairing(p_id public.ulid,p_kind text,p_code text,p_token_hash text)
returns jsonb language sql security invoker set search_path='' as $$
  select private.claim_service_pairing(p_id,p_kind,p_code,p_token_hash)
$$;
revoke all on function public.claim_service_pairing(public.ulid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.claim_service_pairing(public.ulid,text,text,text) to service_role;

-- The server picks all clocks and codes. An event ID binds one complete
-- action to its actor. A replay returns the current view without a new grant.
create function private.manage_service_pairing(outlet public.ulid,expected jsonb,choice jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare scope jsonb; business public.ulid; actor public.ulid; stamp public.utc_ms;
  op text; subject public.ulid; audit public.ulid; old private.service_pairing_changes;
  invitation private.service_invitations; claim private.service_claims;
  selected text[]; issued text; random_bytes bytea; pending jsonb; snapshot jsonb;
begin
  scope:=private.owner_task_access(outlet);
  if scope is distinct from expected then raise insufficient_privilege using message='Check the current outlet.'; end if;
  business:=(scope->>'businessId')::public.ulid;
  actor:=(scope->>'memberId')::public.ulid;
  if choice is not null then
    if jsonb_typeof(choice)<>'object' or octet_length(choice::text)>2048 or
       not (choice ?& array['action','id','eventId']) or
       jsonb_typeof(choice->'action')<>'string' or jsonb_typeof(choice->'id')<>'string' or
       jsonb_typeof(choice->'eventId')<>'string' then
      raise invalid_parameter_value using message='Check this pairing change.'; end if;
    op:=choice->>'action'; subject:=(choice->>'id')::public.ulid; audit:=(choice->>'eventId')::public.ulid;
    if subject=audit or op not in ('invite','approve','cancel','revoke') then
      raise invalid_parameter_value using message='Check the original pairing action.'; end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('service:'||outlet::text,0));
    if private.owner_task_access(outlet) is distinct from scope then
      raise insufficient_privilege using message='Check the selected outlet again.'; end if;
    select a.* into old from private.service_pairing_changes a where a.event_id=audit;
    if found then
      if old.business_id<>business or old.outlet_id<>outlet or old.member_id<>actor or old.choice<>choice then
        raise insufficient_privilege using message='Keep the original device change.'; end if;
    else
      stamp:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
      if op='invite' then
        if choice-array['action','id','eventId','kind','name','sources']<>'{}'::jsonb or
           not (choice ?& array['kind','name','sources']) or jsonb_typeof(choice->'name')<>'string' or
           jsonb_typeof(choice->'kind')<>'string' or jsonb_typeof(choice->'sources')<>'array' or
           exists(select 1 from jsonb_array_elements(choice->'sources') s where jsonb_typeof(s)<>'string') then
          raise invalid_parameter_value using message='Choose the device name and channels.'; end if;
        selected:=array(select jsonb_array_elements_text(choice->'sources'));
        if cardinality(selected)<>(select count(distinct s) from unnest(selected) s) then
          raise invalid_parameter_value using message='Choose each channel once.'; end if;
        update private.service_invitations i set closed_at=stamp where i.closed_at is null and i.expires_at<=stamp;
        if exists(select 1 from private.service_invitations i where i.outlet_id=outlet and i.closed_at is null and i.kind=choice->>'kind')
          then raise invalid_parameter_value using message='Finish or cancel the open invitation first.'; end if;
        for attempt in 1..10 loop
          random_bytes:=sha256(uuid_send(gen_random_uuid())||uuid_send(gen_random_uuid()));
          issued:=case when choice->>'kind'='extension' then
            lpad(((get_byte(random_bytes,0)*65536+get_byte(random_bytes,1)*256+get_byte(random_bytes,2))%1000000)::text,6,'0')
            else encode(random_bytes,'hex') end;
          insert into private.service_invitations(id,business_id,outlet_id,kind,name,sources,code,issued_at,expires_at)
            values(subject,business,outlet,choice->>'kind',choice->>'name',selected,issued,stamp,stamp+600000)
            on conflict(code) where closed_at is null do nothing;
          exit when found;
          if attempt=10 then raise invalid_parameter_value using message='Try creating the invitation again.'; end if;
        end loop;
      elsif op='revoke' then
        if choice-array['action','id','eventId']<>'{}'::jsonb then
          raise invalid_parameter_value using message='Choose one paired device.'; end if;
        update private.service_companions d set revoked_at=stamp where d.business_id=business and d.outlet_id=outlet
          and d.id=subject and d.revoked_at is null;
        if not found then raise invalid_parameter_value using message='Check this paired device again.'; end if;
      else
        select i.* into invitation from private.service_invitations i where i.business_id=business and i.outlet_id=outlet
          and i.id=subject and i.closed_at is null for update;
        stamp:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
        if invitation.id is null or invitation.expires_at<=stamp or invitation.issued_at>stamp then
          raise invalid_parameter_value using message='Choose a current pairing invitation.'; end if;
        if op='approve' then
          if choice-array['action','id','eventId','requestId','verification']<>'{}'::jsonb or
             not (choice ?& array['requestId','verification']) or jsonb_typeof(choice->'requestId')<>'string' or
             jsonb_typeof(choice->'verification')<>'string' then
            raise invalid_parameter_value using message='Check all four verification groups.'; end if;
          select c.* into claim from private.service_claims c where c.invitation_id=subject and
            c.id=(choice->>'requestId')::public.ulid and c.id<>audit and c.claimed_at<=stamp and
            private.device_pairing_verification(c.token_hash)=choice->>'verification';
          if not found or exists(select 1 from private.devices d where d.id=claim.id or d.token_hash=claim.token_hash) then
            raise invalid_parameter_value using message='Compare the device verification again.'; end if;
          insert into private.service_companions(id,business_id,outlet_id,name,kind,sources,token_hash,enrolled_at,expires_at)
            values(claim.id,business,outlet,invitation.name,invitation.kind,invitation.sources,claim.token_hash,stamp,stamp+7776000000);
        elsif choice-array['action','id','eventId']<>'{}'::jsonb then
          raise invalid_parameter_value using message='Choose the invitation to cancel.'; end if;
        update private.service_invitations set closed_at=stamp,accepted_id=claim.id where id=subject;
      end if;
      insert into private.service_pairing_changes(event_id,business_id,outlet_id,member_id,choice)
        values(audit,business,outlet,actor,choice);
      insert into public.events(id,business_id,outlet_id,actor_type,actor_id,command,before_data,after_data,at)
        values(audit,business,outlet,'member',actor,'service.'||op,'null',
          jsonb_strip_nulls(jsonb_build_object('id',subject,'deviceId',claim.id))::json,stamp);
    end if;
  end if;
  snapshot:=private.service_snapshot(outlet);
  stamp:=(snapshot->>'at')::public.utc_ms;
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'kind',i.kind,'name',i.name,'sources',i.sources,
    'code',i.code,'issuedAt',i.issued_at,'expiresAt',i.expires_at,'requests',(
      select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'verification',private.device_pairing_verification(c.token_hash))
        order by c.claimed_at,c.id),'[]'::jsonb) from private.service_claims c
        where c.invitation_id=i.id and c.claimed_at<=stamp)) order by i.kind),'[]'::jsonb)
    into pending from private.service_invitations i where i.business_id=business and i.outlet_id=outlet
      and i.closed_at is null and i.issued_at<=stamp and i.expires_at>stamp;
  return jsonb_build_object('v',1,'eventId',audit,'snapshot',snapshot,'invitations',pending);
end $$;
revoke all on function private.manage_service_pairing(public.ulid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.manage_service_pairing(public.ulid,jsonb,jsonb) to authenticated;
create function public.manage_service_pairing(p_outlet_id public.ulid,p_expected jsonb,p_choice jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select private.manage_service_pairing(p_outlet_id,p_expected,p_choice)
$$;
revoke all on function public.manage_service_pairing(public.ulid,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.manage_service_pairing(public.ulid,jsonb,jsonb) to authenticated;
