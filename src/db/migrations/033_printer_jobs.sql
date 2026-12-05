-- Sending a plate to a printer (PARSEC-T-17.5): slicing, uploading and starting take a while, so each send is a row the
-- page follows. And the printer's job history, which LAN mode doesn't keep anywhere else: the watcher opens a row when
-- a job starts and closes it when the job finishes, fails or is stopped.
create table printer_sends (
  id bigserial primary key,
  printer_id int not null references printers (id) on delete cascade,
  plate_id int references plates (id) on delete set null,
  user_id uuid references users (id) on delete set null,
  status text not null check (status in ('slicing', 'uploading', 'starting', 'sent', 'failed')),
  error text,
  file text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index printer_sends_printer on printer_sends (printer_id, created_at desc);

create table printer_jobs (
  id bigserial primary key,
  printer_id int not null references printers (id) on delete cascade,
  name text not null,
  plate_id int references plates (id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  result text check (result in ('finished', 'failed', 'stopped', 'unknown')),
  print_error bigint
);
create index printer_jobs_printer on printer_jobs (printer_id, started_at desc);
