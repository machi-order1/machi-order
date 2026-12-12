begin;
do $test$
declare
  actor uuid; shop bigint; company bigint; staff bigint; second_staff bigint; other_shop bigint;
  d date; three jsonb; later jsonb; slot jsonb; failed boolean; n integer;
begin
  select m.user_id,s.id,b.company_id into strict actor,shop,company
    from public.store_memberships m join public.stores s on s.id=m.store_id join public.brands b on b.id=s.brand_id
    where m.active and m.role in ('owner','admin','manager') and s.name like '%長浜%' limit 1;
  select s.id into strict other_shop from public.stores s join public.brands b on b.id=s.brand_id
    where b.company_id=company and s.id<>shop limit 1;
  select dt::date into strict d from generate_series(current_date+35,current_date+100,interval '1 day') dt
    where not exists(select 1 from public.work_shifts where store_id in(shop,other_shop)
      and shift_date between dt::date and dt::date+2 and status in('scheduled','working','completed'))
    and not exists(select 1 from public.shift_requirement_overrides where store_id=shop and work_date between dt::date and dt::date+2)
    order by dt limit 1;
  insert into public.staff_roster(company_id,display_name,hourly_wage) values(company,'__weekly_a__',1150) returning id into staff;
  insert into public.staff_roster(company_id,display_name,hourly_wage) values(company,'__weekly_b__',1150) returning id into second_staff;
  insert into public.staff_store_assignments(staff_id,store_id) values(staff,shop),(second_staff,shop),(second_staff,other_shop);
  slot:=jsonb_build_object('date',d,'start','10:30','end','12:00','period','lunch','role','スタッフ','occupied',0);
  later:=slot||jsonb_build_object('date',d+2,'start','12:00','end','14:00');
  three:=jsonb_build_array(later,slot||'{"start":"14:00","end":"15:00"}',slot,slot||'{"start":"12:00","end":"14:00"}');
  n:=public.assign_weekly_openings(shop,actor,staff,three);
  if n<>2 or not exists(select 1 from public.work_shifts where roster_staff_id=staff and shift_date=d and scheduled_start='10:30' and scheduled_end='15:00')
     or not exists(select 1 from public.work_shifts where roster_staff_id=staff and shift_date=d+2 and scheduled_start='12:00' and scheduled_end='14:00')
     then raise exception 'adjacent and non-adjacent placement failed'; end if;
  failed:=false; begin perform public.assign_weekly_openings(shop,actor,second_staff,jsonb_build_array(slot));
    exception when raise_exception then failed:=sqlerrm like '%ほかの配置%'; end;
  if not failed then raise exception 'stale vacancy accepted'; end if;
  failed:=false; begin perform public.assign_weekly_openings(shop,actor,second_staff,jsonb_build_array(slot||'{"occupied":1}'));
    exception when raise_exception then failed:=sqlerrm like '%募集状況%'; end;
  if not failed then raise exception 'filled vacancy accepted'; end if;
  perform public.manage_roster_shift(actor,jsonb_build_object('action','shift_create','store_id',other_shop,'staff_id',second_staff,
    'shift_date',d+2,'scheduled_start','12:00','scheduled_end','14:00'));
  failed:=false; begin perform public.assign_weekly_openings(shop,actor,second_staff,
    jsonb_build_array(slot||jsonb_build_object('date',d+1),later||'{"occupied":1}'));
    exception when raise_exception then failed:=sqlerrm like '%同じ時間%'; end;
  if not failed or exists(select 1 from public.work_shifts where roster_staff_id=second_staff and store_id=shop)
    then raise exception 'cross-store conflict must roll back the whole batch'; end if;
  failed:=false; begin perform public.assign_weekly_openings(shop,'00000000-0000-0000-0000-000000000000',staff,three);
    exception when raise_exception then failed:=sqlerrm like '%店長権限%'; end;
  if not failed then raise exception 'unauthorized placement'; end if;
  if has_function_privilege('anon','public.assign_weekly_openings(bigint,uuid,bigint,jsonb)','EXECUTE')
     or has_function_privilege('authenticated','public.assign_weekly_openings(bigint,uuid,bigint,jsonb)','EXECUTE')
    then raise exception 'RPC exposed'; end if;
end;
$test$;
select 'PASS: oral placement, merged shifts, separate dates, occupied slots, atomic cross-store rollback, roles' as result;
rollback;
