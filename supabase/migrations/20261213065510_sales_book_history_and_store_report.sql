create table public.sales_book_sheets (
  store_id bigint not null references public.stores(id),
  book_key text not null,
  sheet_gid bigint not null,
  title text not null,
  is_template boolean not null,
  source_cells jsonb not null check (jsonb_typeof(source_cells) = 'array'),
  primary key (store_id, book_key, sheet_gid)
);

create table public.sales_book_days (
  store_id bigint not null,
  book_key text not null,
  sheet_gid bigint not null,
  source_row integer not null check (source_row > 0),
  business_date date not null,
  reported bigint,
  breakdown bigint,
  sales bigint,
  cost bigint,
  guests integer,
  slots jsonb not null,
  costs jsonb not null,
  pending boolean not null,
  primary key (store_id, business_date),
  unique (store_id, book_key, sheet_gid, source_row),
  foreign key (store_id, book_key, sheet_gid) references public.sales_book_sheets(store_id, book_key, sheet_gid),
  check (not pending or sales is null)
);

alter table public.sales_book_days enable row level security;
alter table public.sales_book_sheets enable row level security;
revoke all on public.sales_book_days, public.sales_book_sheets from public, anon, authenticated;
grant select, insert on public.sales_book_days, public.sales_book_sheets to service_role;

-- The archive also contains settlement notes. The store report exposes only daily totals and breakdowns.
create function public.read_sales_book(p_store bigint, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists(select 1 from public.store_memberships where store_id=p_store and user_id=(select auth.uid())
                and active and role in ('owner','manager','admin','viewer')) then
    raise exception 'この店舗の売上表を開く権限がありません' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_to-p_from not between 0 and 366 then
    raise exception '対象期間を確認してください';
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(d) order by d.day),'[]'::jsonb) from (
    select a.business_date as day, a.reported, a.breakdown, a.sales, a.guests, a.cost,
           a.costs, a.slots, a.pending,
           (select coalesce(sum(o.total),0) from public.orders o where o.store_id=a.store_id
            and o.business_date=a.business_date and o.payment_status='paid' and o.status<>'cancelled') as pos_sales
    from public.sales_book_days a
    where a.store_id=p_store and a.business_date between p_from and p_to
  ) d);
end;
$$;
revoke all on function public.read_sales_book(bigint,date,date) from public, anon;
grant execute on function public.read_sales_book(bigint,date,date) to authenticated;
