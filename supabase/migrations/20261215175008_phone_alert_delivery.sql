-- A phone can submit observations only. The shop's own device approval
-- supplies the outlet and its accountable operator. No money changes hands.
create unique index phone_capture_once on public.captures(business_id,outlet_id,payload_ref)
 where kind='notification';
create unique index phone_wallet_once on public.captures(
 business_id,outlet_id,(parsed->'alert'->>'app'),(upper(parsed->'proposal'->>'reference'))
) where kind='notification' and parsed->>'route'='payment';
create index phone_approved_claim on private.service_pairing_changes((choice->>'requestId'))
 where choice->>'action'='approve';

-- This helper is private to the two service entry points. Hold the device,
-- approving member, verified account and assignment through admission.
create function private.phone_authority(proof text,device public.ulid,channel text)
returns public.ulid language plpgsql volatile security invoker set search_path='' as $$
declare d private.service_companions; member public.ulid; member_role text; stamp bigint;
begin
 if proof is null or proof!~'^[0-9a-f]{64}$' or device is null or channel is null or
    channel not in ('whatsapp','bkash','nagad','calls') then return null;end if;
 select c.* into d from private.service_companions c where c.id=device and c.token_hash=decode(proof,'hex')
   and c.kind='order-phone' and c.revoked_at is null and channel=any(c.sources) for share;
 if not found then return null;end if;
 select m.id,m.role into member,member_role
 from private.service_pairing_changes a join public.members m on m.id=a.member_id and m.business_id=a.business_id
 join auth.users u on u.id=m.auth_user_id
 where a.choice->>'action'='approve' and a.choice->>'requestId'=d.id
   and a.business_id=d.business_id and a.outlet_id=d.outlet_id
   and m.active and m.role in ('owner','manager') and coalesce(u.phone,'')<>''
   and u.phone_confirmed_at is not null and not u.is_anonymous and u.deleted_at is null
   and (u.banned_until is null or u.banned_until<=clock_timestamp()) for share of m,u;
 if not found then return null;end if;
 if member_role='manager' then
   perform 1 from public.member_outlets mo where mo.business_id=d.business_id
     and mo.outlet_id=d.outlet_id and mo.member_id=member for share;
   if not found then return null;end if;
 end if;
 stamp:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 if d.expires_at<=stamp or d.enrolled_at>stamp then return null;end if;
 return member;
end $$;
revoke all on function private.phone_authority(text,public.ulid,text) from public,anon,authenticated,service_role;

create function private.phone_alert_scope(proof text,device public.ulid,channel text)
returns jsonb language plpgsql volatile security definer set search_path='' set lock_timeout='2s' as $$
begin
 if current_setting('role',true) is distinct from 'service_role' or auth.uid() is not null or
   private.phone_authority(proof,device,channel) is null then return null;end if;
 return (select jsonb_build_object('market',b.market_code,'currency',o.currency,'timeZone',o.timezone)
   from private.service_companions d join public.businesses b on b.id=d.business_id
   join public.outlets o on o.business_id=d.business_id and o.id=d.outlet_id where d.id=device);
end $$;
create function public.phone_alert_scope(p_proof text,p_device public.ulid,p_source text)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select private.phone_alert_scope(p_proof,p_device,p_source)
$$;
revoke all on function private.phone_alert_scope(text,public.ulid,text),public.phone_alert_scope(text,public.ulid,text)
 from public,anon,authenticated,service_role;
grant execute on function private.phone_alert_scope(text,public.ulid,text),public.phone_alert_scope(text,public.ulid,text)
 to service_role;

