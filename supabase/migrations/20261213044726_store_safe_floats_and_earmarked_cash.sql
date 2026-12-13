create table public.store_safe_entries (
  seq bigint generated always as identity primary key,
  entry_key uuid not null unique default gen_random_uuid(),
  store_id bigint not null references public.stores(id),
  business_date date not null,
  kind text not null check (kind in ('settings','prepare','pay','return')),
  actor uuid references auth.users(id),
  created_at timestamptz not null default now(),
  purpose text, amount integer check (amount > 0), category text,
  fund_key uuid references public.store_safe_entries(entry_key),
  expense_id bigint references public.store_expenses(id),
  till integer check(till between 0 and 10000000),
  coins integer check(coins between 0 and 10000), bills integer check(bills between 0 and 10000),
  other_cash integer check(other_cash between 0 and 10000000),
  request jsonb
);
create index store_safe_day on public.store_safe_entries(store_id,business_date,seq);
create index store_safe_fund on public.store_safe_entries(fund_key) where fund_key is not null;
alter table public.store_safe_entries enable row level security;
revoke all on public.store_safe_entries from public,anon,authenticated;
grant select,insert on public.store_safe_entries to service_role;
grant usage,select on sequence public.store_safe_entries_seq_seq to service_role;
insert into public.store_safe_entries(store_id,business_date,kind,till,coins,bills,other_cash)
select id,(now() at time zone timezone)::date,'settings',case name when '長浜店' then 20000 else 30000 end,20,10,0
from public.stores where name in ('長浜店','白木原店');

create function public.store_safe_overview(p_store bigint,p_day date) returns jsonb
language sql stable set search_path=public,pg_temp as $$
with entries as (
  select * from public.store_safe_entries where store_id=p_store and business_date<=p_day
), cfg as (select * from entries where kind='settings' order by business_date desc,seq desc limit 1),
funds as (
  select p.entry_key as id,p.purpose,p.category,p.amount,p.business_date,
    p.amount-coalesce(sum(m.amount),0) as remaining from entries p
  left join entries m on m.fund_key=p.entry_key where p.kind='prepare' group by p.entry_key,p.purpose,p.category,p.amount,p.business_date
), history as (
  select e.seq,e.kind,e.purpose,e.amount,e.created_at,e.expense_id,e.till,e.coins,e.bills,e.other_cash,
    coalesce(s.display_name,case when e.actor is null then '初期設定' else 'スタッフ' end) as actor_name
  from entries e left join public.staff_profiles s on s.user_id=e.actor order by e.seq desc limit 40
)
select jsonb_build_object('revision',coalesce((select max(seq) from entries),0),
  'till',coalesce((select till from cfg),0),'coins',coalesce((select coins from cfg),0),
  'bills',coalesce((select bills from cfg),0),'other_cash',coalesce((select other_cash from cfg),0),
  'reserve',coalesce((select coins*100+bills*1000+other_cash from cfg),0),
  'earmarked',coalesce((select sum(remaining) from funds),0),
  'funds',coalesce((select jsonb_agg(to_jsonb(f) order by f.business_date,f.purpose,f.id) from funds f where remaining>0),'[]'::jsonb),
  'history',coalesce((select jsonb_agg(to_jsonb(h) order by seq desc) from history h),'[]'::jsonb))
$$;

create function public.store_safe_record(p_store bigint,p_actor uuid,p_day date,p_key uuid,p_input jsonb)
returns void language plpgsql set search_path=public,pg_temp as $$
declare
  k text:=p_input->>'kind'; actor_role text; existing public.store_safe_entries; fund public.store_safe_entries;
  amt integer; bal bigint; label text; cat text; expense bigint; v_till integer; c integer; b integer; extra integer;
