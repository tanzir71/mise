-- One vendor reference belongs to one outlet, even across PCs and retries.
-- Only the private admission transaction can allocate an order or its audit.
create unique index portal_order_once on public.captures(business_id,outlet_id,payload_ref)
 where kind='portal';

create function private.apply_portal_row(pc private.service_companions, actor public.ulid,
  shop public.businesses, outlet public.outlets, entry jsonb, ids jsonb, revision bigint, stamp public.utc_ms)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 source_name text:=entry->>'source'; ref text:=entry->>'orderId'; original public.captures;
 queue_id public.ulid; capture_id public.ulid; audit_id public.ulid; line_id public.ulid;
 order_number text; next_sequence public.ordinal; first_step text; customer text; source_label text;
 item jsonb; item_name text; item_qty bigint; item_amount public.minor_units; unit_price public.minor_units;
 subtotal public.minor_units:=0; quoted public.minor_units:=0; reported public.minor_units;
 unpriced boolean:=false; precise boolean; item_index int:=0; lines jsonb:='[]'; snapshot jsonb;
 payment jsonb:='{"method":"cash","status":"pending"}'; receipt jsonb;
begin
 if entry is null or jsonb_typeof(entry)<>'object'
    or not entry ?& array['source','orderId','customer','status','currency','items','total','difference']
    or entry-array['source','orderId','customer','status','currency','items','total','difference']<>'{}'::jsonb
    or jsonb_typeof(entry->'orderId')<>'string' or ref!~'^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$'
    or source_name not in ('foodpanda','pathao') or source_name is null or not source_name=any(pc.sources)
    or entry->>'currency' is distinct from 'BDT'
    or jsonb_typeof(entry->'customer')<>'string' or length(btrim(entry->>'customer')) not between 1 and 120
    or jsonb_typeof(entry->'status')<>'string' or length(btrim(entry->>'status')) not between 1 and 64
    or ((entry->>'status')||(entry->>'customer')) ~ '[[:cntrl:]]'
    or jsonb_typeof(entry->'total')<>'number' or (entry->>'total')!~'^[0-9]{1,16}$'
    or jsonb_typeof(entry->'difference')<>'number' or (entry->>'difference')!~'^-?[0-9]{1,16}$'
    or jsonb_typeof(entry->'items')<>'array' or jsonb_array_length(entry->'items') not between 1 and 100
    or ids is null or jsonb_typeof(ids)<>'array'
    or jsonb_array_length(ids)<>3+jsonb_array_length(entry->'items')
    or (select count(distinct x) from jsonb_array_elements_text(ids) x where x~'^[0-7][0-9A-HJKMNP-TV-Z]{25}$')<>jsonb_array_length(ids) then
   raise invalid_parameter_value using message='Check the complete portal order.';
 end if;
 capture_id:=ids->>0; queue_id:=ids->>1; audit_id:=ids->>2;
 reported:=(entry->>'total')::bigint;
 precise:=(entry->>'difference')::bigint=0;
 for item in select value from jsonb_array_elements(entry->'items') loop
   item_index:=item_index+1; line_id:=ids->>(item_index+2);
   if jsonb_typeof(item)<>'object' or not item ?& array['name','quantity','lineTotal']
     or item-array['name','quantity','lineTotal']<>'{}'::jsonb
     or jsonb_typeof(item->'name')<>'string' or length(btrim(item->>'name')) not between 0 and 160
     or (item->>'name')~'[[:cntrl:]]' or jsonb_typeof(item->'quantity')<>'number'
     or (item->>'quantity')!~'^[1-9][0-9]{0,3}$' or jsonb_typeof(item->'lineTotal')<>'number'
     or (item->>'lineTotal')!~'^[0-9]{1,16}$' then
     raise invalid_parameter_value using message='Check the portal items.';
   end if;
   item_name:=item->>'name';item_qty:=(item->>'quantity')::bigint;item_amount:=(item->>'lineTotal')::bigint;
   quoted:=quoted+item_amount;
   -- No invented delivery fee, discount or rounded unit price. Leave the
   -- affected lines open for human pricing before the order can advance.
   unit_price:=case when precise and item_amount%item_qty=0 then item_amount/item_qty end;
   if unit_price is null then unpriced:=true;else subtotal:=subtotal+item_amount;end if;
   lines:=lines||jsonb_build_array(jsonb_build_object(
     'id',line_id,'name',case when length(regexp_replace(item_name,U&'[^\0001-\FFFF]','xx','g'))<=120 then item_name else 'Portal item '||item_index::text end,
     'unit','pc','qty',item_qty,'unitPrice',unit_price,'lineTotal',case when unit_price is not null then item_amount end,
     'note',concat_ws(' · ',case when length(regexp_replace(item_name,U&'[^\0001-\FFFF]','xx','g'))>120 then item_name end,
       case when unit_price is null then 'Portal line total BDT '||(item_amount/100)::text||'.'||lpad((item_amount%100)::text,2,'0') end),
     'unavailable',false));
 end loop;
 if reported-quoted<>(entry->>'difference')::bigint then
   raise invalid_parameter_value using message='Check the order amount.';
 end if;
 select c.* into original from public.captures c
   where c.business_id=pc.business_id and c.outlet_id=pc.outlet_id and c.kind='portal'
     and c.payload_ref=source_name||':'||ref;
 if found then
   if original.status<>'applied' or original.result_ref is null or not exists(
     select 1 from public.orders q where q.id=original.result_ref->>'queueId' and q.business_id=pc.business_id
       and q.outlet_id=pc.outlet_id and q.source=source_name and q.number=original.result_ref->>'number') then
     raise invalid_parameter_value using message='Review the original portal capture.';
   end if;
   -- A changed item, amount or customer must never overwrite a reviewed
   -- order. Vendor status alone is independent of the shop's order state.
   return original.result_ref::jsonb||jsonb_build_object('state',
    case when (original.parsed::jsonb->'order')-'status'=entry-'status' then 'existing' else 'changed' end);
 end if;
 select coalesce(max(q.sequence),0)+1 into next_sequence from public.orders q
   where q.business_id=pc.business_id and q.outlet_id=pc.outlet_id;
 order_number:='A-'||lpad(next_sequence::text,greatest(4,length(next_sequence::text)),'0');
 first_step:=case shop.business_type when 'corner_shop' then 'requested' when 'food_stall' then 'ordered' else 'new' end;
 customer:=case when length(regexp_replace(entry->>'customer',U&'[^\0001-\FFFF]','xx','g'))<=80 then entry->>'customer' else ref end;
 source_label:=(case source_name when 'foodpanda' then 'Foodpanda' else 'Pathao Food' end)
   ||' #'||ref||' · '||(entry->>'customer')||' · '||(entry->>'status')||' · BDT '||(reported/100)::text||'.'||lpad((reported%100)::text,2,'0')
   ||case when unpriced then ' · Check prices against the portal' else '' end;
 receipt:=jsonb_build_object('captureId',capture_id,'queueId',queue_id,'orderId',ref,'number',order_number);
 insert into public.captures(id,business_id,outlet_id,kind,payload_ref,parsed,status,result_ref,created_at,updated_at)
 values(capture_id,pc.business_id,pc.outlet_id,'portal',source_name||':'||ref,
   jsonb_build_object('v',1,'deviceId',pc.id,'revision',revision,'order',entry)::json,'new',null,stamp,stamp);
 insert into public.orders(id,business_id,outlet_id,business_type,sequence,number,revision,source,source_text,
   customer_name,type,status,status_changed_at,status_event_id,lines,subtotal,delivery_fee,discount,total,
   currency,timezone,payment,handled_by,created_by,event_id,created_at,updated_at)
 values(queue_id,pc.business_id,pc.outlet_id,shop.business_type,next_sequence,order_number,1,source_name,to_json(source_label),
   to_json(customer),'pickup',first_step,stamp,audit_id,lines::json,subtotal,0,0,case when not unpriced then subtotal end,
   'BDT',outlet.timezone,payment::json,actor,actor,audit_id,stamp,stamp);
 snapshot:=jsonb_build_object('id',queue_id,'outletId',pc.outlet_id,'businessType',shop.business_type,
   'sequence',next_sequence,'number',order_number,'revision',1,'source',source_name,'sourceText',source_label,
   'customer',jsonb_build_object('name',customer),'type','pickup','status',first_step,'statusChangedAt',stamp,
   'statusEventId',audit_id,'lines',lines,'subtotal',subtotal,'deliveryFee',0,'discount',0,
   'total',case when not unpriced then subtotal end,'currency','BDT','timezone',outlet.timezone,
   'address','','table','','payment',payment,'handledBy',actor,'createdBy',actor,'eventId',audit_id,
   'createdAt',stamp,'updatedAt',stamp);
 insert into public.events(id,business_id,outlet_id,actor_type,actor_id,command,before_data,after_data,at,order_id,order_revision)
 values(audit_id,pc.business_id,pc.outlet_id,'system','portal:'||pc.id,'order.create','null',snapshot::json,stamp,queue_id,1);
 update public.captures set status='applied',result_ref=receipt::json where id=capture_id;
 return receipt||jsonb_build_object('state','created');
