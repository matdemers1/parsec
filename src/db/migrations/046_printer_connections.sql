-- PARSEC-T-21.4 (numbered 046: 045 is T-18.6's password resets): a printer is watched over the LAN, through Bambu's cloud, or not at all.
-- `connection` is the one switch. LAN settings stay in printer_lan and cloud ones in printer_cloud, so switching back
-- is instant; printer_lan.enabled is kept equal to (connection = 'lan') so the LAN-only features keep their checks.
alter table printers add column connection text not null default 'none' check (connection in ('none', 'lan', 'cloud'));
update printers p set connection = 'lan' from printer_lan l where l.printer_id = p.id and l.enabled;

-- A printer on someone's Bambu account. Bambu's LAN access code is never kept here.
create table printer_cloud (
  printer_id int primary key references printers (id) on delete cascade,
  bambu_account_id int not null references bambu_accounts (id) on delete cascade,
  serial text not null,
  -- What Bambu calls it, and its model code and product name (N2S / "A1").
  device_name text,
  model_code text,
  product_name text,
  online boolean,
  attached_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bambu_account_id, serial)
);

-- Jobs back-filled from Bambu's print history (every 10 minutes), joined to the watcher's by Bambu's task id.
alter table printer_jobs drop constraint printer_jobs_source_check;
alter table printer_jobs add constraint printer_jobs_source_check check (source in ('watcher', 'timelapse', 'card', 'manual', 'cloud'));
alter table printer_jobs add column cloud jsonb;
create index printer_jobs_task on printer_jobs (printer_id, task_id) where task_id is not null;

alter table bambu_accounts add column tasks_synced_at timestamptz;
