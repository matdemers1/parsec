-- P-6: slices per printer model, sliced on Nebula through a job queue (PARSEC-REQ-023, PARSEC-T-6.1).

-- Which printer model's profile a slice was made with ('' = the v1 seed data, sliced on the Mac, used for any printer).
alter table part_slices add column model text not null default '';
alter table part_slices drop constraint part_slices_pkey;
alter table part_slices add primary key (project_id, elem, model, scale, preset);

create table slice_jobs (
  id bigserial primary key,
  project_id int not null references projects (id) on delete cascade,
  elem text not null,
  model text not null,
  scale numeric(4, 2) not null,
  preset text not null check (preset in ('strength', 'standard')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts int not null default 0,
  error text,
  -- A failed attempt waits until then before the next.
  not_before timestamptz not null default now(),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  foreign key (project_id, elem) references parts (project_id, elem) on delete cascade
);
-- One live job per slice.
create unique index slice_jobs_live on slice_jobs (project_id, elem, model, scale, preset) where status in ('queued', 'running');
create index slice_jobs_next on slice_jobs (status, not_before, id);