end $$;
revoke all on function private.apply_portal_row(private.service_companions,public.ulid,public.businesses,public.outlets,jsonb,jsonb,bigint,public.utc_ms)
 from public,anon,authenticated,service_role;

-- The function receives only a device proof, the current manager request,
-- a bounded batch of observations and fresh server IDs. No client-selected
-- tenant, actor, kitchen state, payment, catalogue ID or order number.
create function private.admit_portal_orders(proof text, request_id public.ulid, channel text,
 revision bigint, observations jsonb, fresh_ids jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
 pc private.service_companions; shop public.businesses; outlet public.outlets;
 latest private.service_requests; member_role text; stamp public.utc_ms;
 result jsonb:='[]'; idx int; entry jsonb;
begin
 if proof is null or proof!~'^[a-f0-9]{64}$' or request_id is null or channel is null or channel not in ('foodpanda','pathao')
   then return null;end if;
 select d.* into pc from private.service_companions d where d.token_hash=decode(proof,'hex')
   and d.kind='extension' and d.revoked_at is null and channel=any(d.sources);
 if not found then return null;end if;
 if revision is null or revision not between 1 and 9007199254740991 or observations is null or fresh_ids is null
    -- A verified empty board still needs a fresh device and start check.
    or jsonb_typeof(observations)<>'array' or jsonb_array_length(observations) not between 0 and 16
    or jsonb_typeof(fresh_ids)<>'array' or jsonb_array_length(fresh_ids)<>jsonb_array_length(observations)
    or octet_length(observations::text)>196608 or octet_length(fresh_ids::text)>65536
    or (select count(distinct e->>'orderId') from jsonb_array_elements(observations) e)<>jsonb_array_length(observations) then
   raise invalid_parameter_value using message='Check the portal batch.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('service:'||pc.outlet_id::text,0));
 select b.* into shop from public.businesses b where b.id=pc.business_id for share;
 select o.* into outlet from public.outlets o where o.business_id=pc.business_id and o.id=pc.outlet_id for update;
 if shop.id is null or outlet.id is null or outlet.currency<>'BDT' then return null;end if;
 select d.* into pc from private.service_companions d where d.token_hash=decode(proof,'hex')
   and d.kind='extension' and d.revoked_at is null and channel=any(d.sources)
   and d.business_id=shop.id and d.outlet_id=outlet.id for update;
 if not found then return null;end if;
 select r.* into latest from private.service_requests r where r.business_id=shop.id and r.outlet_id=outlet.id order by r.ordinal desc limit 1;
 if latest.id is distinct from request_id or not pc.id=any(latest.targets) or latest.requested_at<pc.enrolled_at then return null;end if;
 select m.role into member_role from public.members m join auth.users u on u.id=m.auth_user_id
   where m.id=latest.member_id and m.business_id=shop.id and m.active and m.role in ('owner','manager')
     and u.phone_confirmed_at is not null and coalesce(u.phone,'')<>'' and not u.is_anonymous
     and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp()) for share of m,u;
 if not found then return null;end if;
 if member_role='manager' then
  perform 1 from public.member_outlets mo where mo.business_id=shop.id and mo.outlet_id=outlet.id and mo.member_id=latest.member_id for share;
  if not found then return null;end if;
 end if;
 stamp:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 if pc.expires_at<=stamp or latest.requested_at>stamp then return null;end if;
 for idx in 0..jsonb_array_length(observations)-1 loop
  entry:=observations->idx;
  if entry->>'source' is distinct from channel then raise invalid_parameter_value using message='Check the selected channel.';end if;
  result:=result||jsonb_build_array(private.apply_portal_row(pc,latest.member_id,shop,outlet,entry,fresh_ids->idx,revision,stamp));
 end loop;
 if pc.expires_at<=floor(extract(epoch from clock_timestamp())*1000)::bigint then
   raise insufficient_privilege using message='Pair this PC again.';
 end if;
 return jsonb_build_object('v',1,'deviceId',pc.id,'requestId',request_id,'source',channel,'revision',revision,'results',result);
end $$;
revoke all on function private.admit_portal_orders(text,public.ulid,text,bigint,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.admit_portal_orders(text,public.ulid,text,bigint,jsonb,jsonb) to service_role;
create function public.admit_portal_orders(p_proof text,p_request_id public.ulid,p_source text,p_revision bigint,p_orders jsonb,p_ids jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select private.admit_portal_orders(p_proof,p_request_id,p_source,p_revision,p_orders,p_ids)
$$;
revoke all on function public.admit_portal_orders(text,public.ulid,text,bigint,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.admit_portal_orders(text,public.ulid,text,bigint,jsonb,jsonb) to service_role;
