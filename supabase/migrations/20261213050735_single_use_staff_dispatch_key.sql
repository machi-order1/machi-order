alter table shift_delivery.dispatch_key add column ticket_until timestamptz;
create or replace function shift_delivery.tick() returns void language plpgsql set search_path='' as $$
begin
 with due as materialized(select * from shift_delivery.due(now())), fresh as (
 insert into shift_delivery.sent_times select shift_id,uid,kind,due from due on conflict do nothing returning *)
 insert into public.staff_notifications(store_id,user_id,notification_type,title,body,related_type,related_id)
 select d.store_id,d.uid,d.kind,case d.kind when 'shift_evening' then '明日の勤務' else '勤務開始の1時間前です' end,
   st.name||' · '||to_char(d.shift_date,'MM/DD')||' '||to_char(d.scheduled_start,'HH24:MI')||' 出勤','work_shift',d.shift_id
 from fresh f join due d on (f.shift_id,f.person,f.kind,f.due)=(d.shift_id,d.uid,d.kind,d.due) join public.stores st on st.id=d.store_id;
 delete from shift_delivery.jobs where expires<=now();
 if exists(select from shift_delivery.jobs where ready<=now()) then
 update shift_delivery.dispatch_key set secret=gen_random_uuid()::text||gen_random_uuid()::text,ticket_until=now()+interval '90 seconds' where id;
 perform net.http_post(url:='https://tejglrlkaqolbghoagqj.supabase.co/functions/v1/shift-notice-dispatch',
 headers:=jsonb_build_object('Content-Type','application/json','x-dispatch-key',(select secret from shift_delivery.dispatch_key where id)),body:='{}'::jsonb,timeout_milliseconds:=25000);
 end if;
end $$;


create or replace function public.claim_shift_push(p_secret text,p_lease uuid) returns jsonb language plpgsql set search_path='' as $$
declare jobs jsonb;
begin
 update shift_delivery.dispatch_key set ticket_until=null where id and secret=p_secret and ticket_until>now();
 if not found then raise exception 'unauthorized'; end if;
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

