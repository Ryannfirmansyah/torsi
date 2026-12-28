-- Torsi schema. Rules that must never be broken live here as constraints,
-- so a bug in the application cannot leave the plant's records inconsistent.

create table users (
  id            integer generated always as identity primary key,
  name          text not null,
  email         text not null unique,
  role          text not null check (role in ('admin', 'planner', 'technician')),
  password_hash text not null,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

create table sessions (
  token_hash text primary key,
  user_id    integer not null references users (id) on delete cascade,
  expires_at timestamptz not null
);
create index sessions_user on sessions (user_id);

create table areas (
  id   integer generated always as identity primary key,
  name text not null unique
);

create table assets (
  id           integer generated always as identity primary key,
  code         text not null unique,
  name         text not null,
  area_id      integer not null references areas (id),
  category     text not null,
  criticality  text not null check (criticality in ('A', 'B', 'C')),
  status       text not null check (status in ('running', 'standby', 'down', 'retired')),
  manufacturer text not null default '',
  model        text not null default '',
  serial_no    text not null default '',
  installed_on date not null,
  has_meter    boolean not null default false,
  notes        text not null default '',
  -- A spare machine goes back to standby after a repair.
  was_standby  boolean not null default false,
  -- Its figures stop counting here.
  retired_at   timestamptz check ((retired_at is not null) = (status = 'retired'))
);

create table meter_readings (
  id        integer generated always as identity primary key,
  asset_id  integer not null references assets (id),
  hours     integer not null check (hours >= 0),
  read_at   timestamptz not null default now(),
  user_id   integer references users (id),
  -- Set when the reading turned out to be a mistake. It stays in the records but no longer counts.
  voided_by integer references users (id)
);
create index meter_readings_latest on meter_readings (asset_id, read_at desc, id desc) where voided_by is null;

create table plans (
  id              integer generated always as identity primary key,
  asset_id        integer not null references assets (id),
  title           text not null,
  trigger         text not null check (trigger in ('calendar', 'meter')),
  interval_days   integer check (interval_days > 0),
  interval_hours  integer check (interval_hours > 0),
  lead_days       integer not null default 7 check (lead_days >= 0),
  est_minutes     integer not null check (est_minutes > 0),
  last_done_on    date not null,
  last_done_hours integer check (last_done_hours >= 0),
  -- The work order that set the two values above, or null when a person typed them.
  last_order_id   integer,
  -- A cancelled service moves the schedule on without pretending that it was done.
  skipped_on      date,
  skipped_hours   integer,
  active          boolean not null default true,
  tasks           text[] not null,
  check (
    (trigger = 'calendar' and interval_days is not null)
    or (trigger = 'meter' and interval_hours is not null and last_done_hours is not null)
  )
);
create index plans_asset on plans (asset_id);

create table work_orders (
  id            integer generated always as identity primary key,
  asset_id      integer not null references assets (id),
  plan_id       integer references plans (id),
  type          text not null check (type in ('corrective', 'preventive')),
  priority      text not null check (priority in ('urgent', 'high', 'normal', 'low')),
  status        text not null check (status in
                  ('open', 'assigned', 'in_progress', 'waiting_parts', 'completed', 'verified', 'cancelled')),
  title         text not null,
  description   text not null default '',
  requested_by  integer references users (id),
  assigned_to   integer references users (id),
  completed_by  integer references users (id),
  verified_by   integer references users (id),
  due_on        date,
  created_at    timestamptz not null default now(),
  started_at    timestamptz,
  completed_at  timestamptz,
  verified_at   timestamptz,
  stopped_at    timestamptz,
  restored_at   timestamptz,
  cause         text check (cause in
                  ('wear', 'lubrication', 'electrical', 'contamination', 'misalignment', 'operation', 'other')),
  resolution    text not null default '',
  labor_minutes integer check (labor_minutes > 0),
  -- The plan's previous service, kept so that reopening this order can put it back.
  prev_done_on    date,
  prev_done_hours integer,
  check ((type = 'preventive') = (plan_id is not null)),
  check (restored_at is null or stopped_at is not null),
  check (restored_at >= stopped_at),
  check (status not in ('completed', 'verified') or completed_at is not null),
  -- A second person signs off the work.
  check (verified_by is null or verified_by <> completed_by)
);
alter table plans add foreign key (last_order_id) references work_orders (id);
create index work_orders_asset on work_orders (asset_id, created_at desc);
create index work_orders_status on work_orders (status, due_on);
-- One unfinished work order per plan. This is what makes generation safe to run twice.
create unique index work_orders_one_active_per_plan on work_orders (plan_id)
  where status in ('open', 'assigned', 'in_progress', 'waiting_parts');

create table work_order_tasks (
  id            integer generated always as identity primary key,
  work_order_id integer not null references work_orders (id) on delete cascade,
  position      integer not null,
  label         text not null,
  result        text check (result in ('ok', 'issue', 'skipped')),
  note          text not null default '',
  done_by       integer references users (id),
  done_at       timestamptz,
  unique (work_order_id, position)
);

create table work_order_events (
  id            integer generated always as identity primary key,
  work_order_id integer not null references work_orders (id) on delete cascade,
  user_id       integer references users (id),
  kind          text not null,
  message       text not null,
  at            timestamptz not null default now()
);
create index work_order_events_order on work_order_events (work_order_id, id);

create table parts (
  id        integer generated always as identity primary key,
  sku       text not null unique,
  name      text not null,
  unit      text not null,
  stock     integer not null default 0 check (stock >= 0),
  min_stock integer not null default 0 check (min_stock >= 0),
  unit_cost integer not null default 0 check (unit_cost >= 0),
  bin       text not null default ''
);

-- Every change of stock is one row, with the balance it left behind.
create table stock_movements (
  id            integer generated always as identity primary key,
  part_id       integer not null references parts (id),
  work_order_id integer references work_orders (id),
  user_id       integer references users (id),
  reason        text not null check (reason in ('receive', 'use', 'return', 'adjust')),
  delta         integer not null check (delta <> 0),
  balance       integer not null check (balance >= 0),
  unit_cost     integer not null default 0,
  note          text not null default '',
  at            timestamptz not null default now(),
  check (reason not in ('use', 'return') or work_order_id is not null)
);
create index stock_movements_part on stock_movements (part_id, id desc);
create index stock_movements_work_order on stock_movements (work_order_id);
