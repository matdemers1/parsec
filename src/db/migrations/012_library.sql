-- P-10: purchased model libraries (PARSEC-REQ-030). A library is a folder of someone's files under LIBRARY_DIR,
-- indexed once: each file's place in the system (kind, family, depth, height, part), flags, and its measured size.
-- Who can see it: its owner, and members of any project that uses it. Never the public.

create table libraries (
  id serial primary key,
  owner_id uuid not null references users (id) on delete cascade,
  slug text not null unique,
  name text not null,
  -- Folder name under LIBRARY_DIR.
  dir text not null,
  -- How names are read (e.g. 'vault-ussa'); '' = no parser, files are listed by folder only.
  profile text not null default '',
  -- Where it came from and on what terms, shown with the files.
  source text not null default '',
  indexed_at timestamptz,
  created_at timestamptz not null default now()
);

create table library_files (
  id serial primary key,
  library_id int not null references libraries (id) on delete cascade,
  path text not null,
  -- 'stl' or 'doc' (manuals, naming charts).
  type text not null,
  title text not null,
  -- What the profile reads from the path; null where it doesn't apply.
  kind text,
  family text,
  depth int,
  height text,
  part text,
  variant text,
  supports boolean not null default false,
  tpu boolean not null default false,
  bytes bigint not null,
  tris int,
  size_x double precision,
  size_y double precision,
  size_z double precision,
  vol_mm3 double precision,
  -- Separate pieces in the file (springs, hinges and rods come in sets); counted for smaller files only.
  bodies int,
  mtime timestamptz,
  unique (library_id, path)
);
create index library_files_facets on library_files (library_id, kind, family, depth);

create table project_libraries (
  project_id int not null references projects (id) on delete cascade,
  library_id int not null references libraries (id) on delete cascade,
  primary key (project_id, library_id)
);
