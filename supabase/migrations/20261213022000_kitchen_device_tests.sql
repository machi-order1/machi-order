create table public.kitchen_device_tests (
  id uuid primary key,
  store_id bigint not null references public.stores(id),
  receiver_key uuid not null,
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  state text not null default 'waiting' check (state in ('waiting','sent','received','heard','silent','closed'))
);
create index kitchen_device_tests_expiry on public.kitchen_device_tests(expires_at);
alter table public.kitchen_device_tests enable row level security;
revoke all on public.kitchen_device_tests from public, anon, authenticated;
grant select, insert, update, delete on public.kitchen_device_tests to service_role;

-- Called only by kitchen-api after the store membership check.
create function public.kitchen_device_test(p_store bigint, p_id uuid, p_action text, p_receiver uuid default null)
returns jsonb language plpgsql set search_path = '' as $$
declare
  current_test public.kitchen_device_tests%rowtype;
  next_state text;
begin
  if p_action = 'start' and p_receiver is not null then
    delete from public.kitchen_device_tests where expires_at <= now();
    insert into public.kitchen_device_tests(id,store_id,receiver_key) values(p_id,p_store,p_receiver)
    on conflict (id) do nothing;
  end if;
  select * into current_test from public.kitchen_device_tests
    where id=p_id and store_id=p_store and expires_at>now()
    and (p_action in ('status','send') or receiver_key=p_receiver)
    for update;
  if not found then return jsonb_build_object('state','expired'); end if;
  next_state := case
    when p_action='send' and current_test.state='waiting' then 'sent'
    when p_action='receive' and current_test.state='sent' then 'received'
    when p_action in ('heard','silent') and current_test.state='received' then p_action
    when p_action='close' and current_test.state in ('waiting','sent','received') then 'closed'
    else current_test.state end;
  if current_test.state<>next_state then
    update public.kitchen_device_tests set state=next_state where id=p_id;
  end if;
  return jsonb_build_object('state',next_state,'expires_at',current_test.expires_at);
end $$;
revoke all on function public.kitchen_device_test(bigint,uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.kitchen_device_test(bigint,uuid,text,uuid) to service_role;
