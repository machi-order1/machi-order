alter function public.staff_talk_action(bigint,text,jsonb) set schema staff_talk;
create function public.staff_talk_action(p_store bigint,p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); member_role text;
begin
 if p_action <> 'openings' then return staff_talk.staff_talk_action(p_store,p_action,p_data); end if;
 select role into member_role from public.store_memberships where store_id=p_store and user_id=me and active;
 if member_role is null then raise exception '所属店舗を選んでください'; end if;
 return jsonb_build_object('manage',member_role in ('owner','admin','manager'),'rows',(
 select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'day',q.work_date,'start',q.start_time,'end',q.end_time,'applied',
 exists(select from public.shift_coverage_responses a where a.request_id=q.id and a.user_id=me and a.response='can_work')) order by q.work_date,q.start_time),'[]')
 from public.shift_coverage_requests q where q.store_id=p_store and q.status='open' and (q.work_date+q.end_time)>(now() at time zone 'Asia/Tokyo')
 and (q.required_skill_code is null or exists(select from public.staff_shift_capabilities c where c.store_id=p_store and c.user_id=me and c.allowed and c.capability_code=q.required_skill_code))));
end $$;
revoke all on function public.staff_talk_action(bigint,text,jsonb) from public,anon;
grant execute on function public.staff_talk_action(bigint,text,jsonb) to authenticated;
