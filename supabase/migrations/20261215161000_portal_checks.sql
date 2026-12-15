-- A check can span several bounded uploads. A partial list can never certify
-- the board. Keep only the most recent comparison for each PC and channel.
create table private.portal_checks (
  device_id public.ulid not null,
  channel text not null check (channel in ('foodpanda','pathao')),
  business_id public.ulid not null, outlet_id public.ulid not null,
  request_id public.ulid not null references private.service_requests(id),
  scan_id public.ulid not null, recipe_revision bigint not null,
  part_count integer not null check (part_count between 1 and 250),
  next_part integer not null check (next_part between 1 and part_count),
  seen text[] not null check (cardinality(seen)<=250),
  conflict boolean not null, started_at public.utc_ms not null,
  primary key(device_id,channel),
  foreign key(business_id,outlet_id,device_id)
    references private.service_companions(business_id,outlet_id,id) on delete cascade
);
create index portal_check_request on private.portal_checks(request_id);
create index portal_check_scope on private.portal_checks(business_id,outlet_id);
create table private.portal_order_reviews (
  task_id public.ulid primary key, business_id public.ulid not null,
  outlet_id public.ulid not null, order_id public.ulid not null,
  unique(business_id,outlet_id,order_id),
  foreign key(business_id,outlet_id,order_id) references public.orders(business_id,outlet_id,id) on delete cascade,
  foreign key(business_id,outlet_id,task_id) references public.tasks(business_id,outlet_id,id) on delete cascade
);
alter table private.portal_checks enable row level security;
alter table private.portal_checks force row level security;
alter table private.portal_order_reviews enable row level security;
alter table private.portal_order_reviews force row level security;
revoke all on private.portal_checks,private.portal_order_reviews from public,anon,authenticated,service_role;

