-- P-10: printing kits into a project (PARSEC-T-10.3). A kit's files become the project's parts, still read from the
-- library (never copied), printed exactly as modelled, with supports where the file says so.

alter table parts add column library_file_id int references library_files (id) on delete set null;
-- Printed only on the side it was modelled on (purchased files come oriented for printing).
alter table parts add column fixed_down boolean not null default false;
-- Print with supports (the 3MF turns them on for this object).
alter table parts add column supports boolean not null default false;

-- Each file's top-down outline as modelled, 1:1, worked out by the indexer (the live app never reads big meshes).
alter table library_files add column footprint jsonb;

-- "Print N of this kit": what was added, and the hardware it needs, for the project's shopping list.
create table kit_prints (
  id serial primary key,
  project_id int not null references projects (id) on delete cascade,
  kit_id int references kits (id) on delete set null,
  name text not null,
  count int not null check (count > 0),
  hardware jsonb not null default '[]',
  sections int[] not null default '{}',
  user_id uuid references users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index kit_prints_project on kit_prints (project_id);
