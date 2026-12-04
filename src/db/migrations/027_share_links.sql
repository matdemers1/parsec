-- Drop-off links (PARSEC-REQ-032): a standing, revocable link someone without an account (the owner's dad, whose
-- printer is smaller) uses to send STL/3MF files into one project. Their files are imported straight into the queue,
-- and the same link shows them what has printed so far.

-- The token is kept twice: hashed to look it up, and sealed with PARSEC_SECRET_KEY so the owner can copy the link
-- again later (unlike an invite, it's meant to be reused).
create table share_links (
  id serial primary key,
  project_id int not null references projects (id) on delete cascade,
  created_by uuid not null references users (id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  token_sealed text not null,
  -- What one link may send in all, on top of the owner's own storage quota.
  max_bytes bigint not null default 10737418240,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index share_links_project on share_links (project_id);

-- Uploads made through a link: charged to the link's maker, kept apart so a link can only import its own files.
alter table uploads add column share_link_id int references share_links (id) on delete set null;
-- Where a finished upload landed in the project's files (the same bytes already there count as that file).
alter table uploads add column path text;
create index uploads_share on uploads (share_link_id) where share_link_id is not null;

-- An import sent through a link, the files it read, and the sender's note.
alter table imports add column share_link_id int references share_links (id) on delete set null;
alter table imports add column paths text[] not null default '{}';
alter table imports add column note text not null default '';
create index imports_share on imports (share_link_id) where share_link_id is not null;

-- Which import a committed part came in with (import_id is cleared on commit), so a link can show its sender how
-- each of their files is printing.
alter table parts add column from_import bigint references imports (id) on delete set null;
create index parts_from_import on parts (from_import) where from_import is not null;
