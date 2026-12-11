create or replace function staff_talk.staff_talk_action(p_store bigint,p_action text,p_data jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); my_role text; partner uuid:=(p_data->>'peer')::uuid; mid bigint; result jsonb; shift public.work_shifts; inserted boolean;
begin
 if me is null then raise exception 'ログインしてください'; end if;
 if p_action='stores' then
 return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) order by s.id),'[]') from public.store_memberships m join public.stores s on s.id=m.store_id where m.user_id=me and m.active);
 end if;
 select role into my_role from public.store_memberships where store_id=p_store and user_id=me and active;
 if my_role is null then raise exception 'この店舗の利用権限がありません'; end if;
 if partner is not null and (partner=me or not exists(select from public.store_memberships where store_id=p_store and active and user_id=partner)) then raise exception '宛先を確認してください'; end if;
 if p_action='people' then
 return (select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',coalesce(p.display_name,r.display_name,'スタッフ')) order by coalesce(p.display_name,r.display_name)),'[]') from public.store_memberships m left join public.staff_profiles p on p.user_id=m.user_id left join public.staff_roster r on r.auth_user_id=m.user_id and r.active where m.store_id=p_store and m.active and m.user_id<>me);
 elsif p_action='send' then
 insert into staff_talk.messages(store_id,sender,peer,body,nonce) values(p_store,me,partner,trim(p_data->>'body'),(p_data->>'nonce')::uuid) on conflict(sender,nonce) do nothing returning id into mid;
 inserted:=found;
 if not inserted then select id into strict mid from staff_talk.messages where sender=me and nonce=(p_data->>'nonce')::uuid and store_id=p_store and peer is not distinct from partner and body=trim(p_data->>'body'); end if;
 return jsonb_build_object('id',mid,'created',inserted);
 elsif p_action='thread' then
 select coalesce(jsonb_agg(to_jsonb(q) order by q.id),'[]') into result from (
 select m.id,m.body,m.created_at,m.sender=me as mine,coalesce(p.display_name,'スタッフ') as name,
 (select count(*) from staff_talk.reads r where r.message_id=m.id) as reads
 from staff_talk.messages m left join public.staff_profiles p on p.user_id=m.sender
 where m.store_id=p_store and ((p_data->>'before') is null or m.id<(p_data->>'before')::bigint) and ((partner is null and m.peer is null) or (m.sender=me and m.peer=partner) or (m.sender=partner and m.peer=me))
 order by m.id desc limit 100) q;
 return result;
 elsif p_action='read' then
 insert into staff_talk.reads select m.id,me from staff_talk.messages m
 where m.id in (select value::bigint from jsonb_array_elements_text(p_data->'ids')) and m.store_id=p_store and m.sender<>me and (m.peer is null or m.peer=me) on conflict do nothing;
 return 'true';
 elsif p_action='unread' then
 return (select coalesce(jsonb_object_agg(thread,n),'{}') from (select coalesce((case when m.peer is not null then m.sender end)::text,'group') thread,count(*) n from staff_talk.messages m where m.store_id=p_store and m.sender<>me and (m.peer is null or m.peer=me) and not exists(select from staff_talk.reads r where r.message_id=m.id and r.reader=me) group by 1) q);
 elsif p_action='confirm' then
 select * into shift from public.work_shifts where id=(p_data->>'id')::bigint and store_id=p_store and status='scheduled' for update;
 if shift.id is null or not (shift.user_id=me or exists(select from public.staff_roster r where r.id=shift.roster_staff_id and r.auth_user_id=me and r.active)) is true then raise exception '自分の確定シフトを選んでください'; end if;
 if (shift.shift_date::text,shift.scheduled_start::text,shift.scheduled_end::text) is distinct from (p_data->>'day',p_data->>'start',p_data->>'end') then raise exception '勤務時間が変更されました。画面を更新してください'; end if;
 insert into staff_talk.confirmations(shift_id,person) values(shift.id,me) on conflict do nothing;
 return 'true';
 elsif p_action='shifts' then
 return (select coalesce(jsonb_agg(to_jsonb(q) order by q.day,q.start),'[]') from (
 select w.id,w.shift_date as day,w.scheduled_start as start,w.scheduled_end as "end",coalesce(r.display_name,p.display_name,'スタッフ') as name,
 coalesce(w.user_id=me,false) or coalesce(r.auth_user_id=me,false) as mine,c.confirmed_at as confirmed
 from public.work_shifts w left join public.staff_roster r on r.id=w.roster_staff_id left join public.staff_profiles p on p.user_id=w.user_id left join staff_talk.confirmations c on c.shift_id=w.id
 where w.store_id=p_store and w.status='scheduled' and w.shift_date between (now() at time zone 'Asia/Tokyo')::date and (now() at time zone 'Asia/Tokyo')::date+45
 and (my_role in ('owner','admin','manager') or w.user_id=me or r.auth_user_id=me)) q);
 end if;
 raise exception '操作を確認してください';
end $$;
