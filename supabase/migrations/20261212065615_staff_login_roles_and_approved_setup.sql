-- Store access is derived from the active roster. Existing unlinked accounts are untouched.
alter table public.store_memberships drop constraint store_memberships_role_check,
  add constraint store_memberships_role_check check (role in ('manager','kitchen','staff','viewer','owner'));

-- Operations may pre-approve the initial management invitations before an owner has signed in.
-- No client or Edge Function can add entries or change the approved address or scope.
create table public.staff_setup_requests (
  staff_id bigint primary key references public.staff_roster(id) on delete cascade,
  recipient text unique check (recipient = lower(btrim(recipient)) and position('@' in recipient)>1),
  expected_name text not null,
  expected_roles jsonb not null check (jsonb_typeof(expected_roles)='object' and expected_roles <> '{}'::jsonb),
  approved_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at>approved_at and expires_at<=approved_at+interval '48 hours'),
  state text not null default 'ready' check (state in ('ready','sending','sent','failed')),
  check (state='sent' or recipient is not null)
);
alter table public.staff_setup_requests enable row level security;
revoke all on public.staff_setup_requests from public,anon,authenticated,service_role;
grant select,update(state) on public.staff_setup_requests to service_role;

create function public.clear_sent_staff_address() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.state='sent' then new.recipient=null; end if;
  return new;
end $$;
revoke all on function public.clear_sent_staff_address() from public,anon,authenticated;
create trigger clear_staff_address before update of state on public.staff_setup_requests
  for each row execute function public.clear_sent_staff_address();

-- Use the same transaction for linking the new Auth ID, store roles and profile.
create function public.sync_staff_login(p_staff bigint) returns void
language plpgsql security invoker set search_path='' as $$
declare
  person public.staff_roster;
begin
  select * into strict person from public.staff_roster where id=p_staff for update;
  if person.auth_user_id is null then return; end if;
  if exists(select 1 from public.staff_store_assignments a join public.stores s on s.id=a.store_id
     join public.brands b on b.id=s.brand_id where a.staff_id=p_staff and b.company_id<>person.company_id)
  then raise exception '所属する会社を確認してください'; end if;
  insert into public.store_memberships(user_id,store_id,role,active)
    select person.auth_user_id,a.store_id,a.role,person.active and a.active
    from public.staff_store_assignments a where a.staff_id=p_staff
    on conflict(user_id,store_id) do update set role=excluded.role,active=excluded.active;
  insert into public.staff_profiles(user_id,display_name,employment_type,hourly_wage,active,joined_on)
    values(person.auth_user_id,person.display_name,person.employment_type,person.hourly_wage,person.active,person.joined_on)
    on conflict(user_id) do update set display_name=excluded.display_name,employment_type=excluded.employment_type,
      hourly_wage=excluded.hourly_wage,active=excluded.active,joined_on=excluded.joined_on;
end $$;
revoke all on function public.sync_staff_login(bigint) from public,anon,authenticated;
grant execute on function public.sync_staff_login(bigint) to service_role;

create function public.link_staff_invitation(p_company bigint,p_staff bigint,p_account uuid,p_actor uuid,
  p_roles jsonb,p_approved boolean) returns void
language plpgsql security invoker set search_path='' as $$
declare
  person public.staff_roster;
  assigned jsonb;
  company_owner boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('staff-colors:'||p_company,0));
  select * into strict person from public.staff_roster
    where id=p_staff and company_id=p_company and active and auth_user_id is null for update;
  if p_account is null or p_actor is null or p_account=p_actor or
    exists(select 1 from public.store_memberships where user_id=p_account)
    or exists(select 1 from public.staff_profiles where user_id=p_account)
    then raise exception '新しい招待アカウントを確認してください'; end if;
  select jsonb_object_agg(store_id::text,role) into assigned from public.staff_store_assignments
    where staff_id=p_staff and active;
  if assigned is null or assigned is distinct from p_roles then raise exception '勤務店舗が変わりました'; end if;
  select exists(select 1 from public.store_memberships m join public.stores s on s.id=m.store_id
    join public.brands b on b.id=s.brand_id where m.user_id=p_actor and m.active
      and m.role='owner' and b.company_id=p_company) into company_owner;
  if not company_owner and exists(
    select 1 from public.staff_store_assignments a where a.staff_id=p_staff and a.active and not exists(
      select 1 from public.store_memberships m where m.user_id=p_actor and m.active
        and m.role='manager' and m.store_id=a.store_id
    )) then raise exception '勤務店舗の管理権限が必要です'; end if;
  if p_approved is true then
    update public.staff_setup_requests set state='sent'
      where staff_id=p_staff and state='sending' and expected_roles=assigned
        and expected_name=person.display_name and expires_at>now();
    if not found then raise exception '初回招待の承認を確認してください'; end if;
  elsif not company_owner and exists(select 1 from public.staff_store_assignments
         where staff_id=p_staff and role<>'staff') then
    raise exception '管理者の招待にはオーナー権限が必要です';
  end if;
  update public.staff_roster set auth_user_id=p_account,updated_at=now() where id=p_staff;
  perform public.sync_staff_login(p_staff);
  insert into public.audit_logs(company_id,user_id,action,entity_type,entity_id,details)
    values(p_company,p_actor,'staff_invite_sent','staff_roster',p_staff::text,
      jsonb_build_object('roles',assigned,'preapproved',p_approved));
