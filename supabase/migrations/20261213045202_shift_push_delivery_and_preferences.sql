create extension if not exists pg_cron;
create extension if not exists pg_net;
create schema if not exists shift_delivery;
revoke all on schema shift_delivery from public,anon,authenticated;
create table shift_delivery.dispatch_key (id boolean primary key default true check(id), secret text not null);
insert into shift_delivery.dispatch_key(secret) values(gen_random_uuid()::text||gen_random_uuid()::text);
create table shift_delivery.preferences(store_id bigint not null references public.stores,person text not null,evening boolean not null,primary key(store_id,person));
create table shift_delivery.sent_times(shift_id bigint not null references public.work_shifts on delete cascade,person uuid not null,kind text not null,due timestamptz not null,primary key(shift_id,person,kind,due));
create table shift_delivery.jobs (
 id bigint generated always as identity primary key,notice_id bigint not null references public.staff_notifications on delete cascade,
 endpoint text not null references public.staff_talk_devices(endpoint) on delete cascade, ready timestamptz not null default now(),
 expires timestamptz not null,lease uuid,attempts int not null default 0,unique(notice_id,endpoint)
);
create index shift_delivery_ready on shift_delivery.jobs(ready);
grant usage on schema shift_delivery to service_role;
grant select,insert,update,delete on all tables in schema shift_delivery to service_role;
grant usage,select on all sequences in schema shift_delivery to service_role;

create function public.shift_notice_people(p_store bigint) returns table(person text,name text,uid uuid,evening boolean,registered boolean)
language sql stable set search_path='' as $$
 with people as (
 select 'r:'||r.id as person,r.display_name as name,r.auth_user_id as uid
 from public.staff_roster r join public.staff_store_assignments a on a.staff_id=r.id and a.store_id=p_store and a.active where r.active
 union all
 select 'u:'||m.user_id,coalesce(s.display_name,'スタッフ'),m.user_id from public.store_memberships m left join public.staff_profiles s using(user_id)
 where m.store_id=p_store and m.active and not exists(select 1 from public.staff_roster r join public.staff_store_assignments a on a.staff_id=r.id and a.active and a.store_id=p_store where r.active and r.auth_user_id=m.user_id)
 )
 select p.person,p.name,p.uid,coalesce(f.evening,true),exists(select 1 from public.staff_talk_devices d join public.store_memberships m on m.user_id=d.owner_id and m.store_id=p_store and m.active where d.owner_id=p.uid)
 from people p left join shift_delivery.preferences f on f.store_id=p_store and f.person=p.person order by p.name,p.person
$$;
create function public.set_shift_notice_mode(p_store bigint,p_actor uuid,p_person text,p_evening boolean) returns void language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.store_memberships where store_id=p_store and user_id=p_actor and active and role in ('manager','owner','admin'))
 or not exists(select 1 from public.shift_notice_people(p_store) where person=p_person) then raise exception '変更する権限がありません'; end if;
 insert into shift_delivery.preferences values(p_store,p_person,p_evening) on conflict(store_id,person) do update set evening=excluded.evening;
end $$;

create function shift_delivery.enqueue() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.notification_type in ('shift_submission_reminder','shift_published','availability_submitted','collection_open','shift_evening','shift_hour','push_test') then
   insert into shift_delivery.jobs(notice_id,endpoint,expires)
   select new.id,d.endpoint,now()+case when new.notification_type in ('shift_evening','shift_hour') then interval '10 minutes' else interval '12 hours' end
   from public.staff_talk_devices d join public.store_memberships m on m.user_id=d.owner_id and m.active and m.store_id=new.store_id
   where d.owner_id=new.user_id on conflict do nothing;
 end if;
 return new;
end $$;
create trigger shift_notice_enqueued after insert on public.staff_notifications for each row execute function shift_delivery.enqueue();

