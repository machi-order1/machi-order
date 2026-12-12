-- Regression test for an existing company with two stores. No emails or persistent records.
begin;
do $test$
declare
  company bigint;
  ids bigint[];
  actor_id uuid := gen_random_uuid();
  invitee uuid := gen_random_uuid();
  subject bigint;
  roles jsonb;
  accepted boolean;
begin
  if has_table_privilege('anon','public.staff_setup_requests','select')
    or has_table_privilege('authenticated','public.staff_setup_requests','insert')
    or has_column_privilege('service_role','public.staff_setup_requests','recipient','update')
    or has_function_privilege('authenticated','public.link_staff_invitation(bigint,bigint,uuid,uuid,jsonb,boolean)','execute')
  then raise exception 'invitation permissions'; end if;
  select b.company_id,array_agg(s.id order by s.id) into strict company,ids from public.stores s
    join public.brands b on b.id=s.brand_id group by b.company_id having count(*)>=2 limit 1;
  insert into auth.users(id) values(actor_id),(invitee);
  insert into public.store_memberships(user_id,store_id,role,active)
    select actor_id,unnest(ids[1:2]),'manager',true;
  insert into public.staff_roster(company_id,display_name,employment_type,hourly_wage,monthly_salary,active)
    values(company,'QA-'||invitee,'part_time',0,0,true) returning id into subject;
  insert into public.staff_store_assignments(staff_id,store_id,role,active)
    select subject,unnest(ids[1:2]),'owner',true;
  roles=jsonb_build_object(ids[1]::text,'owner',ids[2]::text,'owner');
  insert into public.staff_setup_requests(staff_id,recipient,expected_name,expected_roles,expires_at)
    values(subject,'qa-'||invitee||'@example.invalid','QA-'||invitee,roles,now()+interval '1 hour');
  accepted=false;
  begin
    perform public.link_staff_invitation(company,subject,invitee,actor_id,roles,false);
    accepted=true;
  exception when raise_exception then
    if sqlerrm not like '管理者の招待%' then raise; end if;
  end;
  if accepted then raise exception 'manager elevated account'; end if;
  update public.staff_setup_requests set state='sending' where staff_id=subject and state='ready';
  update public.staff_setup_requests set state='sending' where staff_id=subject and state='ready';
  if found then raise exception 'double dispatch'; end if;
  begin
    perform public.link_staff_invitation(company,subject,invitee,actor_id,'{}',true);
    accepted=true;
  exception when raise_exception then
    if sqlerrm not like '勤務店舗が変わり%' then raise; end if;
  end;
  if accepted then raise exception 'scope changed'; end if;
  perform public.link_staff_invitation(company,subject,invitee,actor_id,roles,true);
  if (select count(*) from public.store_memberships where user_id=invitee and role='owner' and active)<>2
    or not exists(select 1 from public.staff_profiles where user_id=invitee and active)
    or not exists(select 1 from public.staff_setup_requests where staff_id=subject and state='sent' and recipient is null)
    then raise exception 'link or scrub failed'; end if;
  perform public.save_staff_roster_stores(company,subject,
    jsonb_build_object('display_name','QA-'||invitee,'employment_type','excluded','hourly_wage',0,'monthly_salary',0),
    jsonb_build_array(jsonb_build_object('store_id',ids[1],'role','owner')),'update',invitee,'');
  if not exists(select 1 from public.staff_monthly_pay_terms where staff_id=subject and employment_type='excluded' and hourly_wage=0 and monthly_salary=0) then raise exception 'owner terms'; end if;
  if exists(select 1 from public.store_memberships where user_id=invitee and active and store_id=ids[2])
    then raise exception 'store removal'; end if;
  if not exists(select 1 from public.store_memberships m join public.stores s on s.id=m.store_id join public.brands b on b.id=s.brand_id where b.company_id=company and m.role='owner' and active and user_id<>invitee) then
    begin
      perform public.save_staff_roster_stores(company,subject,'{}','[]','deactivate',invitee,'');
      accepted=true;
    exception when raise_exception then
      if sqlerrm not like '最後のオーナー%' then raise; end if;
    end;
    if accepted then raise exception 'last owner'; end if;
  end if;
  update public.store_memberships set role='owner' where user_id=actor_id;
  perform public.save_staff_roster_stores(company,subject,'{}','[]','deactivate',actor_id,'');
  if exists(select 1 from public.store_memberships where user_id=invitee and active) then raise exception 'deactivation'; end if;
  perform public.save_staff_roster_stores(company,subject,'{}','[]','reactivate',actor_id,'');
  if (select count(*) from public.store_memberships where user_id=invitee and active)<>1
    or exists(select 1 from public.store_memberships where user_id=invitee and active and store_id=ids[2])
    then raise exception 'former assignment restored'; end if;
end $test$;
select 'passed' as roster_access;
rollback;
