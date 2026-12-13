-- Private source comparisons and statement transcriptions, attached to an archived sheet.
create table public.sales_book_references (
  store_id bigint not null,
  book_key text not null,
  sheet_gid bigint not null,
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  kind text not null check (kind in ('monthly_difference','statement')),
  label text not null,
  detail jsonb not null check (jsonb_typeof(detail) = 'object'),
  primary key (store_id, book_key, sheet_gid),
  foreign key (store_id, book_key, sheet_gid)
    references public.sales_book_sheets (store_id, book_key, sheet_gid)
);
alter table public.sales_book_references enable row level security;
revoke all on public.sales_book_references from public, anon, authenticated;
grant select, insert on public.sales_book_references to service_role;

create function public.read_sales_book_references(p_store bigint, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare member_role text;
begin
  select m.role into member_role from public.store_memberships m
    where m.store_id=p_store and m.user_id=(select auth.uid()) and m.active
      and m.role in ('viewer','owner','admin','manager')
    order by case when m.role='viewer' then 1 else 0 end limit 1;
  if member_role is null then raise exception 'この店舗の売上資料を開く権限がありません' using errcode='42501'; end if;
  if p_from is null or p_to is null or p_to-p_from not between 0 and 366 then
    raise exception '対象期間を確認してください';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'kind',r.kind,'label',r.label,'detail',r.detail) order by r.kind,r.starts_on),'[]'::jsonb)
    from public.sales_book_references r where r.store_id=p_store
    and r.starts_on <= p_to and r.ends_on >= p_from
    and (r.kind='monthly_difference' or member_role in ('owner','admin','manager')));
end $$;
revoke all on function public.read_sales_book_references(bigint,date,date) from public,anon;
grant execute on function public.read_sales_book_references(bigint,date,date) to authenticated;