-- The same locked admission both checks for the original queue row and
-- creates an unpaid draft when it is missing. Only creations during the
-- scheduled comparison need a new review. Replaying a response is harmless.
create function private.check_portal_orders(proof text, request_id public.ulid, channel text,
 revision bigint, observations jsonb, fresh_ids jsonb, scan_id public.ulid,
 part integer, parts integer, task_ids jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
 result jsonb; pc private.service_companions; prior private.portal_checks;
 item jsonb; refs text[]:='{}'; mismatch boolean:=false;
 task public.ulid; stamp public.utc_ms; first_seen public.utc_ms; idx integer:=0;
begin
 if scan_id is null or part is null or parts is null or parts not between 1 and 250
    or part<0 or part>=parts or task_ids is null or jsonb_typeof(task_ids)<>'array'
    or jsonb_array_length(task_ids)<>jsonb_array_length(observations)
    or (parts>1 and jsonb_array_length(observations)=0)
    or (select count(distinct x) from jsonb_array_elements_text(task_ids) x where x~'^[0-7][0-9A-HJKMNP-TV-Z]{25}$')<>jsonb_array_length(task_ids) then
   raise invalid_parameter_value using message='Check this portal page.';
 end if;
 result:=private.admit_portal_orders(proof,request_id,channel,revision,observations,fresh_ids);
 if result is null then return null;end if;
 select * into strict pc from private.service_companions d where d.id=(result->>'deviceId')::public.ulid;
 stamp:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 first_seen:=stamp;
 select * into prior from private.portal_checks c where c.device_id=pc.id and c.channel=check_portal_orders.channel for update;
 if part>0 then
   if prior.scan_id is distinct from scan_id or prior.request_id<>request_id or prior.recipe_revision<>revision
      or prior.part_count<>parts or prior.next_part<>part or stamp-prior.started_at not between 0 and 90000 then
     raise invalid_parameter_value using message='Restart this portal comparison.';
   end if;
   refs:=prior.seen; mismatch:=prior.conflict; first_seen:=prior.started_at;
 end if;
 for item in select value from jsonb_array_elements(result->'results') loop
   if item->>'orderId'=any(refs) or cardinality(refs)>=250 then
     raise invalid_parameter_value using message='Check the complete portal list.';
   end if;
   refs:=array_append(refs,item->>'orderId');
   mismatch:=mismatch or item->>'state'='changed';
   if item->>'state'='created' then
     task:=(task_ids->>idx)::public.ulid;
     insert into public.tasks(id,business_id,outlet_id,kind,title,body,actions,assignee,status,due_at,created_at,updated_at)
     values(task,pc.business_id,pc.outlet_id,'check',to_json('Review recovered order '||(item->>'number')),
       to_json((case channel when 'foodpanda' then 'Foodpanda' else 'Pathao Food' end)||' #'||(item->>'orderId')||
         ' was missing from the queue. Compare the draft with the portal before continuing.'),
       json_build_array(json_build_object('kind','open-order','orderId',item->>'queueId')),
       'human','open',stamp,stamp,stamp);
     insert into private.portal_order_reviews(task_id,business_id,outlet_id,order_id)
     values(task,pc.business_id,pc.outlet_id,(item->>'queueId')::public.ulid);
   end if;
   idx:=idx+1;
 end loop;
 delete from private.portal_checks c where c.device_id=pc.id and c.channel=check_portal_orders.channel;
 insert into private.portal_checks(device_id,channel,business_id,outlet_id,request_id,scan_id,recipe_revision,
   part_count,next_part,seen,conflict,started_at)
 values(pc.id,channel,pc.business_id,pc.outlet_id,request_id,scan_id,revision,parts,part+1,refs,mismatch,first_seen);
 return result||jsonb_build_object('check',jsonb_build_object('id',scan_id,'part',part,'parts',parts));
end $$;
revoke all on function private.check_portal_orders(text,public.ulid,text,bigint,jsonb,jsonb,public.ulid,integer,integer,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function private.check_portal_orders(text,public.ulid,text,bigint,jsonb,jsonb,public.ulid,integer,integer,jsonb)
 to service_role;
create function public.check_portal_orders(p_proof text,p_request_id public.ulid,p_source text,p_revision bigint,
 p_orders jsonb,p_ids jsonb,p_scan_id public.ulid,p_part integer,p_parts integer,p_task_ids jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select private.check_portal_orders(p_proof,p_request_id,p_source,p_revision,p_orders,p_ids,p_scan_id,p_part,p_parts,p_task_ids)
$$;
revoke all on function public.check_portal_orders(text,public.ulid,text,bigint,jsonb,jsonb,public.ulid,integer,integer,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.check_portal_orders(text,public.ulid,text,bigint,jsonb,jsonb,public.ulid,integer,integer,jsonb)
 to service_role;

-- Keep the Inbox's existing command permissions. A recovered order is a
-- source task, closed by the order workflow and never by a payment.
alter function private.owner_task_projection(public.tasks) rename to owner_task_before_portals;
create function private.owner_task_projection(t public.tasks) returns json
language plpgsql stable security invoker set search_path='' as $$
declare original json; linked public.ulid;
begin
 original:=private.owner_task_before_portals(t);
 if t.kind<>'check' or original->>'source'<>'unknown' then return original; end if;
 select r.order_id into linked from private.portal_order_reviews r where r.task_id=t.id
   and r.business_id=t.business_id and r.outlet_id=t.outlet_id;
 if not found then return original;end if;
 return (original::jsonb||jsonb_build_object(
   'source','portal','target',jsonb_build_object('kind','order','orderId',linked),
   'fingerprint',encode(sha256(convert_to((original->>'fingerprint')||'|portal:'||linked,'UTF8')),'hex')
 ))::json;
end $$;
revoke all on function private.owner_task_projection(public.tasks) from public,anon,authenticated,service_role;

create function private.finish_portal_review() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update public.tasks t set status='resolved',
   updated_at=greatest(t.updated_at,floor(extract(epoch from clock_timestamp())*1000)::bigint)
 from private.portal_order_reviews r where r.business_id=new.business_id and r.outlet_id=new.outlet_id
   and r.order_id=new.id and t.id=r.task_id and t.business_id=r.business_id and t.outlet_id=r.outlet_id
   and t.status='open';
 return new;
end $$;
revoke all on function private.finish_portal_review() from public,anon,authenticated,service_role;
create trigger finish_portal_review after update of status on public.orders
 for each row when (old.source in ('foodpanda','pathao') and new.status is distinct from old.status)
 execute function private.finish_portal_review();

-- Use the existing operator access check. A manager gets only the active
-- outlet's summaries and the first draft to review, never a device proof.
create function private.portal_coverage(outlet public.ulid) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare snapshot jsonb; business public.ulid; checked jsonb; pending integer;
 first_draft public.ulid;
begin
 snapshot:=private.service_snapshot(outlet);
 business:=(snapshot->'access'->>'businessId')::public.ulid;
 select coalesce(jsonb_agg(jsonb_build_object(
   'deviceId',c.device_id,'source',c.channel,'at',c.started_at,
   'complete',c.next_part=c.part_count and not c.conflict
 ) order by c.device_id,c.channel),'[]'::jsonb) into checked
 from private.portal_checks c join private.service_companions d on d.id=c.device_id
 where c.business_id=business and c.outlet_id=outlet and d.revoked_at is null
   and c.request_id=(snapshot->'request'->>'id')::public.ulid;
 select count(*)::integer,(array_agg(r.order_id order by t.created_at,r.task_id))[1] into pending,first_draft
 from private.portal_order_reviews r join public.tasks t on t.id=r.task_id and t.status='open'
 where r.business_id=business and r.outlet_id=outlet;
 return jsonb_build_object('v',1,'snapshot',snapshot,'checks',checked,'pending',pending,'first',first_draft);
end $$;
revoke all on function private.portal_coverage(public.ulid) from public,anon,authenticated,service_role;
grant execute on function private.portal_coverage(public.ulid) to authenticated;
create function public.portal_coverage(p_outlet_id public.ulid)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select private.portal_coverage(p_outlet_id)
$$;
revoke all on function public.portal_coverage(public.ulid) from public,anon,authenticated,service_role;
grant execute on function public.portal_coverage(public.ulid) to authenticated;
