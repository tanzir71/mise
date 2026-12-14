-- A closed native approval is distinct from an accepted financial action.
-- No old original/delivery row is rewritten and no new money is inferred.
create table private.native_payment_withdrawals (
 id public.ulid primary key,command_id public.ulid not null unique,
 business_id public.ulid not null references public.businesses(id),outlet_id public.ulid not null references public.outlets(id),
 actor_id public.ulid not null references public.members(id),auth_user_id uuid not null,
 request_hash text not null check(request_hash~'^[0-9a-f]{64}$'),intent_json text not null,
 copy_id public.ulid not null references private.payment_original_copies(id),ref jsonb not null,
 record_json text not null check(json_typeof(record_json::json)='object')
);
create index native_payment_withdrawal_scope on private.native_payment_withdrawals(business_id,outlet_id,id);
create index native_payment_withdrawal_outlet on private.native_payment_withdrawals(outlet_id,business_id);
create index native_payment_withdrawal_actor on private.native_payment_withdrawals(actor_id,outlet_id);
create index native_payment_withdrawal_copy on private.native_payment_withdrawals(copy_id);
create table private.native_payment_conflict_tickets (
 id public.ulid primary key,command_id public.ulid not null,business_id public.ulid not null,outlet_id public.ulid not null,
 actor_id public.ulid not null,auth_user_id uuid not null,session_id uuid not null,
 request_hash text not null check(request_hash~'^[0-9a-f]{64}$'),intent_json text not null,
 copy_id public.ulid not null references private.payment_original_copies(id),ref jsonb not null,
 snapshot_hash bytea not null check(octet_length(snapshot_hash)=32),token_hash bytea not null unique check(octet_length(token_hash)=32),
 created_at public.utc_ms not null,expires_at public.utc_ms not null
);
create index native_payment_conflict_actor_expiry on private.native_payment_conflict_tickets(auth_user_id,expires_at);
create index native_payment_conflict_expiry on private.native_payment_conflict_tickets(expires_at);
create index native_payment_conflict_command on private.native_payment_conflict_tickets(command_id);
create index native_payment_conflict_copy on private.native_payment_conflict_tickets(copy_id);
alter table private.native_payment_withdrawals enable row level security;
alter table private.native_payment_withdrawals force row level security;
alter table private.native_payment_conflict_tickets enable row level security;
alter table private.native_payment_conflict_tickets force row level security;
revoke all on private.native_payment_withdrawals,private.native_payment_conflict_tickets from public,anon,authenticated,service_role;

-- Both existing entry paths acquire this same command lock. The action trigger
-- also rolls back any genuine financial children from an already prepared write.
-- Existing financial functions, protected OIDs, grants and session guards remain.
create function private.guard_native_payment_withdrawal() returns trigger
language plpgsql security invoker set search_path='' as $$
declare command public.ulid;
begin
 if tg_table_schema<>'private' or tg_op<>'INSERT' then raise insufficient_privilege;end if;
 if tg_table_name='native_payment_actions' then command:=new.id;
 elsif tg_table_name='native_payment_write_tickets' then command:=new.command_id;
 else raise insufficient_privilege;end if;
 perform pg_advisory_xact_lock(hashtextextended(command::text,0));
 if exists(select 1 from private.native_payment_withdrawals w where w.command_id=command) then
  raise sqlstate 'PT409' using message='This original payment approval was withdrawn.';
 elsif exists(select 1 from private.native_payment_withdrawals w where w.id=command) then
  raise unique_violation using message='Keep distinct withdrawal and payment identities.';
 end if;return new;
end $$;
create trigger native_payment_action_withdrawal before insert on private.native_payment_actions for each row execute function private.guard_native_payment_withdrawal();
create trigger native_payment_ticket_withdrawal before insert on private.native_payment_write_tickets for each row execute function private.guard_native_payment_withdrawal();
revoke all on function private.guard_native_payment_withdrawal() from public,anon,authenticated,service_role;