create function private.admit_phone_alert(proof text,device public.ulid,event_key text,alert jsonb,
 context_json jsonb,proposal jsonb,ids jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
 d private.service_companions; shop public.businesses; outlet public.outlets; operator_id public.ulid;
 app text:=alert->>'app'; channel text; heading text:=alert->>'title'; body text:=alert->>'text';
 route text:=proposal->>'kind'; stamp public.utc_ms; occurred public.utc_ms; nul bytea:=decode('00','hex');
 capture_id public.ulid; task_id public.ulid; payment_id public.ulid; audit_id public.ulid;
 original public.captures; previous public.captures; label text; task_body text; method_name text;
 response jsonb; links jsonb;
begin
 if current_setting('role',true) is distinct from 'service_role' or auth.uid() is not null or
   proof is null or proof!~'^[a-f0-9]{64}$' then return null;end if;
 channel:=case app when 'whatsapp-business' then 'whatsapp' when 'dialer' then 'calls' else app end;
 select c.* into d from private.service_companions c where c.id=device and c.kind='order-phone'
   and c.revoked_at is null and c.token_hash=decode(proof,'hex') and channel=any(c.sources);
 if not found then return null;end if;
 if alert is null or jsonb_typeof(alert)<>'object' or not alert ?& array['app','title','text','at']
    or alert-array['app','at','title','text']<>'{}'::jsonb or app not in ('whatsapp','whatsapp-business','dialer','bkash','nagad')
    or jsonb_typeof(alert->'at')<>'number' or (alert->>'at')!~'^[1-9][0-9]{0,14}$'
    or jsonb_typeof(alert->'title')<>'string' or jsonb_typeof(alert->'text')<>'string'
    or length(heading) not between 1 and 200 or length(body)>4096 or heading~'[[:cntrl:]]'
    or replace(body,chr(10),'')~'[[:cntrl:]]' or (app='dialer')<>(body='')
    or event_key is distinct from encode(sha256(convert_to(app,'UTF8')||nul||convert_to(alert->>'at','UTF8')||nul||
         convert_to(heading,'UTF8')||nul||convert_to(body,'UTF8')),'hex')
    or proposal is null or jsonb_typeof(proposal)<>'object' or route is null
    or not ((channel='whatsapp' and route in ('order','chat')) or (channel='calls' and route='call')
          or (channel in ('bkash','nagad') and route in ('payment','review')))
    or ids is null or jsonb_typeof(ids)<>'array' or jsonb_array_length(ids)<>4
    or (select count(distinct n) from jsonb_array_elements_text(ids) n where n~'^[0-7][0-9A-HJKMNP-TV-Z]{25}$')<>4
 then raise invalid_parameter_value using message='Check the phone observation.';end if;
 occurred:=(alert->>'at')::bigint;
 perform pg_advisory_xact_lock(hashtextextended('service:'||d.outlet_id::text,0));
 select b.* into shop from public.businesses b where b.id=d.business_id for share;
 select o.* into outlet from public.outlets o where o.business_id=d.business_id and o.id=d.outlet_id for update;
 if shop.id is null or outlet.id is null or context_json is distinct from
   jsonb_build_object('market',shop.market_code,'currency',outlet.currency,'timeZone',outlet.timezone) then return null;end if;
 operator_id:=private.phone_authority(proof,device,channel);
 stamp:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 if operator_id is null or d.expires_at<=stamp or occurred<d.enrolled_at-300000 or occurred>stamp+60000
    or not exists(select 1 from private.service_companions c where c.id=device and c.business_id=shop.id
      and c.outlet_id=outlet.id and c.enrolled_at=d.enrolled_at) then return null;end if;
 select c.* into original from public.captures c where c.business_id=shop.id and c.outlet_id=outlet.id
   and c.kind='notification' and c.payload_ref=event_key;
 if found then
   if original.status<>'applied' or (original.parsed->'alert')::jsonb is distinct from alert then
     raise invalid_parameter_value using message='Review the existing phone alert.';end if;
   return jsonb_build_object('v',1,'deviceId',device,'key',event_key,'captureId',original.id,'state','existing');
 end if;
 capture_id:=ids->>0;task_id:=ids->>1;payment_id:=ids->>2;audit_id:=ids->>3;
 if route='payment' then
   method_name:=case app when 'bkash' then 'bKash' else 'Nagad' end;
   if heading<>method_name or shop.market_code<>'BD' or outlet.currency<>'BDT'
     or not proposal ?& array['kind','amount','receivedAt','reference','fromPhone']
     or proposal-array['kind','amount','receivedAt','reference','fromPhone']<>'{}'::jsonb
     or jsonb_typeof(proposal->'amount')<>'number' or (proposal->>'amount')!~'^[1-9][0-9]{0,15}$'
     or jsonb_typeof(proposal->'receivedAt')<>'number' or (proposal->>'receivedAt')!~'^[0-9]{1,15}$'
     or (proposal->>'receivedAt')::bigint>stamp+300000 or jsonb_typeof(proposal->'reference') not in ('string','null')
     or (proposal->>'reference')!~'^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$'
     or jsonb_typeof(proposal->'fromPhone') not in ('string','null') or (proposal->>'fromPhone')!~'^\+[1-9][0-9]{6,14}$'
   then raise invalid_parameter_value using message='Check the incoming receipt.';end if;
   -- A wallet can announce the same transfer several times. Preserve each
   -- observation but never allocate a second payment for that reference.
   if proposal->>'reference' is not null then
     select c.* into previous from public.captures c where c.business_id=shop.id and c.outlet_id=outlet.id
       and c.kind='notification' and c.parsed->>'route'='payment' and c.parsed->'alert'->>'app'=app
       and upper(c.parsed->'proposal'->>'reference')=upper(proposal->>'reference');
     if found then
       if previous.parsed->'proposal'->>'amount'=proposal->>'amount' and
          previous.parsed->'proposal'->>'fromPhone' is not distinct from proposal->>'fromPhone' then
         route:='repeat';task_id:=previous.result_ref->>'taskId';payment_id:=previous.result_ref->>'paymentId';
       else route:='review';end if;
     end if;
   end if;
 elsif route='order' then
   if not proposal ?& array['kind','format','lines'] or proposal-array['kind','format','lines']<>'{}'::jsonb
      or (proposal->>'format') not in ('mise-v1','free-text') or jsonb_typeof(proposal->'lines')<>'number'
      or (proposal->>'lines')!~'^[0-9]{1,3}$' then raise invalid_parameter_value using message='Check the draft.';end if;
 elsif proposal-array['kind']<>'{}'::jsonb then raise invalid_parameter_value using message='Check the review.';end if;
 if route='payment' then
   insert into public.payments(id,business_id,outlet_id,method,amount,currency,reference,from_phone,received_at,source,created_at,updated_at)
   values(payment_id,shop.id,outlet.id,'wallet',(proposal->>'amount')::bigint,'BDT',to_json(coalesce(proposal->>'reference','')),
     proposal->>'fromPhone',(proposal->>'receivedAt')::bigint,'notification',stamp,stamp);
   insert into public.tasks(id,business_id,outlet_id,kind,title,body,actions,assignee,status,due_at,created_at,updated_at)
   values(task_id,shop.id,outlet.id,'failure',to_json('Review '||method_name||' payment'),to_json(body),'[]','owner','open',stamp,stamp,stamp);
   insert into private.payment_sources values(payment_id,shop.id,outlet.id,task_id,operator_id,to_json(d.name),to_json(method_name),to_json(body));
   insert into private.payment_source_states values(payment_id,shop.id,outlet.id,0,capture_id,null,null,null,null,null,null);
 elsif route<>'repeat' then
   label:=case route when 'call' then 'Call back' when 'order' then 'Review WhatsApp order'
     when 'chat' then 'WhatsApp message' else 'Check wallet alert by hand' end;
   task_body:=heading||case when body='' then '' else chr(10)||body end;
   insert into public.tasks(id,business_id,outlet_id,kind,title,body,actions,assignee,status,due_at,created_at,updated_at)
   values(task_id,shop.id,outlet.id,case when route in ('order','chat') then 'chat' else 'check' end,
     to_json(label),to_json(task_body),json_build_array(json_build_object('kind','phone-alert','name',d.name,'captureId',capture_id)),
     'owner','open',stamp,stamp,stamp);
   insert into private.owner_task_definitions values(task_id,shop.id,outlet.id,'check',null,
     to_json(case when route in ('order','chat') then body else heading end),false,operator_id);
 end if;
 links:=jsonb_strip_nulls(jsonb_build_object('taskId',task_id,'paymentId',case when route in ('payment','repeat') then payment_id end));
 insert into public.captures(id,business_id,outlet_id,kind,payload_ref,parsed,status,result_ref,created_at,updated_at)
 values(capture_id,shop.id,outlet.id,'notification',event_key,
   json_build_object('v',1,'alert',alert,'proposal',proposal,'route',route,'deviceId',device),'applied',links::json,stamp,stamp);
 insert into public.events(id,business_id,outlet_id,actor_type,actor_id,command,before_data,after_data,at)
 values(audit_id,shop.id,outlet.id,'system','phone:'||device,'phone.capture','null',
   (links||jsonb_build_object('captureId',capture_id,'route',route))::json,stamp);
 response:=jsonb_build_object('v',1,'deviceId',device,'key',event_key,'captureId',capture_id,'state','accepted');
 return response;
end $$;
create function public.admit_phone_alert(p_proof text,p_device public.ulid,p_key text,p_alert jsonb,p_context jsonb,p_proposal jsonb,p_ids jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select private.admit_phone_alert(p_proof,p_device,p_key,p_alert,p_context,p_proposal,p_ids)
$$;
revoke all on function private.admit_phone_alert(text,public.ulid,text,jsonb,jsonb,jsonb,jsonb),
 public.admit_phone_alert(text,public.ulid,text,jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.admit_phone_alert(text,public.ulid,text,jsonb,jsonb,jsonb,jsonb),
 public.admit_phone_alert(text,public.ulid,text,jsonb,jsonb,jsonb,jsonb) to service_role;

-- Preserve human resolve/reopen/undo. Display the phone as the source instead
-- of attributing a notification to the person who approved the phone.
alter function private.owner_task_projection(public.tasks) rename to owner_task_before_phone;
create function private.owner_task_projection(t public.tasks) returns json
language plpgsql stable security invoker set search_path='' as $$
declare original json; item json;
begin
 original:=private.owner_task_before_phone(t);
 item:=t.actions->0;
 if original->>'source'='manual' and item->>'kind'='phone-alert' then
   return (original::jsonb||jsonb_build_object('source','phone','authorJson',(item->'name')::text,
     'fingerprint',encode(sha256(convert_to((original->>'fingerprint')||'|phone:'||(item->>'captureId'),'UTF8')),'hex')))::json;
 end if;
 return original;
end $$;
revoke all on function private.owner_task_projection(public.tasks) from public,anon,authenticated,service_role;
