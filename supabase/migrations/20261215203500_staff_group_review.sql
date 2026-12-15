-- A paired staff-group phone can submit observations, never manager decisions.
-- Keep the existing approver, outlet, device and account locks for this source.
create or replace function private.phone_authority(proof text,device public.ulid,channel text)
returns public.ulid language plpgsql volatile security invoker set search_path='' as $$
declare d private.service_companions; member public.ulid; member_role text; stamp bigint;
begin
 if proof is null or proof!~'^[0-9a-f]{64}$' or device is null or channel is null or
    channel not in ('whatsapp','bkash','nagad','calls','staff-group') then return null;end if;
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

create table private.staff_group_settings (
 business_id public.ulid not null, outlet_id public.ulid not null, revision public.ulid not null,
 app text not null check(app in ('whatsapp','whatsapp-business')), title text not null,
 group_key text not null, updated_at public.utc_ms not null,
 primary key(business_id,outlet_id),
 foreign key(business_id,outlet_id) references public.outlets(business_id,id) on delete cascade
);
create table private.staff_group_reports (
 id public.ulid primary key, business_id public.ulid not null, outlet_id public.ulid not null,
 device_id public.ulid not null, group_revision public.ulid not null, member_id public.ulid not null,
 member_revision bigint not null, member_changed public.utc_ms not null,
 event_key text not null check(event_key~'^[a-f0-9]{64}$'),
 occurred_at public.utc_ms not null, received_at public.utc_ms not null,
 kind text not null check(kind in ('check-in','low-stock','late')),
 minutes integer check(minutes between 1 and 999), stock_id public.ulid, stock_revision bigint,
 previous_check public.ulid, state text not null default 'pending' check(state in ('pending','confirmed','dismissed')),
 decided_at public.utc_ms, decided_by public.ulid, decision_id public.ulid unique,
 unique(business_id,outlet_id,event_key),
 foreign key(business_id,outlet_id,device_id) references private.service_companions(business_id,outlet_id,id),
 foreign key(business_id,member_id) references public.members(business_id,id),
 check ((kind='low-stock')=(stock_id is not null) and (kind='low-stock')=(stock_revision is not null)),
 check (kind='late' or minutes is null)
);
create index staff_group_queue on private.staff_group_reports(business_id,outlet_id,state,received_at,id);
create index staff_group_source on private.staff_group_reports(business_id,outlet_id,device_id);
create index staff_group_sender on private.staff_group_reports(business_id,member_id);
alter table private.staff_group_settings enable row level security;
alter table private.staff_group_settings force row level security;
alter table private.staff_group_reports enable row level security;
alter table private.staff_group_reports force row level security;
revoke all on private.staff_group_settings,private.staff_group_reports from public,anon,authenticated,service_role;

-- A sender is never identified by a WhatsApp display name. Exclude duplicate
-- numbers even if only one of their owners enabled group check-ins.
create function private.staff_group_sender(b public.ulid,o public.ulid,number_text text)
returns public.ulid language sql stable security invoker set search_path='' as $$
 select case when count(*)=1 and bool_and(coalesce((p.profile->'methods') ? 'group',false))
   then min(m.id)::public.ulid end
 from public.members m left join private.staff_profiles p
  on p.business_id=b and p.outlet_id=o and p.member_id=m.id
 where m.business_id=b and m.active and m.role<>'agent' and m.phone=number_text
   and (m.role='owner' or exists(select 1 from public.member_outlets x
    where x.business_id=b and x.outlet_id=o and x.member_id=m.id))
$$;
revoke all on function private.staff_group_sender(public.ulid,public.ulid,text) from public,anon,authenticated,service_role;

create function private.staff_stock_label(label text) returns text language sql immutable strict security invoker set search_path='' as $$
 select lower(btrim(regexp_replace(pg_catalog.normalize(translate(label,'০১২৩৪৫৬৭৮৯','0123456789'),'NFKC'),'[[:space:]]+',' ','g')))
$$;
revoke all on function private.staff_stock_label(text) from public,anon,authenticated,service_role;

-- Only a normalized candidate reaches SQL. Do not save unrelated chat, phone
-- numbers or raw notification text. An acknowledgement never reveals a match.
create function private.receive_staff_group(proof text,device public.ulid,group_key text,observation jsonb,report_id public.ulid)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare d private.service_companions; cfg private.staff_group_settings; m public.members; profile private.staff_profiles;
 stamp bigint; sent bigint; sender_id public.ulid; prior json; item public.stock_items; ids text[];
 candidate jsonb:=observation->'suggestion'; category text:=candidate->>'kind'; label text:=candidate->>'name';
