-- Only the Edge Function can spend the installation's configured allowance.
-- No customer content, account credentials or model results enter this ledger.
create table private.vision_months (
  outlet_id public.ulid not null references public.outlets(id) on delete cascade,
  period date not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  spent bigint not null default 0 check (spent between 0 and 1000000000000),
  primary key (outlet_id,period)
);
create table private.vision_attempts (
  outlet_id public.ulid not null,
  request_id public.ulid not null,
  period date not null,
  member_id public.ulid not null,
  price bigint not null check (price between 1 and 1000000000000),
  reserved_at timestamptz not null default clock_timestamp(),
  primary key (outlet_id,request_id),
  foreign key (outlet_id,period) references private.vision_months on delete cascade
);
create index vision_attempts_month on private.vision_attempts(outlet_id,period);
alter table private.vision_months enable row level security;
alter table private.vision_months force row level security;
alter table private.vision_attempts enable row level security;
alter table private.vision_attempts force row level security;
revoke all on private.vision_months, private.vision_attempts from public, anon, authenticated, service_role;

create function private.vision_allowance(
  account_id uuid, business public.ulid, outlet public.ulid, actor public.ulid,
  actor_role text, currency_code text, unit_price bigint, monthly_cap bigint,
  attempt public.ulid, quoted_month text
) returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare
  month_start date;
  usage_row private.vision_months;
  outcome text := 'quote';
begin
  if current_setting('role',true) is distinct from 'service_role' or auth.uid() is not null
    or actor_role is null or actor_role not in ('owner','manager')
    or currency_code is null or currency_code !~ '^[A-Z]{3}$'
    or unit_price is null or monthly_cap is null or unit_price < 1
    or monthly_cap not between 1 and 1000000000000
    or unit_price > monthly_cap or (attempt is null) <> (quoted_month is null) then
    raise insufficient_privilege using message='Check the reader settings.';
  end if;
  -- account_id is resolved from Auth by the function, never from the request body.
  perform 1 from public.outlets o
    join public.members m on m.business_id=o.business_id
    join auth.users u on u.id=m.auth_user_id
    where o.id=outlet and o.business_id=business and o.currency=currency_code
      and m.id=actor and m.role=actor_role and m.active and u.id=account_id
      and not u.is_anonymous and coalesce(u.phone,'')<>'' and u.phone_confirmed_at is not null
      and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
    for share of o,m,u;
  if not found then raise insufficient_privilege using message='Use an assigned outlet.'; end if;
  if actor_role='manager' then
    perform 1 from public.member_outlets mo where mo.business_id=business
      and mo.outlet_id=outlet and mo.member_id=actor for share;
    if not found then raise insufficient_privilege using message='Use an assigned outlet.'; end if;
  end if;
  -- Serialize concurrent devices before choosing the billing month. A request
  -- ID remains spent across month boundaries, rate changes and lost responses.
  if attempt is not null then
    perform pg_advisory_xact_lock(hashtextextended('mise-vision:'||outlet::text,0));
  end if;
  month_start := date_trunc('month',clock_timestamp() at time zone 'UTC')::date;
  select * into usage_row from private.vision_months m
    where m.outlet_id=outlet and m.period=month_start;
  if found and usage_row.currency<>currency_code then
    raise insufficient_privilege using message='Check the outlet currency.';
  end if;
  if attempt is not null then
    if quoted_month<>to_char(month_start,'YYYY-MM') then outcome:='changed';
    elsif exists (select 1 from private.vision_attempts a
                  where a.outlet_id=outlet and a.request_id=attempt) then outcome:='duplicate';
    elsif coalesce(usage_row.spent,0) > monthly_cap-unit_price then outcome:='limit';
    else
      insert into private.vision_months as m (outlet_id,period,currency,spent)
        values(outlet,month_start,currency_code,unit_price)
        on conflict(outlet_id,period) do update set spent=m.spent+excluded.spent
        where m.spent<=monthly_cap-excluded.spent and m.currency=excluded.currency
        returning * into strict usage_row;
      insert into private.vision_attempts(outlet_id,request_id,period,member_id,price)
        values(outlet,attempt,month_start,actor,unit_price);
      outcome:='reserved';
    end if;
  end if;
  return jsonb_build_object('state',outcome,'spent',coalesce(usage_row.spent,0),
    'month',to_char(month_start,'YYYY-MM'),'outletId',outlet,'requestId',attempt);
end $$;
revoke all on function private.vision_allowance(uuid,public.ulid,public.ulid,public.ulid,text,text,bigint,bigint,public.ulid,text)
  from public,anon,authenticated,service_role;
grant execute on function private.vision_allowance(uuid,public.ulid,public.ulid,public.ulid,text,text,bigint,bigint,public.ulid,text) to service_role;

create function public.vision_allowance(
  p_account uuid,p_business public.ulid,p_outlet public.ulid,p_actor public.ulid,
  p_role text,p_currency text,p_price bigint,p_cap bigint,p_attempt public.ulid,p_month text
) returns jsonb language sql security invoker set search_path='' as $$
  select private.vision_allowance(p_account,p_business,p_outlet,p_actor,p_role,p_currency,p_price,p_cap,p_attempt,p_month)
$$;
revoke all on function public.vision_allowance(uuid,public.ulid,public.ulid,public.ulid,text,text,bigint,bigint,public.ulid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.vision_allowance(uuid,public.ulid,public.ulid,public.ulid,text,text,bigint,bigint,public.ulid,text) to service_role;
