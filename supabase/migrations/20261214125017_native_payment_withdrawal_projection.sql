-- Withdrawal is its own nonfinancial stream record, keyed by original command.
-- Its immutable review ID remains inside record_json; no money is replayed.
create or replace function private.sync_columns(kind text) returns jsonb language sql immutable security invoker set search_path='' as $$
 select case when kind='member_refs' then '["id","business_id","created_at","updated_at","name","role"]'::jsonb
 when kind in ('native_payments','native_payment_events','native_payment_originals') then '["id","business_id","outlet_id","record_json"]'::jsonb
 when kind='native_payment_actions' then '["id","business_id","outlet_id","actor_id","request_hash","intent_json","receipt"]'::jsonb
 when kind='native_payment_withdrawals' then '["id","business_id","outlet_id","actor_id","request_hash","intent_json","record_json"]'::jsonb
 else private.sync_columns_v1(kind) end
$$;
create function private.sync_capture_payment_withdrawal() returns trigger language plpgsql security invoker set search_path='' as $$
declare r private.native_payment_withdrawals;
begin
 if tg_table_schema<>'private' or tg_table_name<>'native_payment_withdrawals' then raise insufficient_privilege;end if;
 if tg_op='TRUNCATE' then
  for r in select * from private.native_payment_withdrawals loop perform private.sync_emit(r.business_id,r.outlet_id,'native_payment_withdrawals',r.command_id,'delete',null);end loop;return null;
 end if;
 if tg_op<>'INSERT' then
  r:=old;if tg_op='DELETE' or row(old.command_id,old.business_id,old.outlet_id) is distinct from row(new.command_id,new.business_id,new.outlet_id) then perform private.sync_emit(r.business_id,r.outlet_id,'native_payment_withdrawals',r.command_id,'delete',null);end if;
 end if;
 if tg_op<>'DELETE' then
  r:=new;perform private.sync_emit(r.business_id,r.outlet_id,'native_payment_withdrawals',r.command_id,'upsert',json_build_object('id',r.command_id,'business_id',r.business_id,'outlet_id',r.outlet_id,'actor_id',r.actor_id,'request_hash',r.request_hash,'intent_json',r.intent_json,'record_json',r.record_json));
  perform private.sync_enqueue_member_reference(r.business_id,r.outlet_id,r.actor_id);
 end if;return null;
end $$;
create trigger mise_sync_payment_withdrawal after insert or update or delete on private.native_payment_withdrawals for each row execute function private.sync_capture_payment_withdrawal();
create trigger mise_sync_payment_withdrawal_truncate before truncate on private.native_payment_withdrawals for each statement execute function private.sync_capture_payment_withdrawal();
revoke all on function private.sync_capture_payment_withdrawal() from public,anon,authenticated,service_role;

create or replace function private.sync_member_reference_outlets(business public.ulid,member public.ulid) returns setof public.ulid
language sql stable security invoker set search_path='' as $$
 select outlet_id from public.events where business_id=business and actor_member_id=member
 union select outlet_id from public.orders where business_id=business and created_by=member
 union select outlet_id from public.orders where business_id=business and handled_by=member
 union select outlet_id from public.sales where business_id=business and created_by=member
 union select outlet_id from public.credit_entries where business_id=business and created_by=member
 union select outlet_id from public.order_notes where business_id=business and created_by=member
 union select outlet_id from public.order_communications where business_id=business and created_by=member
 union select outlet_id from public.order_refunds where business_id=business and created_by=member
 union select outlet_id from public.stock_moves where business_id=business and created_by=member
 union select outlet_id from public.supplier_messages where business_id=business and created_by=member
 union select outlet_id from public.day_closings where business_id=business and created_by=member
 union select outlet_id from public.purchases where business_id=business and created_by=member
 union select outlet_id from private.native_payment_observations where business_id=business and sync_actor_id=member
 union select outlet_id from private.native_payment_events where business_id=business and sync_actor_id=member
 union select outlet_id from private.native_payment_actions where business_id=business and actor_id=member
 union select outlet_id from private.native_payment_withdrawals where business_id=business and actor_id=member
