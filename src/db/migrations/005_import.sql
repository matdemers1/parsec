-- P-6: uploads, import drafts and generic materials (PARSEC-REQ-022, PARSEC-REQ-024, PARSEC-T-6.2..6.5).

-- A file in a project's source folder (PROJECTS_DIR/<id>/source/<path>). The same bytes twice is one file.
create table project_files (
  id bigserial primary key,
  project_id int not null references projects (id) on delete cascade,
  path text not null,
  sha256 text not null,
  size bigint not null,
  uploaded_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (project_id, path),
  unique (project_id, sha256)
);

-- A resumable upload: chunks append to PROJECTS_DIR/<id>/incoming/<id>.part until `received` = `size`.
create table uploads (
  id uuid primary key default gen_random_uuid(),
  project_id int not null references projects (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  name text not null,
  size bigint not null,
  sha256 text,
  received bigint not null default 0,
  status text not null default 'uploading' check (status in ('uploading', 'complete', 'abandoned')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index uploads_resume on uploads (project_id, user_id, name, size) where status = 'uploading';

-- An import being reviewed: the part list an importer read, as the user edits it, until it's committed.
create table imports (
  id bigserial primary key,
  project_id int not null references projects (id) on delete cascade,
  user_id uuid references users (id) on delete set null,
  importer text not null,
  status text not null default 'draft' check (status in ('draft', 'committed', 'discarded')),
  rows jsonb not null default '[]',
  warnings jsonb not null default '[]',
  created_at timestamptz not null default now(),
  committed_at timestamptz
);

-- Generic parts: a display name and the filament they print in (the v1 build maps LEGO colours instead).
alter table parts add column name text not null default '';
alter table parts add column filament_code text references filaments (code);

-- A part still under review in an import: sliced, never planned, until the import is committed.
alter table parts add column import_id bigint references imports (id) on delete cascade;
create index parts_draft on parts (import_id) where import_id is not null;