end $$;
revoke all on function public.link_staff_invitation(bigint,bigint,uuid,uuid,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.link_staff_invitation(bigint,bigint,uuid,uuid,jsonb,boolean) to service_role;
-- Keep scheduled and worked hours even when the owner does not draw store wages.
alter table public.staff_roster drop constraint staff_roster_employment_type_check,
  add constraint staff_roster_employment_type_check check (
    employment_type in ('part_time','fixed_salary')
    or (employment_type='excluded' and hourly_wage=0 and monthly_salary=0)
  );

-- Save the active stores at departure so reinstatement cannot restore former assignments.
alter table public.staff_store_assignments add column suspended_on_leave boolean not null default false;
CREATE OR REPLACE FUNCTION public.save_staff_roster_stores(p_company bigint, p_staff bigint, p_row jsonb, p_assignments jsonb, p_action text, p_actor uuid, p_pin text)
 RETURNS public.staff_roster
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  person public.staff_roster;
  ids bigint[];
  conflict_name text;
  had_owner boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('staff-colors:'||p_company,0));
  select exists(select 1 from store_memberships m join stores s on s.id=m.store_id
    join brands b on b.id=s.brand_id where b.company_id=p_company and m.active and m.role='owner') into had_owner;
  if p_action not in ('create','update','deactivate','reactivate') then raise exception 'invalid action'; end if;
  if p_action <> 'create' then
    select * into strict person from staff_roster where id=p_staff and company_id=p_company for update;
  end if;
  if not exists(select 1 from store_memberships m join stores s on s.id=m.store_id
    join brands b on b.id=s.brand_id where b.company_id=p_company and m.user_id=p_actor and m.active and m.role='owner')
    and (exists(select 1 from staff_store_assignments where staff_id=person.id and role<>'staff')
      or exists(select 1 from jsonb_array_elements(p_assignments) a where a->>'role'<>'staff')
      or p_row->>'employment_type'='excluded')
    then raise exception '管理者の変更にはオーナー権限が必要です'; end if;
  if p_action in ('deactivate','reactivate') then
    update staff_roster set active=(p_action='reactivate'),left_on=case when p_action='deactivate' then (now() at time zone 'Asia/Tokyo')::date end,updated_at=now()
      where id=p_staff returning * into person;
    if p_action='deactivate' then
      update staff_store_assignments set active=false,suspended_on_leave=true,updated_at=now() where staff_id=p_staff and active;
    else
      update staff_store_assignments set active=true,suspended_on_leave=false,updated_at=now() where staff_id=p_staff and suspended_on_leave;
      if not exists(select 1 from staff_store_assignments where staff_id=p_staff and active)
        then raise exception '復職する店舗を選んで保存してください'; end if;
    end if;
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
    update staff_store_assignments set active=false,suspended_on_leave=false,updated_at=now()
      where staff_id=person.id and (active or suspended_on_leave) and not(store_id=any(ids));
    insert into staff_store_assignments(staff_id,store_id,role,active)
      select person.id,(a->>'store_id')::bigint,a->>'role',true from jsonb_array_elements(p_assignments) a
      on conflict(staff_id,store_id) do update set role=excluded.role,active=true,suspended_on_leave=false,updated_at=now();
    if coalesce(p_pin,'')<>'' then perform set_staff_kiosk_pin(person.id,p_pin,p_actor); end if;
  end if;
  if person.active and person.shift_color is not null then
    select r.display_name into conflict_name from staff_store_assignments mine
      join staff_store_assignments other on other.store_id=mine.store_id and other.active
      join staff_roster r on r.id=other.staff_id and r.active
      where mine.staff_id=person.id and mine.active and r.id<>person.id and r.shift_color=person.shift_color limit 1;
    if found then raise exception 'この色は勤務店舗で使用中です（%）。別の色を選んでください',conflict_name; end if;
  end if;
  if person.active and person.employment_type='excluded' and
      (not exists(select 1 from staff_store_assignments where staff_id=person.id and active)
      or exists(select 1 from staff_store_assignments where staff_id=person.id and active and role<>'owner'))
    then raise exception '給与計算の対象外にできるのは全勤務店でオーナーの方だけです'; end if;
  perform public.sync_staff_login(person.id);
  if had_owner and not exists(select 1 from store_memberships m join stores s on s.id=m.store_id
    join brands b on b.id=s.brand_id where b.company_id=p_company and m.active and m.role='owner')
    then raise exception '最後のオーナーは解除できません'; end if;
  insert into audit_logs(company_id,user_id,action,entity_type,entity_id,details)
    values(p_company,p_actor,'staff_'||p_action,'staff_roster',person.id::text,jsonb_build_object('display_name',person.display_name,'assignments',p_assignments,'kiosk_pin_changed',coalesce(p_pin,'')<>''));
  return person;
end $function$;
