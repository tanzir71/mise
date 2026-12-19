-- An owner may reconnect a historical reference without submitting a payment.
-- This table is deliberately outside the command, ticket and sync streams.
create table private.restored_payment_references (
  business_id public.ulid not null,
  outlet_id public.ulid not null,
  actor_id public.ulid not null,
  auth_user_id uuid not null,
  command_id public.ulid not null,
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  registered_at timestamptz not null default now(),
  primary key (business_id, outlet_id, actor_id, auth_user_id, command_id)
);
alter table private.restored_payment_references enable row level security;
alter table private.restored_payment_references force row level security;
revoke all on private.restored_payment_references from public, anon, authenticated, service_role;

create function private.review_restored_payment(
  p_business public.ulid, p_outlet public.ulid, p_actor public.ulid,
  p_command public.ulid, p_hash text, p_register boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  a jsonb := private.payment_original_actor(p_outlet);
  subject uuid := (select auth.uid());
  session_id uuid := (a->>'session')::uuid;
  outcome text := 'unconfirmed';
  registered_hash text;
begin
  if subject is null or session_id is null or p_business is null or p_actor is null
    or p_outlet is null or p_command is null or p_register is null or p_hash is null
    or p_hash !~ '^[0-9a-f]{64}$'
    or a->>'businessId' is distinct from p_business::text
    or a->>'actorId' is distinct from p_actor::text then raise insufficient_privilege; end if;
  perform private.assert_native_payment_session(subject,session_id);
  perform pg_advisory_xact_lock(hashtextextended(p_command::text,0));
  -- Never disclose the existence of another account's command. No match
  -- is inconclusive and never constitutes permission to resend money.
  if exists (select 1 from private.native_payment_actions x
    where x.id=p_command and x.business_id=p_business and x.outlet_id=p_outlet
      and x.actor_id=p_actor and x.auth_user_id=subject and x.request_hash=p_hash) then
    outcome := 'applied';
  elsif exists (select 1 from private.native_payment_withdrawals x
    where x.command_id=p_command and x.business_id=p_business and x.outlet_id=p_outlet
      and x.actor_id=p_actor and x.auth_user_id=subject and x.request_hash=p_hash) then
    outcome := 'withdrawn';
  end if;
  if p_register and outcome <> 'unconfirmed' then
    insert into private.restored_payment_references
      (business_id,outlet_id,actor_id,auth_user_id,command_id,request_hash)
      values (p_business,p_outlet,p_actor,subject,p_command,p_hash)
      on conflict do nothing;
  end if;
  select r.request_hash into registered_hash from private.restored_payment_references r
    where r.business_id=p_business and r.outlet_id=p_outlet and r.actor_id=p_actor
      and r.auth_user_id=subject and r.command_id=p_command;
  if registered_hash is not null and registered_hash <> p_hash then raise insufficient_privilege; end if;
  perform private.assert_native_payment_session(subject,session_id);
  return jsonb_build_object('commandId',p_command,'requestHash',p_hash,
    'outcome',outcome,'registered',registered_hash is not null);
end $$;
create function public.review_restored_payment(
  p_business public.ulid, p_outlet public.ulid, p_actor public.ulid,
  p_command public.ulid, p_hash text, p_register boolean
) returns jsonb language sql security invoker set search_path = '' as $$
  select private.review_restored_payment(p_business,p_outlet,p_actor,p_command,p_hash,p_register)
$$;
revoke all on function private.review_restored_payment(public.ulid,public.ulid,public.ulid,public.ulid,text,boolean),
  public.review_restored_payment(public.ulid,public.ulid,public.ulid,public.ulid,text,boolean)
  from public,anon,authenticated,service_role;
grant execute on function private.review_restored_payment(public.ulid,public.ulid,public.ulid,public.ulid,text,boolean),
  public.review_restored_payment(public.ulid,public.ulid,public.ulid,public.ulid,text,boolean) to authenticated;
