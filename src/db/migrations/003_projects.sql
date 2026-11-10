-- P-5: many projects, members and invites, printers as data (PARSEC-REQ-019, PARSEC-REQ-020, PARSEC-REQ-021).
-- The v1 build becomes project 1 with every row it had; nothing it computes changes.

-- ---------- users: the first one is the admin ----------

alter table users add column is_admin boolean not null default false;
alter table users add column can_create_projects boolean not null default false;
-- Per-user cap on uploaded files across the projects they own (PARSEC-T-5.5). 10 GiB.
alter table users add column quota_bytes bigint not null default 10737418240;
-- v1 had exactly one account: the owner.
update users set is_admin = true, can_create_projects = true;

-- ---------- projects ----------

create table projects (
  id serial primary key,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{0,47}$'),
  name text not null,
  -- 'falcon': the v1 build, with its booklet, Print Order.md and LEGO colour mapping. 'generic': everything else.
  kind text not null default 'generic' check (kind in ('falcon', 'generic')),
  -- Anyone can see a public project's progress page; a private one is members only.
  public boolean not null default false,
  -- Scale, planner knobs and so on; saved keys beat the defaults in src/domain/settings.ts.
  settings jsonb not null default '{}',
  created_at timestamptz not null default now()
);

insert into projects (id, slug, name, kind, public, settings)
select 1, 'freighter', 'Light freighter chandelier', 'falcon', true,
  coalesce((select jsonb_object_agg(key, value) from settings where key <> 'beds'), '{}');
select setval('projects_id_seq', 1);

create table project_members (
  project_id int not null references projects (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  role text not null check (role in ('owner', 'edit', 'view')),
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index project_members_user on project_members (user_id);
insert into project_members (project_id, user_id, role) select 1, id, 'owner' from users;

-- An invite link: to a project with a role, and/or the right to create projects. Only the hash is stored.
create table invites (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  created_by uuid not null references users (id) on delete cascade,
  project_id int references projects (id) on delete cascade,
  role text check (role in ('edit', 'view')),
  can_create_projects boolean not null default false,
  note text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references users (id) on delete set null,
  check ((project_id is null) = (role is null)),
  check (project_id is not null or can_create_projects)
);

-- ---------- printers ----------

-- A user's printer, made from a Bambu Studio profile in seed/printer-library.json (`model` is its key).
create table printers (
  id serial primary key,
  owner_id uuid references users (id) on delete cascade,
  -- Short label used in plate names and 3MF filenames, e.g. 'x1c' -> parsec-X1C-0042-black.3mf.
  code text not null check (code ~ '^[a-z0-9][a-z0-9-]{0,15}$'),
  name text not null,
  model text not null,
  bed_x double precision not null,
  bed_y double precision not null,
  bed_z double precision not null,
  -- Areas Bambu Studio won't print on: [{x, y, w, h}] in plate mm.
  exclude jsonb not null default '[]',
  nozzle double precision not null default 0.4,
  created_at timestamptz not null default now(),
  unique (owner_id, code)
);

-- The X1C and H2S, with the beds v1 kept in settings (if the owner ever changed them).
insert into printers (id, owner_id, code, name, model, bed_x, bed_y, bed_z, exclude)
select 1, (select id from users order by created_at limit 1), 'x1c', coalesce(b->>'name', 'X1 Carbon'), 'x1c',
  coalesce((b->>'x')::float, 256), coalesce((b->>'y')::float, 256), coalesce((b->>'z')::float, 250), '[{"x": 0, "y": 0, "w": 18, "h": 28}]'
from (select (select value->'x1c' from settings where key = 'beds') as b) s;
insert into printers (id, owner_id, code, name, model, bed_x, bed_y, bed_z)
select 2, (select id from users order by created_at limit 1), 'h2s', coalesce(b->>'name', 'H2S'), 'h2s',
  coalesce((b->>'x')::float, 340), coalesce((b->>'y')::float, 320), coalesce((b->>'z')::float, 340)
from (select (select value->'h2s' from settings where key = 'beds') as b) s;
select setval('printers_id_seq', 2);

-- Which printers a project prints on, in queue order.
create table project_printers (
  project_id int not null references projects (id) on delete cascade,
  printer_id int not null references printers (id) on delete cascade,
  position int not null default 0,
  primary key (project_id, printer_id)
);
insert into project_printers (project_id, printer_id, position) values (1, 1, 0), (1, 2, 1);

drop table settings;

-- ---------- project_id on every domain table ----------

alter table parts add column project_id int not null default 1 references projects (id) on delete cascade;
alter table unprintable_parts add column project_id int not null default 1 references projects (id) on delete cascade;
alter table part_slices add column project_id int not null default 1;
alter table colour_map add column project_id int not null default 1 references projects (id) on delete cascade;
alter table plates add column project_id int not null default 1 references projects (id) on delete cascade;
alter table plate_items add column project_id int not null default 1;
alter table stock_moves add column project_id int not null default 1 references projects (id) on delete cascade;
alter table posts add column project_id int not null default 1 references projects (id) on delete cascade;
alter table steps add column project_id int not null default 1 references projects (id) on delete cascade;
-- Auth events (password, TOTP) belong to no project.
alter table events add column project_id int references projects (id) on delete cascade;
update events set project_id = 1 where action not in ('password_changed', 'totp_enrolled');

-- Element numbers are unique within a project, not across them.
alter table part_slices drop constraint part_slices_elem_fkey;
alter table plate_items drop constraint plate_items_elem_fkey;
alter table parts drop constraint parts_pkey;
alter table parts drop constraint parts_n_key;
alter table parts add primary key (project_id, elem);
alter table parts add unique (project_id, n);
alter table part_slices drop constraint part_slices_pkey;
alter table part_slices add primary key (project_id, elem, scale, preset);
alter table part_slices add foreign key (project_id, elem) references parts (project_id, elem) on delete cascade;
alter table plate_items add foreign key (project_id, elem) references parts (project_id, elem);
drop index plate_items_elem;
create index plate_items_elem on plate_items (project_id, elem);
alter table unprintable_parts drop constraint unprintable_parts_pkey;
alter table unprintable_parts add primary key (project_id, elem);
alter table colour_map drop constraint colour_map_pkey;
alter table colour_map add primary key (project_id, lego);
alter table steps drop constraint steps_pkey;
alter table steps add primary key (project_id, step);
drop index steps_page;
create index steps_page on steps (project_id, page);
drop index stock_moves_code;
create index stock_moves_code on stock_moves (project_id, code, at);
create index posts_project on posts (project_id, at);
create index events_project on events (project_id, id);

-- Plates print on a printer row, not on 'x1c' | 'h2s'.
alter table plates add column printer_id int references printers (id) on delete restrict;
update plates set printer_id = case printer when 'x1c' then 1 else 2 end;
alter table plates alter column printer_id set not null;
drop index plates_queue;
alter table plates drop column printer;
create index plates_queue on plates (project_id, printer_id, status, position);

-- From here on every insert names its project.
alter table parts alter column project_id drop default;
alter table unprintable_parts alter column project_id drop default;
alter table part_slices alter column project_id drop default;
alter table colour_map alter column project_id drop default;
alter table plates alter column project_id drop default;
alter table plate_items alter column project_id drop default;
alter table stock_moves alter column project_id drop default;
alter table posts alter column project_id drop default;
alter table steps alter column project_id drop default;
