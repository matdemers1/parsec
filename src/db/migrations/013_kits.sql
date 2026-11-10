-- P-10: kits (PARSEC-REQ-031, PARSEC-T-10.5). A kit is one container's worth of library files: each with how many a
-- container needs and its colour role, plus the hardware to buy. Made from a recipe (and its choices, so it can be
-- rebuilt) or put together by hand.

-- Filament per colour role ('body', 'dark', 'accent'), PLA Basic codes. Empty: the profile's defaults.
alter table libraries add column colours jsonb not null default '{}';

create table kits (
  id serial primary key,
  library_id int not null references libraries (id) on delete cascade,
  owner_id uuid not null references users (id) on delete cascade,
  name text not null,
  recipe text,
  options jsonb,
  notes text not null default '',
  -- What the recipe couldn't be sure of, for the owner to confirm.
  checks jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index kits_library on kits (library_id);

create table kit_items (
  kit_id int not null references kits (id) on delete cascade,
  file_id int not null references library_files (id) on delete cascade,
  qty int not null check (qty > 0),
  role text not null default 'body' check (role in ('body', 'dark', 'accent')),
  primary key (kit_id, file_id)
);

create table kit_hardware (
  kit_id int not null references kits (id) on delete cascade,
  item text not null,
  qty int not null check (qty > 0),
  primary key (kit_id, item)
);
