-- Run-out prints (PARSEC-T-14.3): small, useful models kept on a list to finish a nearly empty spool before it comes
-- out of the AMS. Each material gets one hidden project per owner (runout) holding the models as qty-0 parts; printing
-- one adds a piece in the spool's filament and pins its plate to the front of that printer's queue.
alter table projects add column runout boolean not null default false;

create table runout_items (
  id serial primary key,
  owner_id uuid not null references users (id) on delete cascade,
  title text not null,
  file text not null,
  created_at timestamptz not null default now()
);
create index runout_items_owner on runout_items (owner_id);

-- Where each item lives in each material's run-out project: the import that brought it in, and its parts with the
-- pieces one print of it makes.
create table runout_templates (
  item_id int not null references runout_items (id) on delete cascade,
  project_id int not null references projects (id) on delete cascade,
  import_id bigint references imports (id) on delete set null,
  parts jsonb not null,
  primary key (item_id, project_id)
);
