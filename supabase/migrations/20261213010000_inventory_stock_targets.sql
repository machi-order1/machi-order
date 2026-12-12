-- The item catalogue is shared. Minimum quantities and who replenishes an item belong to each store.
create table public.inventory_stock_targets (
  store_id bigint not null references public.stores(id),
  inventory_item_id bigint not null references public.inventory_items(id),
  unit text not null,
  minimum_quantity numeric(12,3) check (minimum_quantity >= 0),
  action_group text not null check (action_group in ('shopping','order','prep','icoi')),
  note text not null default '' check (length(note) <= 160),
  primary key (store_id, inventory_item_id)
);
alter table public.inventory_stock_targets enable row level security;
revoke all on public.inventory_stock_targets from public, anon, authenticated;
grant select, insert, update on public.inventory_stock_targets to service_role;

-- Shirakibaru stock sheets: current quantity plus the displayed shortfall.
-- Only matched items and units are configured. No counts or movements are created.
insert into public.inventory_stock_targets (store_id, inventory_item_id, unit, minimum_quantity, action_group, note)
select s.id, i.id, i.unit, t.minimum, t.action_group, t.note
from (values
  ('青ネギ（カット済）','容器',1.5,'prep',''),
  ('青ネギ（未仕込み）','束',4,'shopping',''),
  ('白ネギ（カット済）','容器',1,'prep',''),
  ('高菜（カット・炒め済）','容器',3,'prep','火・木・土カット'),
  ('高菜漬け（未仕込み）','袋',2,'shopping',''),
  ('半熟卵','個',14,'prep',''),
  ('生卵','個',30,'order','1段45個'),
  ('木耳（水戻し済）','容器',2,'prep',''),
  ('ごはん小分け','個',8,'prep',''),
  ('チャーシュー丼（仕込み済）','容器',1,'prep','解凍'),
  ('冷凍チャーシュー丼','袋',2,'icoi',''),
  ('ダシ','容器',null,'icoi',''),
  ('博多油','容器',null,'icoi',''),
  ('チャーシュー丼タレ','容器',null,'icoi',''),
  ('エビ油','容器',1.5,'icoi',''),
  ('ラー油','容器',0.5,'icoi',''),
  ('餃子のタレ','容器',0.5,'icoi',''),
  ('麺','玉',40,'order','')
) as t(name, unit, minimum, action_group, note)
join public.stores s on s.id = 2 and s.name like '%白木原%'
join public.brands b on b.id = s.brand_id
join public.inventory_items i on i.company_id = b.company_id and i.name = t.name and i.unit = t.unit and i.active
on conflict (store_id, inventory_item_id) do nothing;
