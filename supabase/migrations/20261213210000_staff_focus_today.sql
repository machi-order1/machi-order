create schema staff_focus;
revoke all on schema staff_focus from public,anon,authenticated;
grant usage on schema staff_focus to authenticated;
create table staff_focus.daily(
 store_id bigint not null, day date not null, message text not null check(length(message)<=26),
 editor uuid not null, primary key(store_id,day)
);
alter table staff_focus.daily enable row level security;
revoke all on staff_focus.daily from public,anon,authenticated;
create function staff_focus.today(p_store bigint,p_day date,p_text text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare writable boolean;
begin
 select bool_or(role in ('owner','manager','admin')) into writable
 from public.store_memberships where store_id=p_store and active and user_id=auth.uid()
 and role in ('staff','owner','manager','admin');
 if writable is null or (p_text is not null and not writable) then
   raise insufficient_privilege;
 end if;
 if p_day is distinct from (now() at time zone 'Asia/Tokyo')::date then
   raise exception '日付を確認してください';
 end if;
 if p_text is not null then
   insert into staff_focus.daily values(p_store,p_day,trim(p_text),auth.uid())
   on conflict(store_id,day) do update set message=excluded.message,editor=excluded.editor;
 end if;
 return jsonb_build_object('writable',writable,'message',(select message from staff_focus.daily where store_id=p_store and day=p_day));
end $$;
create function public.staff_focus_today(p_store bigint,p_day date,p_text text default null)
returns jsonb language sql security invoker set search_path='' as $$
 select staff_focus.today(p_store,p_day,p_text)
$$;
revoke all on function staff_focus.today(bigint,date,text),public.staff_focus_today(bigint,date,text) from public,anon,authenticated;
grant execute on function staff_focus.today(bigint,date,text),public.staff_focus_today(bigint,date,text) to authenticated;
