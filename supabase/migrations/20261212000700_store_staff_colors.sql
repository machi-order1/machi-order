-- Serialize roster changes so a concurrent save cannot claim the same color.
create function public.save_staff_roster_stores(p_company bigint,p_staff bigint,p_row jsonb,p_assignments jsonb,p_action text,p_actor uuid,p_pin text)
returns public.staff_roster language plpgsql set search_path=public,pg_temp as $$
declare
  person public.staff_roster;
  ids bigint[];
  conflict_name text;
begin
  perform pg_advisory_xact_lock(hashtextextended('staff-colors:'||p_company,0));
  if p_action not in ('create','update','deactivate','reactivate') then raise exception 'invalid action'; end if;
  if p_action <> 'create' then
    select * into strict person from staff_roster where id=p_staff and company_id=p_company for update;
  end if;
  if p_action in ('deactivate','reactivate') then
    update staff_roster set active=(p_action='reactivate'),left_on=case when p_action='deactivate' then (now() at time zone 'Asia/Tokyo')::date end,updated_at=now()
      where id=p_staff returning * into person;
    update staff_store_assignments set active=person.active,updated_at=now() where staff_id=p_staff;
  else
    select array_agg((a->>'store_id')::bigint) into ids from jsonb_array_elements(p_assignments) a;
    if coalesce(cardinality(ids),0)=0 or exists(select 1 from unnest(ids) i where not exists(
      select 1 from stores s join brands b on b.id=s.brand_id where s.id=i and b.company_id=p_company
    )) then raise exception '勤務店舗を確認してください'; end if;
    if p_action='create' then
      insert into staff_roster(company_id,display_name,employment_type,hourly_wage,monthly_salary,nationality,note,shift_color)
      values(p_company,p_row->>'display_name',p_row->>'employment_type',(p_row->>'hourly_wage')::integer,(p_row->>'monthly_salary')::integer,p_row->>'nationality',p_row->>'note',p_row->>'shift_color') returning * into person;
    else
      update staff_roster set display_name=p_row->>'display_name',employment_type=p_row->>'employment_type',
        hourly_wage=(p_row->>'hourly_wage')::integer,monthly_salary=(p_row->>'monthly_salary')::integer,
        nationality=p_row->>'nationality',note=p_row->>'note',shift_color=coalesce(p_row->>'shift_color',shift_color),
        active=true,left_on=null,updated_at=now() where id=p_staff returning * into person;
    end if;
    update staff_store_assignments set active=false,updated_at=now() where staff_id=person.id and active and not(store_id=any(ids));
    insert into staff_store_assignments(staff_id,store_id,role,active)
      select person.id,(a->>'store_id')::bigint,a->>'role',true from jsonb_array_elements(p_assignments) a
      on conflict(staff_id,store_id) do update set role=excluded.role,active=true,updated_at=now();
    if coalesce(p_pin,'')<>'' then perform set_staff_kiosk_pin(person.id,p_pin,p_actor); end if;
  end if;
  if person.active and person.shift_color is not null then
    select r.display_name into conflict_name from staff_store_assignments mine
      join staff_store_assignments other on other.store_id=mine.store_id and other.active
      join staff_roster r on r.id=other.staff_id and r.active
      where mine.staff_id=person.id and mine.active and r.id<>person.id and r.shift_color=person.shift_color limit 1;
    if found then raise exception 'この色は勤務店舗で使用中です（%）。別の色を選んでください',conflict_name; end if;
  end if;
  insert into audit_logs(company_id,user_id,action,entity_type,entity_id,details)
    values(p_company,p_actor,'staff_'||p_action,'staff_roster',person.id::text,jsonb_build_object('display_name',person.display_name,'assignments',p_assignments,'kiosk_pin_changed',coalesce(p_pin,'')<>''));
  return person;
end $$;
revoke all on function public.save_staff_roster_stores(bigint,bigint,jsonb,jsonb,text,uuid,text) from public,anon,authenticated;
grant execute on function public.save_staff_roster_stores(bigint,bigint,jsonb,jsonb,text,uuid,text) to service_role;