create function shift_delivery.submission() returns trigger language plpgsql security definer set search_path='' as $$
declare who uuid; day_label text; entity bigint; person_name text; note_type text:='availability_submitted';
begin
 if tg_table_name='shift_submission_periods' then
   if new.status<>'open' then return new; end if;
   if tg_op='UPDATE' and old.status='open' then return new; end if;
   insert into public.staff_notifications(store_id,user_id,notification_type,title,body,related_type,related_id)
   select new.store_id,m.user_id,'collection_open','シフト希望を提出してください',new.period_start||'〜'||new.period_end,'submission_period',new.id
   from public.store_memberships m where m.store_id=new.store_id and m.active;
   return new;
 elsif tg_table_name='shift_availability' then
   if tg_op='UPDATE' and (old.preference,old.available_from,old.available_to,old.note) is not distinct from (new.preference,new.available_from,new.available_to,new.note) then return new; end if;
   who:=new.user_id;day_label:=new.work_date::text;entity:=new.id;
 elsif tg_table_name='roster_shift_requests' then
   if tg_op='UPDATE' and (old.preference,old.start_time,old.end_time,old.note) is not distinct from (new.preference,new.start_time,new.end_time,new.note) then return new; end if;
   select auth_user_id,display_name into who,person_name from public.staff_roster where id=new.staff_id;
   day_label:=new.work_date::text;entity:=new.id;
 else
   if tg_op='UPDATE' then return new; end if;
   who:=new.user_id;entity:=new.period_id;
   select period_start||'〜'||period_end into day_label from public.shift_submission_periods where id=entity;
 end if;
 if person_name is null then select display_name into person_name from public.staff_profiles where user_id=who; end if;
 insert into public.staff_notifications(store_id,user_id,notification_type,title,body,related_type,related_id)
 select new.store_id,m.user_id,note_type,'シフト希望の提出・更新',coalesce(person_name,'スタッフ')||' · '||day_label,tg_table_name,entity
 from public.store_memberships m where m.store_id=new.store_id and m.active and m.role in ('manager','owner','admin') and m.user_id is distinct from who;
 return new;
end $$;
create trigger shift_availability_notice after insert or update on public.shift_availability for each row execute function shift_delivery.submission();
create trigger roster_availability_notice after insert or update on public.roster_shift_requests for each row execute function shift_delivery.submission();
create trigger shift_submission_notice after insert on public.shift_submission_status for each row execute function shift_delivery.submission();
create trigger shift_collection_notice after insert or update of status on public.shift_submission_periods for each row execute function shift_delivery.submission();

create function shift_delivery.due(p_now timestamptz)
returns table(shift_id bigint,store_id bigint,uid uuid,kind text,due timestamptz,start_at timestamptz,shift_date date,scheduled_start time)
language sql stable set search_path='' as $$
 select s.id,s.store_id,member.user_id,t.kind,t.due,times.start_at,s.shift_date,s.scheduled_start
 from public.work_shifts s join public.stores st on st.id=s.store_id
 left join public.staff_roster roster on roster.id=s.roster_staff_id
 join public.store_memberships member on member.store_id=s.store_id and member.active and member.user_id=coalesce(s.user_id,roster.auth_user_id)
 left join lateral (select p.evening from public.shift_notice_people(s.store_id) p where p.uid=member.user_id order by (p.person='r:'||s.roster_staff_id) desc nulls last limit 1) pref on true
 cross join lateral (select (s.shift_date+s.scheduled_start) at time zone st.timezone as start_at) times
 cross join lateral (values ('shift_evening',((s.shift_date-1)+time '20:00') at time zone st.timezone),('shift_hour',times.start_at-interval '1 hour')) t(kind,due)
 where s.status='scheduled' and s.clock_in is null and s.published_at is not null and (roster.id is null or roster.active)
 and s.shift_date between (p_now at time zone st.timezone)::date and (p_now at time zone st.timezone)::date+1
 and (t.kind<>'shift_evening' or coalesce(pref.evening,true))
 and t.due<=p_now and t.due>p_now-interval '10 minutes' and times.start_at>p_now
