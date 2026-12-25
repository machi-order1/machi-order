-- The shared store link grants permission to submit a request only.
create table public.staff_join_links (
  store_id bigint primary key references public.stores(id) on delete cascade,
  invite_key uuid not null unique default gen_random_uuid()
);
create table public.staff_join_requests (
  id uuid primary key default gen_random_uuid(),
  store_id bigint not null references public.stores(id) on delete cascade,
  display_name text not null,
  email text not null,
  created_at timestamptz not null default now(),
  sending_for bigint references public.staff_roster(id) on delete cascade,
  unique(sending_for)
);
create index staff_join_requests_store_time on public.staff_join_requests(store_id,created_at);
alter table public.staff_join_links enable row level security;
alter table public.staff_join_requests enable row level security;
revoke all on public.staff_join_links,public.staff_join_requests from public,anon,authenticated;
grant select on public.staff_join_links to service_role;
grant select,delete,update(sending_for) on public.staff_join_requests to service_role;

create function public.request_staff_phone_join(p_link uuid,p_name text,p_email text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  target bigint;
  ticket uuid;
  name_input text := btrim(p_name);
  email_input text := lower(btrim(p_email));
begin
  select store_id into target from public.staff_join_links where invite_key=p_link for update;
  if target is null then raise exception '登録リンクを確認してください'; end if;
  if name_input is null or length(name_input) not between 1 and 80 or name_input ~ '[[:cntrl:]]'
    or email_input is null or length(email_input)>254 or email_input !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    then raise exception '氏名とメールアドレスを確認してください'; end if;
  delete from public.staff_join_requests where created_at<now()-interval '7 days';
  -- Never return another applicant's ticket, even for identical inputs.
  if (select count(*) from public.staff_join_requests where store_id=target and created_at>now()-interval '1 day')>=200
    then raise exception '本日の受付上限です。店長に連絡してください'; end if;
  insert into public.staff_join_requests(store_id,display_name,email) values(target,name_input,email_input) returning id into ticket;
  return ticket;
end $$;
revoke all on function public.request_staff_phone_join(uuid,text,text) from public;
grant execute on function public.request_staff_phone_join(uuid,text,text) to anon,authenticated;

select cron.schedule('expire-staff-phone-requests','17 18 * * *',
  $$delete from public.staff_join_requests where created_at<now()-interval '7 days'$$);
