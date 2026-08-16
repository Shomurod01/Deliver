-- ============================================================
-- Delivery Calculator — database schema
-- Run this once in the Supabase SQL editor.
-- ============================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------
-- Reference tables
-- ------------------------------------------------------------

create table if not exists restaurants (
  id                  text primary key,
  name                text not null,
  timezone            text not null default 'Europe/Warsaw',
  -- Orders placed before this hour count as the previous business day.
  -- 4 means "an order at 01:30 belongs to yesterday".
  business_day_cutoff smallint not null default 4,
  currency            char(3) not null default 'PLN',
  sort_order          smallint not null default 0,
  created_at          timestamptz not null default now()
);

create table if not exists platforms (
  code       text primary key,
  name       text not null,
  color      text not null default '#666C72',
  sort_order smallint not null default 0
);

-- Which platforms each restaurant sells on, and what each one takes.
create table if not exists restaurant_platforms (
  restaurant_id  text not null references restaurants(id) on delete cascade,
  platform_code  text not null references platforms(code) on delete cascade,
  enabled        boolean not null default true,
  commission_pct numeric(5,2) not null default 0,
  primary key (restaurant_id, platform_code)
);

-- Restimo sends its own channel names. Never write them straight into
-- orders.platform — translate here, so a rename is a one-row change.
create table if not exists channel_map (
  restimo_channel text primary key,
  platform_code   text not null references platforms(code) on delete cascade
);

-- Maps a Restimo venue/location id onto one of your restaurants.
create table if not exists restimo_venues (
  restimo_venue_id text primary key,
  restaurant_id    text not null references restaurants(id) on delete cascade
);

-- ------------------------------------------------------------
-- Orders — one row per order, never pre-summed
-- ------------------------------------------------------------

create table if not exists orders (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  text not null references restaurants(id) on delete cascade,
  platform       text not null references platforms(code),
  external_id    text not null,
  source         text not null default 'manual' check (source in ('manual','restimo')),
  status         text not null default 'delivered',
  gross_amount   numeric(10,2) not null,
  delivery_fee   numeric(10,2) not null default 0,
  service_fee    numeric(10,2) not null default 0,
  tip            numeric(10,2) not null default 0,
  discount       numeric(10,2) not null default 0,
  currency       char(3) not null default 'PLN',
  placed_at      timestamptz not null default now(),
  business_date  date not null,
  note           text,
  raw            jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  -- The line that stops a retried webhook from double-counting revenue.
  constraint orders_unique_external unique (restaurant_id, platform, external_id)
);

create index if not exists orders_day_idx  on orders (restaurant_id, business_date);
create index if not exists orders_date_idx on orders (business_date);

-- Statuses that must not be counted in any total.
create or replace function is_void_status(s text) returns boolean
language sql immutable as $$
  select lower(s) in ('cancelled','canceled','rejected','refunded','failed','void')
$$;

-- ------------------------------------------------------------
-- Business date: computed once, on write, in the venue's own timezone
-- ------------------------------------------------------------

create or replace function calc_business_date(ts timestamptz, tz text, cutoff smallint)
returns date language sql stable as $$
  select (((ts at time zone tz) - make_interval(hours => cutoff))::date)
$$;

create or replace function orders_set_business_date() returns trigger
language plpgsql as $$
declare
  v_tz     text;
  v_cutoff smallint;
begin
  select timezone, business_day_cutoff
    into v_tz, v_cutoff
    from restaurants where id = new.restaurant_id;

  new.business_date := calc_business_date(
    new.placed_at,
    coalesce(v_tz, 'Europe/Warsaw'),
    coalesce(v_cutoff, 4::smallint)
  );
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_orders_business_date on orders;
create trigger trg_orders_business_date
  before insert or update on orders
  for each row execute function orders_set_business_date();

-- ------------------------------------------------------------
-- Webhook audit log — every payload is kept, even ones we fail to parse
-- ------------------------------------------------------------

create table if not exists webhook_events (
  id            uuid primary key default gen_random_uuid(),
  received_at   timestamptz not null default now(),
  signature_ok  boolean,
  event_type    text,
  external_id   text,
  processed     boolean not null default false,
  error         text,
  payload       jsonb not null
);

create index if not exists webhook_events_recent_idx
  on webhook_events (received_at desc);

-- ------------------------------------------------------------
-- Views — every number the app shows is a query, not a stored total
-- ------------------------------------------------------------

create or replace view countable_orders with (security_invoker = on) as
  select * from orders where not is_void_status(status);

create or replace view daily_platform_totals with (security_invoker = on) as
  select
    o.restaurant_id,
    o.business_date,
    o.platform,
    count(*)::int                                   as order_count,
    sum(o.gross_amount)                             as gross,
    round(sum(o.gross_amount * (1 - coalesce(rp.commission_pct, 0) / 100)), 2)
                                                    as net_estimate,
    sum(o.tip)                                      as tips
  from countable_orders o
  left join restaurant_platforms rp
    on rp.restaurant_id = o.restaurant_id
   and rp.platform_code = o.platform
  group by o.restaurant_id, o.business_date, o.platform;