begin
  select role into actor_role from public.store_memberships where user_id=p_actor and store_id=p_store and active;
  if actor_role is null or actor_role not in ('owner','admin','manager','staff')
     or (k is distinct from 'pay' and actor_role='staff') then raise exception '権限がありません'; end if;
  perform pg_advisory_xact_lock(hashtextextended('store-safe:'||p_store,0));
  select * into existing from public.store_safe_entries where entry_key=p_key;
  if found then
    if (existing.store_id,existing.actor,existing.request) is distinct from (p_store,p_actor,p_input) then raise exception '記録番号が重複しています'; end if;
    return;
  end if;
  if p_key is null or p_day is distinct from (select (now() at time zone timezone)::date from public.stores where id=p_store) then
    raise exception '営業日が変わりました。画面を更新してください'; end if;
  if (p_input->>'revision')::bigint is distinct from (select coalesce(max(seq),0) from public.store_safe_entries where store_id=p_store) then
    raise exception '別の記録が追加されました。最新の残高を確認してください'; end if;
  if k='settings' then
    v_till:=(p_input->>'till')::integer; c:=(p_input->>'coins')::integer; b:=(p_input->>'bills')::integer; extra:=(p_input->>'other_cash')::integer;
    if v_till is null or c is null or b is null or extra is null then raise exception '金額と枚数を入力してください'; end if;
    update public.cash_drawer_sessions set opening_cash=v_till where store_id=p_store and business_date=p_day and closed_at is null;
  elsif k in ('prepare','pay','return') then
    amt:=(p_input->>'amount')::integer;
    if amt is null or amt not between 1 and 10000000 then raise exception '金額を確認してください'; end if;
    if k='prepare' then
      label:=trim(p_input->>'purpose'); cat:=p_input->>'category';
      if coalesce(length(label),0) not between 1 and 100 or cat is null or cat not in ('水道光熱費','食材仕入','消耗品費','その他') then raise exception '用途と費目を選んでください'; end if;
    else
      select * into fund from public.store_safe_entries where store_id=p_store and entry_key=(p_input->>'fund')::uuid and kind='prepare';
      if not found then raise exception '支払い用の預け金がありません'; end if;
      select fund.amount-coalesce(sum(amount),0) into bal from public.store_safe_entries where fund_key=fund.entry_key;
      if amt>bal then raise exception '預け金の残額を超えています'; end if;
      label:=fund.purpose; cat:=fund.category;
      if k='pay' and (p_input->>'expense_mode')='new' then
        expense:=public.record_management_expense(p_store,p_actor,p_day,cat,label,amt,null,'unknown',p_key);
      elsif k='pay' and (p_input->>'expense_mode') is distinct from 'existing' then raise exception '経費の扱いを選んでください'; end if;
    end if;
  else raise exception '操作を確認してください'; end if;
  insert into public.store_safe_entries(entry_key,store_id,business_date,kind,actor,purpose,amount,category,fund_key,expense_id,till,coins,bills,other_cash,request)
  values(p_key,p_store,p_day,k,p_actor,label,amt,cat,fund.entry_key,expense,v_till,c,b,extra,p_input);
end $$;
alter table public.daily_closings add column safe_snapshot jsonb;
create function public.check_closing_safe_revision() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if new.safe_snapshot is not null then
    perform pg_advisory_xact_lock(hashtextextended('store-safe:'||new.store_id,0));
    if (new.safe_snapshot->>'revision')::bigint is distinct from (select coalesce(max(seq),0) from public.store_safe_entries where store_id=new.store_id and business_date<=new.business_date) then
      raise exception 'safe_changed'; end if;
  end if;
  return new;
end $$;
create trigger closing_safe_consistency before insert on public.daily_closings for each row execute function public.check_closing_safe_revision();
revoke all on function public.store_safe_overview(bigint,date),public.store_safe_record(bigint,uuid,date,uuid,jsonb),public.check_closing_safe_revision() from public,anon,authenticated;
grant execute on function public.store_safe_overview(bigint,date),public.store_safe_record(bigint,uuid,date,uuid,jsonb),public.check_closing_safe_revision() to service_role;