$$;
create function shift_delivery.tick() returns void language plpgsql set search_path='' as $$
begin
 with due as materialized(select * from shift_delivery.due(now())), fresh as (
 insert into shift_delivery.sent_times select shift_id,uid,kind,due from due on conflict do nothing returning *)
 insert into public.staff_notifications(store_id,user_id,notification_type,title,body,related_type,related_id)
 select d.store_id,d.uid,d.kind,case d.kind when 'shift_evening' then '明日の勤務' else '勤務開始の1時間前です' end,
   st.name||' · '||to_char(d.shift_date,'MM/DD')||' '||to_char(d.scheduled_start,'HH24:MI')||' 出勤','work_shift',d.shift_id
 from fresh f join due d on (f.shift_id,f.person,f.kind,f.due)=(d.shift_id,d.uid,d.kind,d.due) join public.stores st on st.id=d.store_id;
 delete from shift_delivery.jobs where expires<=now();
 if exists(select from shift_delivery.jobs where ready<=now()) then
 perform net.http_post(url:='https://tejglrlkaqolbghoagqj.supabase.co/functions/v1/shift-notice-dispatch',
 headers:=jsonb_build_object('Content-Type','application/json','x-dispatch-key',(select secret from shift_delivery.dispatch_key where id)),body:='{}'::jsonb,timeout_milliseconds:=25000);
 end if;
end $$;

create function public.claim_shift_push(p_secret text,p_lease uuid) returns jsonb language plpgsql set search_path='' as $$
declare jobs jsonb;
begin
 if not exists(select from shift_delivery.dispatch_key where id and secret=p_secret) then raise exception 'unauthorized'; end if;
 with batch as (select j.id,d.subscription,n.title,n.body,n.store_id,n.notification_type,n.id as notice_id
 from shift_delivery.jobs j join public.staff_notifications n on n.id=j.notice_id and n.status='unread'
 join public.staff_talk_devices d on d.endpoint=j.endpoint and d.owner_id=n.user_id
 join public.store_memberships m on m.store_id=n.store_id and m.user_id=n.user_id and m.active
 where j.ready<=now() and j.expires>now() and j.attempts<6
 and (n.notification_type not in ('shift_evening','shift_hour') or exists(
 select from shift_delivery.due(now()) z where z.shift_id=n.related_id and z.kind=n.notification_type and z.uid=n.user_id
 and n.body like '%'||to_char(z.scheduled_start,'HH24:MI')||' 出勤'))
 order by j.id limit 50 for update of j skip locked), claimed as (
 update shift_delivery.jobs j set lease=p_lease,ready=now()+interval '90 seconds',attempts=j.attempts+1 from batch b where j.id=b.id returning j.id)
 select coalesce(jsonb_agg(to_jsonb(b)),'[]'::jsonb) into jobs from batch b join claimed using(id);
 return jobs;
end $$;
create function public.finish_shift_push(p_id bigint,p_lease uuid,p_result text) returns void language plpgsql set search_path='' as $$
declare item shift_delivery.jobs;
begin
 select * into item from shift_delivery.jobs where id=p_id and lease=p_lease for update;
 if not found then return; end if;
 if p_result='expired' then delete from public.staff_talk_devices d using public.staff_notifications n where d.endpoint=item.endpoint and n.id=item.notice_id and n.user_id=d.owner_id; end if;
 if p_result in ('accepted','expired') then delete from shift_delivery.jobs where id=p_id; end if;
end $$;
revoke all on all functions in schema shift_delivery from public,anon,authenticated;
grant execute on all functions in schema shift_delivery to service_role;
revoke all on function public.shift_notice_people(bigint),public.set_shift_notice_mode(bigint,uuid,text,boolean),public.claim_shift_push(text,uuid),public.finish_shift_push(bigint,uuid,text) from public,anon,authenticated;
grant execute on function public.shift_notice_people(bigint),public.set_shift_notice_mode(bigint,uuid,text,boolean),public.claim_shift_push(text,uuid),public.finish_shift_push(bigint,uuid,text) to service_role;
select cron.schedule('machi-staff-shift-notices','* * * * *','select shift_delivery.tick()');
