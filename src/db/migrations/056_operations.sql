-- P-36: running it yourself. Maintenance mode, backups the admin can see and time, and daily sizes for growth.
alter table site_settings
  add column maintenance_on boolean not null default false,
  add column maintenance_message text not null default '',
  add column maintenance_since timestamptz,
  add column backup_every_hours int not null default 24 check (backup_every_hours between 1 and 168),
  add column backup_keep_days int not null default 30 check (backup_keep_days between 1 and 3650);

-- The backup service writes these; "Back up now" in Admin adds one as 'requested'.
create table backup_runs (
  id bigserial primary key,
  status text not null check (status in ('requested', 'running', 'ok', 'failed')),
  requested_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  -- restic's snapshot, for an encrypted backup with the files in it; null for a plain database dump.
  snapshot text,
  file text,
  bytes bigint,
  added_bytes bigint,
  error text
);
create index backup_runs_at on backup_runs (created_at desc);
-- The backup service says it's alive, so Admin can tell "not due yet" from "not running".
create table service_beats (
  service text primary key,
  at timestamptz not null default now(),
  detail jsonb not null default '{}'
);

create table health_samples (
  day date primary key,
  db_bytes bigint not null,
  disk_free bigint,
  disk_total bigint
);
