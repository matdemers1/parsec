-- Work that leaves the web process (PARSEC-T-25.3). On hosted, a worker container reads imports and re-plans projects,
-- so a big 3MF or a big nesting run never stalls the server's event loop. The web inserts a row and waits for it (up to
-- 90 s, then the page polls it); the worker claims rows, keeps a lease while it works, and writes back the result or
-- the error. A job whose worker died is picked up once more, then marked failed. Self-hosted runs everything in one
-- process and doesn't use this table.
create table work_jobs (
  id bigserial primary key,
  kind text not null check (kind in ('import', 'replan')),
  project_id int references projects (id) on delete cascade,
  user_id uuid references users (id) on delete set null,
  input jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  result jsonb,
  error jsonb,
  attempts int not null default 0,
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index work_jobs_waiting on work_jobs (id) where status in ('queued', 'running');