$$;
create or replace function private.sync_require_native_session(outlet public.ulid) returns void language plpgsql volatile security invoker set search_path='' as $$
begin
 if exists(select 1 from private.sync_changes c where c.outlet_id=outlet and c.business_id=(select o.business_id from public.outlets o where o.id=outlet) and c.table_name in ('native_payments','native_payment_events','native_payment_actions','native_payment_originals','native_payment_withdrawals')) then perform private.current_native_payment_session();end if;
end $$;

-- Current scoped reader and originating actor are distinct. Content remains in
-- the outlet-owned archive even if the origin's Auth account is removed.
create function private.payment_withdrawal_original(op text,outlet public.ulid,original_id public.ulid,body jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor jsonb;business public.ulid;member public.ulid;session uuid;subject uuid:=(select auth.uid());
 w private.native_payment_withdrawals;c private.payment_original_copies;operation text;result jsonb;budget_minute bigint;used integer;
begin
 actor:=private.payment_original_actor(outlet);business:=(actor->>'businessId')::public.ulid;member:=(actor->>'actorId')::public.ulid;session:=(actor->>'session')::uuid;
 if original_id is null or body is null or jsonb_typeof(body)<>'object' or octet_length(body::text)>256000 then raise invalid_parameter_value;end if;
 operation:=case when op='admit' then body->>'operation' else op end;
 if operation is null or operation not in ('payment-withdrawal-inspect','payment-withdrawal-read','payment-withdrawal-read-part') then raise invalid_parameter_value;end if;
 if op='admit' and (select array_agg(k) from jsonb_object_keys(body) k) is distinct from array['operation'] then raise invalid_parameter_value;end if;
 budget_minute:=floor(extract(epoch from clock_timestamp())/60);
 insert into private.native_original_budgets values(subject,budget_minute,1) on conflict(owner_uid,minute) do update set used=private.native_original_budgets.used+1 returning native_original_budgets.used into used;
 if used>4096 then raise sqlstate 'PT429';end if;
 delete from private.native_original_budgets b where b.owner_uid=subject and b.minute<budget_minute-2;
 select * into w from private.native_payment_withdrawals x where x.command_id=original_id for share;
 if w.id is null or w.business_id<>business or w.outlet_id<>outlet then raise insufficient_privilege;end if;
 select * into c from private.payment_original_copies x where x.id=w.copy_id for share;
 if c.id is null or c.business_id<>business or c.outlet_id<>outlet or c.actor_id<>w.actor_id then raise insufficient_privilege;end if;
 if op='admit' then result:='true';
 elsif operation='payment-withdrawal-inspect' then
  if body<>'{}'::jsonb then raise invalid_parameter_value;end if;result:=w.record_json::jsonb;
 else result:=private.payment_original_read(c,replace(operation,'payment-withdrawal-','payment-'),body);
 end if;
 if private.payment_original_actor(outlet) is distinct from actor then raise insufficient_privilege;end if;
 perform private.assert_native_payment_session(subject,session);
 if op='admit' then return result;end if;
 return jsonb_build_object('reader',jsonb_build_object('businessId',business,'outletId',outlet,'actorId',member),'value',result);
end $$;
revoke all on function private.payment_withdrawal_original(text,public.ulid,public.ulid,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.payment_withdrawal_original(text,public.ulid,public.ulid,jsonb) to authenticated;
create function public.payment_withdrawal_original(p_op text,p_outlet_id public.ulid,p_copy_id public.ulid,p_body jsonb) returns jsonb language sql security invoker set search_path='' as $$select private.payment_withdrawal_original(p_op,p_outlet_id,p_copy_id,p_body)$$;
revoke all on function public.payment_withdrawal_original(text,public.ulid,public.ulid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.payment_withdrawal_original(text,public.ulid,public.ulid,jsonb) to authenticated;

-- Backfill metadata without replaying financial effects; invalidate old windows.
do $$declare r private.native_payment_withdrawals;begin
 for r in select * from private.native_payment_withdrawals order by command_id loop
  perform private.sync_emit(r.business_id,r.outlet_id,'native_payment_withdrawals',r.command_id,'upsert',json_build_object('id',r.command_id,'business_id',r.business_id,'outlet_id',r.outlet_id,'actor_id',r.actor_id,'request_hash',r.request_hash,'intent_json',r.intent_json,'record_json',r.record_json));
  perform private.sync_enqueue_member_reference(r.business_id,r.outlet_id,r.actor_id);
 end loop;
end $$;
update private.sync_epoch set id=gen_random_uuid();
