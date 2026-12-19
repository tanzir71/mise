-- Owner-private, immutable JSON snapshots. They cannot enter the financial
-- command pipeline or advance an outlet's replication cursor.
create table private.owner_archives (
  subject uuid not null references auth.users(id) on delete cascade,
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  bytes integer not null check (bytes between 1 and 52428800),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (subject,digest)
);
create table private.owner_archive_parts (
  subject uuid not null,
  digest text not null,
  part integer not null check (part between 0 and 199),
  payload bytea not null check (octet_length(payload) between 1 and 262144),
  primary key (subject,digest,part),
  foreign key (subject,digest) references private.owner_archives on delete cascade
);
alter table private.owner_archives enable row level security;
alter table private.owner_archives force row level security;
alter table private.owner_archive_parts enable row level security;
alter table private.owner_archive_parts force row level security;
revoke all on private.owner_archives,private.owner_archive_parts from public,anon,authenticated,service_role;

create function private.owner_archive(p_action text,p_body jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  account uuid := (select auth.uid());
  session_id uuid := private.current_native_payment_session();
  key_hash text := p_body->>'digest';
  archive private.owner_archives;
  block integer;
  chunk bytea;
  answer jsonb;
begin
  if account is null or session_id is null or jsonb_typeof(p_body) is distinct from 'object'
     or octet_length(p_body::text)>351000 then raise insufficient_privilege; end if;
  if p_action='list' then
    select coalesce(jsonb_agg(jsonb_build_object('digest',a.digest,'bytes',a.bytes,
      'saved',a.completed_at,'started',a.started_at) order by a.started_at desc),'[]'::jsonb)
      into answer from private.owner_archives a where a.subject=account;
    return answer;
  end if;
  if key_hash is null or key_hash !~ '^[a-f0-9]{64}$' then raise invalid_parameter_value; end if;
  if p_action='begin' then
    perform pg_advisory_xact_lock(hashtextextended(account::text,1));
    if not exists(select 1 from private.owner_archives a where a.subject=account and a.digest=key_hash)
       and (select count(*) from private.owner_archives a where a.subject=account)>=10
       then raise sqlstate 'PT409' using message='Archive capacity reached'; end if;
    insert into private.owner_archives(subject,digest,bytes)
      values(account,key_hash,(p_body->>'bytes')::integer) on conflict do nothing;
  end if;
  select * into strict archive from private.owner_archives a
    where a.subject=account and a.digest=key_hash for update;
  if p_action='begin' then
    if archive.bytes is distinct from (p_body->>'bytes')::integer then raise invalid_parameter_value; end if;
    select jsonb_build_object('complete',archive.completed_at is not null,
      'received',coalesce(jsonb_agg(x.part order by x.part),'[]'::jsonb))
      into answer from private.owner_archive_parts x where x.subject=account and x.digest=key_hash;
  elsif p_action in ('put','get') then
    block := (p_body->>'part')::integer;
    if block is null or block<0 or block*262144>=archive.bytes then raise invalid_parameter_value; end if;
    if p_action='put' then
      chunk := decode(p_body->>'data','base64');
      if archive.completed_at is not null or octet_length(chunk) is distinct from
        least(262144,archive.bytes-block*262144) then raise invalid_parameter_value; end if;
      insert into private.owner_archive_parts(subject,digest,part,payload)
        values(account,key_hash,block,chunk)
        on conflict (subject,digest,part) do update set payload=excluded.payload;
      answer := jsonb_build_object('part',block);
    else
      if archive.completed_at is null then raise insufficient_privilege; end if;
      select jsonb_build_object('part',block,'data',encode(x.payload,'base64')) into strict answer
        from private.owner_archive_parts x where x.subject=account and x.digest=key_hash and x.part=block;
    end if;
  elsif p_action='finish' then
    select string_agg(x.payload,''::bytea order by x.part) into chunk
      from private.owner_archive_parts x where x.subject=account and x.digest=key_hash;
    if octet_length(chunk) is distinct from archive.bytes or encode(sha256(chunk),'hex')<>key_hash
      then raise invalid_parameter_value; end if;
    update private.owner_archives a set completed_at=coalesce(a.completed_at,clock_timestamp())
      where a.subject=account and a.digest=key_hash;
    answer := jsonb_build_object('digest',key_hash);
  elsif p_action='remove' and p_body->'confirmed'='true'::jsonb then
    delete from private.owner_archives a where a.subject=account and a.digest=key_hash;
    answer := jsonb_build_object('removed',key_hash);
  else raise invalid_parameter_value;
  end if;
  perform private.assert_native_payment_session(account,session_id);
  return answer;
end $$;
create function public.owner_archive(p_action text,p_body jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select private.owner_archive(p_action,p_body)
$$;
revoke all on function private.owner_archive(text,jsonb),public.owner_archive(text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.owner_archive(text,jsonb),public.owner_archive(text,jsonb) to authenticated;
