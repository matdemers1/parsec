-- Parsec schema. Everything derived (fit, weights, progress) is computed from these rows, never stored twice.

create table settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- One row per part type from Print Order.md (669). Sizes and volume are 1:1, measured from the STL.
create table parts (
  elem text primary key,
  n int not null unique,              -- row number in the print order
  colour text not null,               -- LEGO colour name
  qty int not null,
  page int not null,                  -- print before this booklet page
  steps text,
  confidence text not null default '',  -- '', '⚠' or '⚠⚠'
  stl text not null,
  vol_mm3 double precision,
  size_x double precision,
  size_y double precision,
  size_z double precision,
  tris int,
  -- Which model direction rests on the bed (STLs are +Y up; '-y' = studs up).
  down text not null default '-y',
  -- Geometry features for the preset rule (PARSEC-T-1.2).
  features jsonb not null default '{}',
  preset_auto text not null default 'strength' check (preset_auto in ('strength', 'standard')),
  preset_rule text not null default '',
  preset_override text check (preset_override in ('strength', 'standard'))
);

-- Elements in the booklet inventory with no STL (Appendix C): listed, never queued.
create table unprintable_parts (
  elem text primary key
);

-- Sliced per-piece grams and seconds from data/slicing, by scale and preset.
create table part_slices (
  elem text not null references parts (elem) on delete cascade,
  scale numeric(4, 2) not null,
  preset text not null check (preset in ('strength', 'standard')),
  grams double precision not null,
  seconds double precision not null,
  primary key (elem, scale, preset)
);

-- Bambu PLA Basic palette, from Bambu Studio's filaments_color_codes.json.
create table filaments (
  code text primary key,              -- Bambu product code, e.g. 10101
  name text not null,
  hex text not null
);

-- LEGO colour -> filament. auto_code is the mapper's proposal; code is what plates use.
create table colour_map (
  lego text primary key,
  lego_hex text not null,
  auto_code text not null references filaments (code),
  code text not null references filaments (code),
  confirmed boolean not null default false
);

create table plates (
  id serial primary key,
  printer text not null check (printer in ('x1c', 'h2s')),
  filament_code text not null,
  lego_colours text[] not null,
  preset text not null check (preset in ('strength', 'standard')),
  status text not null default 'queued' check (status in ('queued', 'printing', 'done')),
  position double precision not null,  -- order within the printer's queue
  seq int not null,                    -- human plate number, stable per plan
  scale numeric(4, 2) not null,
  grams double precision not null,
  seconds double precision not null,
  min_page int not null,
  pieces int not null,
  layout jsonb not null,               -- [{elem, x, y, w, d, h, rot, orient}]
  fail_count int not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  done_at timestamptz
);
create index plates_queue on plates (printer, status, position);

create table plate_items (
  plate_id int not null references plates (id) on delete cascade,
  elem text not null references parts (elem),
  count int not null,
  primary key (plate_id, elem)
);
create index plate_items_elem on plate_items (elem);

-- Every change the owner makes; undo replays `before`.
create table events (
  id bigserial primary key,
  at timestamptz not null default now(),
  user_id uuid,
  action text not null,
  plate_id int,
  before jsonb,
  after jsonb,
  undone_at timestamptz
);

-- Auth, ported from Kurō (GL-001).
create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  display_name text not null default '',
  created_at timestamptz not null default now()
);

create table credentials (
  user_id uuid primary key references users (id) on delete cascade,
  password_hash text not null,
  password_updated_at timestamptz not null default now(),
  totp_secret text,
  totp_confirmed_at timestamptz,
  totp_last_step bigint
);

create table identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  iss text not null,
  sub text not null,
  claims jsonb not null default '{}',
  last_login_at timestamptz,
  unique (iss, sub)
);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  token_hash text not null unique,
  method text not null check (method in ('password', 'oidc')),
  ip text,
  user_agent text,
  id_token_sub text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create table auth_throttle (
  scope text not null check (scope in ('account', 'ip')),
  key text not null,
  failures int not null,
  next_allowed_at timestamptz not null,
  last_failure_at timestamptz not null,
  primary key (scope, key)
);
