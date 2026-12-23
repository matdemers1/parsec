-- Looking after printers (PARSEC-T-40.3): times blocked out for maintenance, which the plan keeps clear, and cleans, to
-- count the hours printed since.
create table printer_blocks (
  id serial primary key,
  printer_id integer not null references printers (id) on delete cascade,
  from_at timestamptz not null,
  to_at timestamptz not null,
  note text not null default '',
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  check (to_at > from_at)
);
create index printer_blocks_when on printer_blocks (printer_id, to_at);

create table printer_cleans (
  id serial primary key,
  printer_id integer not null references printers (id) on delete cascade,
  at timestamptz not null default now(),
  note text not null default '',
  by_user uuid references users (id) on delete set null
);
create index printer_cleans_last on printer_cleans (printer_id, at desc);
