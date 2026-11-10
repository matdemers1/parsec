-- P-2: filament stock and the public timeline. P-3: booklet steps for the assembly tracker.

-- Stock is derived: the latest count, plus spools added since, minus the grams of plates finished since.
create table stock_moves (
  id bigserial primary key,
  at timestamptz not null default now(),
  code text not null references filaments (code),
  kind text not null check (kind in ('count', 'add')),
  grams double precision not null,
  note text not null default '',
  user_id uuid
);
create index stock_moves_code on stock_moves (code, at);

create table posts (
  id serial primary key,
  at timestamptz not null default now(),
  title text not null default '',
  body text not null default '',
  -- [{file, thumb, w, h}] under DATA_DIR/photos; resized, re-encoded, no EXIF or GPS.
  photos jsonb not null default '[]'
);

-- 1379 steps from the booklet's own text (tools/booklet/steps.py). Pieces are glued (PLAN.md D15), so a step is
-- dry-fit first, then glued.
create table steps (
  step int primary key,
  page int not null,
  x double precision,
  y double precision,
  dryfit_at timestamptz,
  glued_at timestamptz
);
create index steps_page on steps (page);