-- The only definer boundaries expose scoped operations, never direct table
-- access. Source copying/staging has already checked actual Auth and ownership.
create function private.prepare_native_payment_conflict(review_id public.ulid,outlet public.ulid,intent_json text,source jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor jsonb;business public.ulid;member public.ulid;session uuid;subject uuid:=(select auth.uid());
 command public.ulid;request_hash text;payment_hash text;c jsonb;ref jsonb;copy_id public.ulid;
 staged private.payment_original_stages;accepted private.native_payment_actions;closed private.native_payment_withdrawals;
 retained private.payment_original_copies;old private.native_payment_conflict_tickets;link private.payment_original_links;
 context json;at_ms public.utc_ms;secret text;snapshot bytea;
begin
 actor:=private.payment_original_actor(outlet);business:=(actor->>'businessId')::public.ulid;member:=(actor->>'actorId')::public.ulid;session:=(actor->>'session')::uuid;
 if review_id is null or intent_json is null or octet_length(intent_json)>256000 or intent_json<>private.native_payment_canonical(intent_json::json)
 or source is null or jsonb_typeof(source)<>'object' or (select array_agg(k order by k) from jsonb_object_keys(source) k) is distinct from array['copyId','paymentHash','ref','requestHash'] then raise invalid_parameter_value;end if;
 c:=private.native_payment_tokens(intent_json::json)->'command';command:=(private.native_payment_text(c->'id'))::public.ulid;
 request_hash:=encode(sha256(convert_to(intent_json,'UTF8')),'hex');payment_hash:=private.native_payment_text(private.native_payment_tokens(intent_json::json)->'paymentHash');
 ref:=source->'ref';copy_id:=(source->>'copyId')::public.ulid;
 if jsonb_typeof(private.native_payment_tokens(intent_json::json)) is distinct from 'object'
 or (select array_agg(k order by k) from jsonb_object_keys(private.native_payment_tokens(intent_json::json)) k) is distinct from array['command','paymentHash']
 or jsonb_typeof(c) is distinct from 'object' or command is null or copy_id is null
 or review_id=command or review_id::text=private.native_payment_text(c->'paymentId') or review_id::text=private.native_payment_text(c->'inboxId')
 or private.native_payment_text(c->'format') is distinct from 'mise-native-payment-command' or private.native_payment_text(c->'version') is distinct from '1'
 or coalesce(private.native_payment_text(c->'type'),'') not in ('payment.capture','payment.edit','payment.match','payment.unmatch','payment.void','payment.reopen','payment.record','payment.record-undo')
 or private.native_payment_text(c->'paymentId') is distinct from private.native_payment_id((private.native_payment_text(c->'inboxId'))::public.ulid,'payment')::text
 or private.native_payment_text(c->'inboxId') is null or command::text=private.native_payment_text(c->'inboxId') or command::text=private.native_payment_text(c->'paymentId')
 or coalesce(private.native_payment_text(c->'revision'),'')!~'^[0-9]+$' or (private.native_payment_text(c->'revision'))::numeric not between 0 and 9007199254740990
 or coalesce(private.native_payment_text(c->'occurredAt'),'')!~'^[0-9]+$' or (private.native_payment_text(c->'occurredAt'))::numeric not between 0 and 253402300799999
 or coalesce(private.native_payment_text(c->'beforeHash'),'')!~'^[0-9a-f]{64}$'
 or jsonb_typeof(c->'source') is distinct from 'object' or (select array_agg(k order by k) from jsonb_object_keys(c->'source') k) is distinct from array['hash','revision']
 or coalesce(private.native_payment_text(c->'source'->'hash'),'')!~'^[0-9a-f]{64}$' or coalesce(private.native_payment_text(c->'source'->'revision'),'')!~'^[0-9]+$' or (private.native_payment_text(c->'source'->'revision'))::numeric not between 1 and 9007199254740991
 or private.native_payment_text(c->'businessId') is distinct from business::text or private.native_payment_text(c->'outletId') is distinct from outlet::text or private.native_payment_text(c->'actorId') is distinct from member::text
 or source->>'requestHash' is distinct from request_hash or source->>'paymentHash' is distinct from payment_hash or coalesce(payment_hash,'')!~'^[0-9a-f]{64}$'
 or jsonb_typeof(ref) is distinct from 'object' or (select array_agg(k order by k) from jsonb_object_keys(ref) k) is distinct from array['eventId','paymentId','revision','root']
 or ref->>'eventId' is distinct from command::text or ref->>'paymentId' is distinct from private.native_payment_text(c->'paymentId') or coalesce(ref->>'root','')!~'^[0-9a-f]{64}$'
 or jsonb_typeof(ref->'revision') is distinct from 'number'
 or (ref->>'revision')::numeric is distinct from (private.native_payment_text(c->'revision'))::numeric+1 then raise invalid_parameter_value;end if;
 perform pg_advisory_xact_lock(hashtextextended(command::text,0));
 select * into closed from private.native_payment_withdrawals w where w.command_id=command;
 if found then
  if closed.business_id<>business or closed.outlet_id<>outlet or closed.actor_id<>member or closed.auth_user_id<>subject then raise insufficient_privilege;end if;
  if closed.request_hash<>request_hash or closed.intent_json<>intent_json or closed.copy_id<>copy_id or closed.ref<>ref then raise unique_violation;end if;
  perform private.assert_native_payment_session(subject,session);return jsonb_build_object('state','withdrawn','receipt',closed.record_json::json);
 end if;
 select * into accepted from private.native_payment_actions a where a.id=command;
 if found then
  if accepted.business_id<>business or accepted.outlet_id<>outlet or accepted.actor_id<>member or accepted.auth_user_id<>subject then raise insufficient_privilege;end if;
  select * into link from private.payment_original_links l where l.id=command;
  if accepted.request_hash<>request_hash or accepted.intent_json<>intent_json or link.id is null or link.copy_id<>copy_id or link.record_json::jsonb->'ref'<>ref then raise unique_violation;end if;
  perform private.assert_native_payment_session(subject,session);return jsonb_build_object('state','applied','receipt',accepted.receipt);
 end if;
 select * into staged from private.payment_original_stages s where s.id=command for share;
 if staged.id is null or staged.business_id<>business or staged.outlet_id<>outlet or staged.actor_id<>member or staged.auth_user_id<>subject then raise insufficient_privilege;end if;
 if staged.request_hash<>request_hash or staged.payment_hash<>payment_hash or staged.copy_id<>copy_id or staged.ref<>ref then raise unique_violation;end if;
 select * into retained from private.payment_original_copies x where x.id=copy_id for share;
 if retained.id is null or retained.business_id<>business or retained.outlet_id<>outlet or retained.actor_id<>member then raise insufficient_privilege;end if;
 perform 1 from public.businesses b where b.id=business for share;
 perform 1 from public.outlets o where o.id=outlet and o.business_id=business for update;
 context:=private.native_payment_write_context(business,outlet,member);
 if octet_length(context::text)>52428800 then raise sqlstate 'PT413';end if;
 snapshot:=sha256(convert_to(context::text,'UTF8'));at_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 select * into old from private.native_payment_conflict_tickets t where t.id=review_id for update;
 if found and (old.command_id<>command or old.auth_user_id<>subject or old.actor_id<>member or old.business_id<>business or old.outlet_id<>outlet or old.request_hash<>request_hash or old.intent_json<>intent_json or old.copy_id<>copy_id or old.ref<>ref) then raise unique_violation;end if;
 if exists(select 1 from private.native_payment_withdrawals w where w.id=review_id) or exists(select 1 from private.native_payment_actions a where a.id=review_id) or exists(select 1 from public.events e where e.id=review_id) or exists(select 1 from private.native_payment_events e where e.id=review_id) then raise unique_violation;end if;
 delete from private.native_payment_conflict_tickets t where t.expires_at<at_ms;
 perform pg_advisory_xact_lock(hashtextextended('mise-native-payment-conflict-tickets:'||subject::text,0));
 if not exists(select 1 from private.native_payment_conflict_tickets t where t.id=review_id) and (select count(*) from private.native_payment_conflict_tickets t where t.auth_user_id=subject)>=100 then raise sqlstate 'PT429';end if;
 secret:=rtrim(translate(encode(sha256(uuid_send(gen_random_uuid())||uuid_send(gen_random_uuid())||uuid_send(gen_random_uuid())),'base64'),'+/','-_'),'=');
 insert into private.native_payment_conflict_tickets values(review_id,command,business,outlet,member,subject,session,request_hash,intent_json,copy_id,ref,snapshot,sha256(convert_to(secret,'UTF8')),at_ms,at_ms+60000)
 on conflict(id) do update set session_id=excluded.session_id,snapshot_hash=excluded.snapshot_hash,token_hash=excluded.token_hash,created_at=excluded.created_at,expires_at=excluded.expires_at;
 perform private.assert_native_payment_session(subject,session);
 return jsonb_build_object('state','review','id',review_id,'commandId',command,'requestHash',request_hash,'snapshotHash',encode(snapshot,'hex'),'token',secret,'at',at_ms,'expiresAt',at_ms+60000,'businessId',business,'outletId',outlet,'actorId',member,'contextJson',context::text);
end $$;

create function private.withdraw_native_payment_conflict(review_id public.ulid,outlet public.ulid,command_id public.ulid,request_hash text,snapshot_hash text,secret text,confirmed boolean,intent_json text,source jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor jsonb;business public.ulid;member public.ulid;session uuid;subject uuid:=(select auth.uid());
 t private.native_payment_conflict_tickets;accepted private.native_payment_actions;closed private.native_payment_withdrawals;retained private.payment_original_copies;
 at_ms public.utc_ms;receipt jsonb;
begin
 actor:=private.payment_original_actor(outlet);business:=(actor->>'businessId')::public.ulid;member:=(actor->>'actorId')::public.ulid;session:=(actor->>'session')::uuid;
 if review_id is null or command_id is null or review_id=command_id or confirmed is distinct from true or request_hash is null or request_hash!~'^[0-9a-f]{64}$' or snapshot_hash is null or snapshot_hash!~'^[0-9a-f]{64}$' or secret is null or secret!~'^[A-Za-z0-9_-]{43}$' then raise invalid_parameter_value;end if;
 if intent_json is null or octet_length(intent_json)>256000 or encode(sha256(convert_to(intent_json,'UTF8')),'hex')<>request_hash or source is null or jsonb_typeof(source) is distinct from 'object' or (select array_agg(k order by k) from jsonb_object_keys(source) k) is distinct from array['copyId','paymentHash','ref','requestHash'] then raise invalid_parameter_value;end if;
 perform pg_advisory_xact_lock(hashtextextended(command_id::text,0));
 select * into closed from private.native_payment_withdrawals w where w.command_id=withdraw_native_payment_conflict.command_id;
 if found then
  if closed.business_id<>business or closed.outlet_id<>outlet or closed.actor_id<>member or closed.auth_user_id<>subject then raise insufficient_privilege;end if;
  if closed.id<>review_id or closed.request_hash<>request_hash or closed.record_json::jsonb->>'reviewHash'<>snapshot_hash or closed.intent_json<>intent_json or source is distinct from jsonb_build_object('copyId',closed.copy_id,'ref',closed.ref,'requestHash',closed.request_hash,'paymentHash',closed.record_json::jsonb->>'paymentHash') then raise unique_violation;end if;
  perform private.assert_native_payment_session(subject,session);return jsonb_build_object('state','withdrawn','receipt',closed.record_json::json);
 end if;
 select * into t from private.native_payment_conflict_tickets x where x.id=review_id for update;
 if t.id is null or t.command_id<>command_id or t.business_id<>business or t.outlet_id<>outlet or t.actor_id<>member or t.auth_user_id<>subject or t.session_id<>session then raise insufficient_privilege;end if;
 if t.request_hash<>request_hash or t.snapshot_hash<>decode(snapshot_hash,'hex') or t.token_hash<>sha256(convert_to(secret,'UTF8')) then raise sqlstate 'PT409';end if;
 if t.intent_json<>intent_json or source is distinct from jsonb_build_object('copyId',t.copy_id,'ref',t.ref,'requestHash',t.request_hash,'paymentHash',private.native_payment_text(private.native_payment_tokens(t.intent_json::json)->'paymentHash')) then raise unique_violation;end if;
 select * into accepted from private.native_payment_actions a where a.id=command_id;
 if found then
  if accepted.business_id<>business or accepted.outlet_id<>outlet or accepted.actor_id<>member or accepted.auth_user_id<>subject then raise insufficient_privilege;end if;
  if accepted.request_hash<>request_hash or accepted.intent_json<>t.intent_json then raise unique_violation;end if;
  perform private.assert_native_payment_session(subject,session);return jsonb_build_object('state','applied','receipt',accepted.receipt);
 end if;
 perform 1 from public.businesses b where b.id=business for share;perform 1 from public.outlets o where o.id=outlet and o.business_id=business for update;
 if exists(select 1 from private.native_payment_actions a where a.id=review_id) or exists(select 1 from private.native_payment_events e where e.id=review_id) or exists(select 1 from public.events e where e.id=review_id) then raise unique_violation;end if;
 at_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 if t.expires_at<at_ms or sha256(convert_to(private.native_payment_write_context(business,outlet,member)::text,'UTF8'))<>t.snapshot_hash then raise sqlstate 'PT409' using message='Review the current original payment again.';end if;
 select * into retained from private.payment_original_copies x where x.id=t.copy_id for share;
 if retained.id is null or retained.business_id<>business or retained.outlet_id<>outlet or retained.actor_id<>member then raise insufficient_privilege;end if;
 receipt:=jsonb_build_object('format','mise-native-payment-withdrawal','version',1,'id',review_id,'commandId',command_id,'businessId',business,'outletId',outlet,'actorId',member,'requestHash',request_hash,'paymentHash',private.native_payment_text(private.native_payment_tokens(t.intent_json::json)->'paymentHash'),'ref',t.ref,'retention',private.payment_original_retention(retained),'reviewHash',snapshot_hash,'at',at_ms);
 insert into private.native_payment_withdrawals values(review_id,command_id,business,outlet,member,subject,request_hash,t.intent_json,t.copy_id,t.ref,private.native_payment_canonical(receipt::json));
 delete from private.native_payment_write_tickets x where x.command_id=withdraw_native_payment_conflict.command_id;
 delete from private.native_payment_conflict_tickets x where x.command_id=withdraw_native_payment_conflict.command_id;
 perform private.assert_native_payment_session(subject,session);return jsonb_build_object('state','withdrawn','receipt',receipt);
end $$;
revoke all on function private.prepare_native_payment_conflict(public.ulid,public.ulid,text,jsonb),private.withdraw_native_payment_conflict(public.ulid,public.ulid,public.ulid,text,text,text,boolean,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.prepare_native_payment_conflict(public.ulid,public.ulid,text,jsonb),private.withdraw_native_payment_conflict(public.ulid,public.ulid,public.ulid,text,text,text,boolean,text,jsonb) to authenticated;
create function public.prepare_native_payment_conflict(p_id public.ulid,p_outlet_id public.ulid,p_invocation_json text,p_source jsonb) returns jsonb language sql security invoker set search_path='' as $$select private.prepare_native_payment_conflict(p_id,p_outlet_id,p_invocation_json,p_source)$$;
create function public.withdraw_native_payment_conflict(p_id public.ulid,p_outlet_id public.ulid,p_command_id public.ulid,p_request_hash text,p_snapshot_hash text,p_token text,p_confirmed boolean,p_invocation_json text,p_source jsonb) returns jsonb language sql security invoker set search_path='' as $$select private.withdraw_native_payment_conflict(p_id,p_outlet_id,p_command_id,p_request_hash,p_snapshot_hash,p_token,p_confirmed,p_invocation_json,p_source)$$;
revoke all on function public.prepare_native_payment_conflict(public.ulid,public.ulid,text,jsonb),public.withdraw_native_payment_conflict(public.ulid,public.ulid,public.ulid,text,text,text,boolean,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.prepare_native_payment_conflict(public.ulid,public.ulid,text,jsonb),public.withdraw_native_payment_conflict(public.ulid,public.ulid,public.ulid,text,text,text,boolean,text,jsonb) to authenticated;