create or replace view daily_restaurant_totals with (security_invoker = on) as
  select
    restaurant_id,
    business_date,
    sum(order_count)::int as order_count,
    sum(gross)            as gross,
    sum(net_estimate)     as net_estimate
  from daily_platform_totals
  group by restaurant_id, business_date;

create or replace view daily_combined_totals with (security_invoker = on) as
  select
    business_date,
    sum(order_count)::int as order_count,
    sum(gross)            as gross,
    sum(net_estimate)     as net_estimate
  from daily_restaurant_totals
  group by business_date;

-- ------------------------------------------------------------
-- Row level security
-- Anyone signed in can read and write. Tighten later by adding a
-- user -> restaurant mapping and filtering on auth.uid().
-- ------------------------------------------------------------

alter table restaurants          enable row level security;
alter table platforms            enable row level security;
alter table restaurant_platforms enable row level security;
alter table channel_map          enable row level security;
alter table restimo_venues       enable row level security;
alter table orders               enable row level security;
alter table webhook_events       enable row level security;

drop policy if exists read_restaurants on restaurants;
create policy read_restaurants on restaurants
  for select to authenticated using (true);

drop policy if exists read_platforms on platforms;
create policy read_platforms on platforms
  for select to authenticated using (true);

drop policy if exists read_restaurant_platforms on restaurant_platforms;
create policy read_restaurant_platforms on restaurant_platforms
  for select to authenticated using (true);

drop policy if exists read_orders on orders;
create policy read_orders on orders
  for select to authenticated using (true);

-- Staff may only add and remove orders they typed in themselves.
-- Orders that arrived from Restimo are read-only in the app.
drop policy if exists insert_manual_orders on orders;
create policy insert_manual_orders on orders
  for insert to authenticated with check (source = 'manual');

drop policy if exists update_manual_orders on orders;
create policy update_manual_orders on orders
  for update to authenticated using (source = 'manual') with check (source = 'manual');

drop policy if exists delete_manual_orders on orders;
create policy delete_manual_orders on orders
  for delete to authenticated using (source = 'manual');

-- RLS chooses which rows are visible; GRANT decides whether the role may
-- touch the table at all. Both are required.
grant select on restaurants, platforms, restaurant_platforms to authenticated;
grant select, insert, update, delete on orders to authenticated;
grant select on countable_orders, daily_platform_totals,
                daily_restaurant_totals, daily_combined_totals to authenticated;

-- ------------------------------------------------------------
-- Realtime — lets an open screen update itself the moment an order lands
-- ------------------------------------------------------------

do $$
begin
  begin
    alter publication supabase_realtime add table orders;
  exception when others then null;
  end;
end $$;

-- ------------------------------------------------------------
-- Seed: your three restaurants and six platforms
-- Commission percentages below are placeholders — replace them with
-- the real rates from each contract.
-- ------------------------------------------------------------

insert into platforms (code, name, color, sort_order) values
  ('uber',   'Uber Eats', '#2B2B2B', 1),
  ('bolt',   'Bolt Food', '#34C266', 2),
  ('glovo',  'Glovo',     '#F5A623', 3),
  ('wolt',   'Wolt',      '#1BA0C4', 4),
  ('pyszne', 'Pyszne',    '#D8362C', 5),
  ('upmenu', 'UpMenu',    '#FF6B00', 6)
on conflict (code) do update
  set name = excluded.name, color = excluded.color, sort_order = excluded.sort_order;

insert into restaurants (id, name, sort_order) values
  ('grill_and_roll',  'Grill and Roll',  1),
  ('liban_shawarma',  'Liban Shawarma',  2),
  ('lawa',            'Lawa',            3)
on conflict (id) do update set name = excluded.name;

insert into restaurant_platforms (restaurant_id, platform_code, commission_pct) values
  ('grill_and_roll', 'uber',   30.00),
  ('grill_and_roll', 'bolt',   25.00),
  ('grill_and_roll', 'glovo',  30.00),
  ('grill_and_roll', 'wolt',   30.00),
  ('grill_and_roll', 'pyszne', 30.00),
  ('grill_and_roll', 'upmenu',  0.00),
  ('liban_shawarma', 'uber',   30.00),
  ('liban_shawarma', 'bolt',   25.00),
  ('liban_shawarma', 'glovo',  30.00),
  ('lawa',           'uber',   30.00),
  ('lawa',           'bolt',   25.00)
on conflict (restaurant_id, platform_code) do nothing;

-- Guesses at Restimo's channel names. Fix these the first time a real
-- webhook lands — webhook_events.payload will show you the true values.
insert into channel_map (restimo_channel, platform_code) values
  ('UBER_EATS', 'uber'),   ('uber_eats', 'uber'),   ('ubereats', 'uber'),
  ('BOLT_FOOD', 'bolt'),   ('bolt_food', 'bolt'),   ('bolt', 'bolt'),
  ('GLOVO', 'glovo'),      ('glovo', 'glovo'),
  ('WOLT', 'wolt'),        ('wolt', 'wolt'),
  ('PYSZNE', 'pyszne'),    ('pyszne_pl', 'pyszne'), ('takeaway', 'pyszne'),
  ('UPMENU', 'upmenu'),    ('upmenu', 'upmenu')
on conflict (restimo_channel) do nothing;
