begin;
do $test$
declare
  actor uuid; shop bigint; company bigint; trainee bigint; trainer bigint; working bigint;
  first_shift bigint; second_shift bigint; d date:=current_date-2; stamp timestamptz; blocked boolean;
begin
  select m.user_id,s.id,b.company_id into strict actor,shop,company from public.stores s
    join public.brands b on b.id=s.brand_id join public.store_memberships m on m.store_id=s.id
    where m.active and m.role in ('owner','admin','manager') limit 1;
  insert into public.staff_roster(company_id,display_name,hourly_wage) values(company,'__shift_editor_a__',1150) returning id into trainee;
  insert into public.staff_roster(company_id,display_name,hourly_wage) values(company,'__shift_editor_b__',1150) returning id into trainer;
  insert into public.staff_store_assignments(staff_id,store_id) values(trainee,shop),(trainer,shop);
  first_shift:=public.save_weekly_shift(actor,shop,trainee,d,'10:30','15:00',null,null);
  second_shift:=public.save_weekly_shift(actor,shop,trainer,d,'12:00','14:00',null,null);
  select updated_at into stamp from public.work_shifts where id=second_shift;
  perform public.save_weekly_shift(actor,shop,trainer,d,'11:30','15:00',second_shift,stamp);
  if not exists(select 1 from public.work_shifts where id=second_shift and scheduled_start='11:30' and scheduled_end='15:00')
     or not exists(select 1 from public.work_shifts where id=first_shift and scheduled_start='10:30' and scheduled_end='15:00')
    then raise exception 'wrong or missing shift'; end if;
  blocked:=false;
  begin perform public.save_weekly_shift(actor,shop,trainer,d,'11:00','15:00',second_shift,stamp);
  exception when raise_exception then blocked:=sqlerrm like '%別の操作%'; end;
  if not blocked then raise exception 'stale edit accepted'; end if;
  blocked:=false;
  begin perform public.save_weekly_shift(actor,shop,trainer,d,'13:30','15:00',null,null);
  exception when raise_exception then blocked:=sqlerrm like '%同じ時間%'; end;
  if not blocked then raise exception 'overlap accepted'; end if;
  working:=public.save_weekly_shift(actor,shop,trainer,d+1,'10:30','15:00',null,null);
  update public.work_shifts set status='working',clock_in=(d+1)::timestamp at time zone 'Asia/Tokyo' where id=working returning updated_at into stamp;
  blocked:=false;
  begin perform public.save_weekly_shift(actor,shop,trainer,d+1,'10:00','15:00',working,stamp);
  exception when raise_exception then blocked:=sqlerrm like '%勤務開始後%'; end;
  if not blocked then raise exception 'clocked shift changed'; end if;
  insert into public.staff_store_payslips(staff_id,store_id,pay_month,revision,issued_by,payment_date,statement)
    values(trainer,shop,date_trunc('month',d)::date,1,actor,d,'{}');
  blocked:=false;
  begin perform public.save_weekly_shift(actor,shop,trainer,d,'16:00','17:00',null,null);
  exception when raise_exception then blocked:=sqlerrm like '%給与明細%'; end;
  if not blocked then raise exception 'issued month accepted'; end if;
  if has_function_privilege('authenticated','public.save_weekly_shift(uuid,bigint,bigint,date,time,time,bigint,timestamptz)','EXECUTE')
    or has_function_privilege('anon','public.save_weekly_shift(uuid,bigint,bigint,date,time,time,bigint,timestamptz)','EXECUTE') then raise exception 'RPC access';end if;
end;$test$;
select 'PASS: extra shift, past schedule edit, same ID, other staff intact, stale/overlap/clocked/issued guards' as result;
rollback;