begin
 if current_setting('role',true) is distinct from 'service_role' or auth.uid() is not null or
    private.phone_authority(proof,device,'staff-group') is null then return false;end if;
 select * into strict d from private.service_companions where id=device;
 select * into cfg from private.staff_group_settings s where s.business_id=d.business_id and s.outlet_id=d.outlet_id for share;
 if not found or cfg.title='' or cfg.group_key is distinct from group_key then return false;end if;
 if observation is null then return true;end if;
 if jsonb_typeof(observation)<>'object' or not observation ?& array['key','sender','at','suggestion']
    or observation-array['key','sender','at','suggestion']<>'{}'::jsonb
    or not coalesce((observation->>'key')~'^[a-f0-9]{64}$' and (observation->>'sender')~'^\+[1-9][0-9]{6,14}$'
     and (observation->>'at')~'^[1-9][0-9]{0,14}$' and jsonb_typeof(observation->'at')='number',false)
 then raise invalid_parameter_value using message='Check the group report.';end if;
 if candidate='null'::jsonb then return true;end if;
 if report_id is null or category is null or not (
   (category='check-in' and candidate='{"kind":"check-in"}'::jsonb)
   or (category='late' and candidate ? 'minutes' and candidate-array['kind','minutes']='{}'::jsonb and
      (candidate->'minutes'='null'::jsonb or (jsonb_typeof(candidate->'minutes')='number' and (candidate->>'minutes')~'^[1-9][0-9]{0,2}$')))
   or (category='low-stock' and label is not null and jsonb_typeof(candidate->'name')='string'
      and length(label) between 1 and 160 and candidate-array['kind','name']='{}'::jsonb))
 then raise invalid_parameter_value using message='Check the staff suggestion.';end if;
 stamp:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 sent:=(observation->>'at')::bigint;
 if sent<greatest(d.enrolled_at,cfg.updated_at) or sent>stamp+60000 then return true;end if;
 sender_id:=private.staff_group_sender(d.business_id,d.outlet_id,observation->>'sender');
 if sender_id is null then return true;end if;
 select * into m from public.members where id=sender_id and business_id=d.business_id for share;
 select * into profile from private.staff_profiles where business_id=d.business_id and outlet_id=d.outlet_id and member_id=sender_id for share;
 if not found or m.id is null or sent<greatest(profile.updated_at,m.updated_at) or
    private.staff_group_sender(d.business_id,d.outlet_id,observation->>'sender') is distinct from sender_id then return true;end if;
 if category='low-stock' then
   select array_agg(x.id) into ids from (select s.id from public.stock_items s
    where s.business_id=d.business_id and s.outlet_id=d.outlet_id and s.archived_at is null and
     (private.staff_stock_label(s.name::json#>>'{}')=label or private.staff_stock_label(s.name_local::json#>>'{}')=label
      or exists(select 1 from json_array_elements_text(s.aliases::json) a where private.staff_stock_label(a)=label))
    limit 2 for share) x;
   if cardinality(ids) is distinct from 1 then return true;end if;
   select * into strict item from public.stock_items where id=ids[1];
 elsif category='check-in' then
   prior:=private.staff_latest(d.business_id,d.outlet_id,sender_id);
   if prior->>'type'='in' or sent<=coalesce((prior->>'at')::bigint,0) then return true;end if;
 end if;
 insert into private.staff_group_reports(id,business_id,outlet_id,device_id,group_revision,member_id,member_revision,
   member_changed,event_key,occurred_at,received_at,kind,minutes,stock_id,stock_revision,previous_check)
 values(report_id,d.business_id,d.outlet_id,device,cfg.revision,sender_id,profile.revision,m.updated_at,
   observation->>'key',sent,stamp,category,(candidate->>'minutes')::int,item.id,item.revision,prior->>'id')
 on conflict(business_id,outlet_id,event_key) do nothing;
 return true;
end $$;
create function public.receive_staff_group(p_proof text,p_device public.ulid,p_group_key text,p_observation jsonb,p_report_id public.ulid)
returns boolean language sql volatile security invoker set search_path='' as $$
 select private.receive_staff_group(p_proof,p_device,p_group_key,p_observation,p_report_id)
$$;
revoke all on function private.receive_staff_group(text,public.ulid,text,jsonb,public.ulid),
 public.receive_staff_group(text,public.ulid,text,jsonb,public.ulid) from public,anon,authenticated,service_role;
grant execute on function private.receive_staff_group(text,public.ulid,text,jsonb,public.ulid),
 public.receive_staff_group(text,public.ulid,text,jsonb,public.ulid) to service_role;

-- The selected group and the manager's review queue are per outlet. A review
-- never executes an instruction from a chat. It can only confirm or dismiss a
-- specific immutable suggestion. Manager action IDs also identify audit events.
create function private.manage_staff_group(outlet public.ulid,expected jsonb,choice jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare scope jsonb; b public.ulid; actor public.ulid; cfg private.staff_group_settings;
 r private.staff_group_reports; m public.members; p private.staff_profiles; d private.service_companions;
 s public.stock_items; stamp bigint; prior json; event_id public.ulid; action_name text; label text; group_hash text;
 before_image json; after_image json; event_name text; rows jsonb; state_name text; matches bigint;
begin
 scope:=private.owner_task_access(outlet);
 if scope is distinct from expected then raise insufficient_privilege using message='Check your outlet and account.';end if;
 b:=scope->>'businessId';actor:=scope->>'memberId';
 if choice is not null then
   if jsonb_typeof(choice)<>'object' or jsonb_typeof(choice->'eventId') is distinct from 'string'
     or jsonb_typeof(choice->'action') is distinct from 'string' then raise invalid_parameter_value;end if;
   action_name:=choice->>'action';event_id:=choice->>'eventId';
   perform pg_advisory_xact_lock(hashtextextended('staff-group:'||b||':'||outlet,0));
 end if;
 select * into cfg from private.staff_group_settings where business_id=b and outlet_id=outlet for share;
 stamp:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
 if action_name='configure' then
   label:=choice->>'title';
   if choice-array['action','eventId','previous','app','title']<>'{}'::jsonb or not choice ? 'previous'
    or jsonb_typeof(choice->'title') is distinct from 'string' or length(label)>80 or label<>btrim(label)
    or label~'[[:cntrl:]]' or coalesce(choice->>'app','') not in ('whatsapp','whatsapp-business')
    or (choice->'previous'<>'null'::jsonb and jsonb_typeof(choice->'previous')<>'string') then
    raise invalid_parameter_value using message='Check the selected staff group.';end if;
   group_hash:=case when label='' then '' else encode(sha256(convert_to(choice->>'app','UTF8')||decode('00','hex')||convert_to(label,'UTF8')),'hex') end;
   if cfg.revision=event_id and cfg.group_key=group_hash and cfg.app=choice->>'app' and
     exists(select 1 from public.events where id=event_id and actor_id=actor and command='staff.group.configure') then
     null;
   elsif cfg.revision is distinct from (choice->>'previous') then
     raise serialization_failure using message='Refresh the selected group.';
   else
     insert into private.staff_group_settings values(b,outlet,event_id,choice->>'app',label,group_hash,stamp)
      on conflict(business_id,outlet_id) do update set revision=excluded.revision,app=excluded.app,title=excluded.title,
       group_key=excluded.group_key,updated_at=excluded.updated_at;
     event_name:='staff.group.configure';
     before_image:=json_build_object('revision',cfg.revision,'enabled',coalesce(cfg.title<>'',false));
     after_image:=json_build_object('revision',event_id,'enabled',label<>'');
     select * into strict cfg from private.staff_group_settings where business_id=b and outlet_id=outlet;
   end if;
 elsif action_name in ('confirm','dismiss') then
   if choice-array['action','eventId','reportId']<>'{}'::jsonb or jsonb_typeof(choice->'reportId') is distinct from 'string'
     or event_id=choice->>'reportId' then raise invalid_parameter_value;end if;
   select * into r from private.staff_group_reports where business_id=b and outlet_id=outlet and id=choice->>'reportId' for update;
   if not found then raise insufficient_privilege using message='Review this report in the correct outlet.';end if;
   state_name:=case action_name when 'confirm' then 'confirmed' else 'dismissed' end;
   if r.state<>'pending' then
     if r.decision_id is distinct from event_id or r.decided_by<>actor or r.state<>state_name then
      raise serialization_failure using message='Another decision was already recorded.';end if;
   else
     event_name:='staff.group.'||action_name;
     before_image:=json_build_object('reportId',r.id,'state','pending');
     after_image:=json_build_object('reportId',r.id,'kind',r.kind,'state',state_name,'memberId',r.member_id,'at',r.occurred_at,'minutes',r.minutes,'stockId',r.stock_id);
     if action_name='confirm' then
       select * into d from private.service_companions where id=r.device_id and business_id=b and outlet_id=outlet;
       if not found or cfg.revision is distinct from r.group_revision or cfg.title='' or
         private.phone_authority(encode(d.token_hash,'hex'),d.id,'staff-group') is null then
         raise insufficient_privilege using message='The group or phone has changed. Check by hand.';end if;
       perform pg_advisory_xact_lock(hashtextextended('staff-member:'||b||':'||r.member_id,0));
       select * into m from public.members where business_id=b and id=r.member_id for update;
       select * into p from private.staff_profiles where business_id=b and outlet_id=outlet and member_id=r.member_id for share;
       if p.revision is distinct from r.member_revision or m.updated_at is distinct from r.member_changed
        or private.staff_group_sender(b,outlet,m.phone) is distinct from r.member_id then
         raise insufficient_privilege using message='The member has changed. Check their report by hand.';end if;
       if r.kind='check-in' then
         prior:=private.staff_latest(b,outlet,r.member_id);
         if (prior->>'id') is distinct from r.previous_check or prior->>'type'='in' or r.occurred_at<=coalesce((prior->>'at')::bigint,0) then
           raise serialization_failure using message='Attendance changed. Review the latest check-in.';end if;
         insert into public.check_ins(id,business_id,outlet_id,member_id,at,type,method,recorded_by,created_at,updated_at)
          values(r.id,b,outlet,r.member_id,r.occurred_at,'in','group',actor,stamp,stamp);
         event_name:='staff.check-in';before_image:=coalesce(prior,'null'::json);
         after_image:=json_build_object('id',r.id,'outletId',outlet,'memberId',r.member_id,'at',r.occurred_at,'type','in','method','group','recordedBy',actor);
       elsif r.kind='low-stock' then
         select * into s from public.stock_items where business_id=b and outlet_id=outlet and id=r.stock_id
          and archived_at is null and revision=r.stock_revision for share;
         if not found then raise serialization_failure using message='Stock changed. Check the item by hand.';end if;
         label:='Check remaining '||(s.name::json#>>'{}')||'. A staff member reported low stock.';
         insert into public.tasks(id,business_id,outlet_id,kind,title,body,actions,assignee,status,due_at,created_at,updated_at)
          values(r.id,b,outlet,'check',to_json('Check stock'::text),to_json(label),'[]','owner','open',stamp,stamp,stamp);
         insert into private.owner_task_definitions values(r.id,b,outlet,'check',null,to_json(label),false,actor);
       end if;
     end if;
     update private.staff_group_reports set state=state_name,decision_id=event_id,decided_at=stamp,decided_by=actor where id=r.id;
   end if;
 elsif choice is not null then raise invalid_parameter_value using message='Check the group action.';end if;
 if event_name is not null then
   insert into public.events(id,business_id,outlet_id,actor_type,actor_id,command,before_data,after_data,at)
   values(event_id,b,outlet,'member',actor,event_name,before_image,after_image,stamp);
 end if;
 -- Show the oldest pending reports first. Each decision makes room for the
 -- next. Keep the most recent decisions visible after a dropped connection.
 select count(*) into matches from private.staff_group_reports where business_id=b and outlet_id=outlet and state='pending';
 select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'kind',q.kind,'at',q.occurred_at,'memberId',q.member_id,
   'member',mbr.name::json,'minutes',q.minutes,'stockId',q.stock_id,'item',i.name::json,
   'sameGroup',q.group_revision is not distinct from cfg.revision,
   'state',q.state,'decidedAt',q.decided_at,'decisionId',q.decision_id)
   order by q.state='pending' desc,case when q.state='pending' then q.received_at else -q.decided_at end,q.id),'[]'::jsonb)
 into rows from (
   (select * from private.staff_group_reports where business_id=b and outlet_id=outlet and state='pending' order by received_at,id limit 40)
   union all
   (select * from private.staff_group_reports where business_id=b and outlet_id=outlet and state<>'pending' order by decided_at desc,id limit 20)
 ) q join public.members mbr on mbr.business_id=b and mbr.id=q.member_id
 left join public.stock_items i on i.business_id=b and i.outlet_id=outlet and i.id=q.stock_id;
 return jsonb_build_object('scope',scope,'at',stamp,'revision',cfg.revision,'title',coalesce(cfg.title,''),
   'app',coalesce(cfg.app,'whatsapp'),'pending',matches,'reports',rows,'eventId',event_id);
end $$;
create function public.manage_staff_group(p_outlet_id public.ulid,p_expected jsonb,p_choice jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select private.manage_staff_group(p_outlet_id,p_expected,p_choice)
$$;
revoke all on function private.manage_staff_group(public.ulid,jsonb,jsonb),public.manage_staff_group(public.ulid,jsonb,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function private.manage_staff_group(public.ulid,jsonb,jsonb),public.manage_staff_group(public.ulid,jsonb,jsonb) to authenticated;
