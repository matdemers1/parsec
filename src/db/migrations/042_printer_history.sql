-- Printer history and stats (PARSEC-P-20). Everything a watched printer says is kept: every message as it arrived
-- (files under the data dir), its readings over time (printer_samples), every change worth naming (printer_log), what
-- is on its storage card (printer_files, with copies of the print files and timelapses), and each job's details.

-- A file on a printer's storage card, as last listed. Print files and timelapses are copied into the data dir.
create table printer_files (
  id bigserial primary key,
  printer_id int not null references printers (id) on delete cascade,
  path text not null,
  kind text not null check (kind in ('print', 'timelapse', 'timelapse_thumb', 'recording', 'recording_thumb', 'other')),
  bytes bigint not null,
  -- The card's own time for the file (UTC; when it was written), to the second where the printer says.
  modified_at timestamptz,
  -- The time in the file's name (timelapses, recordings), turned into UTC with the printer's clock offset.
  named_at timestamptz,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  -- No longer on the card (deleted on the printer, or the card was formatted). The copy stays.
  gone_at timestamptz,
  -- Where the copy is, under the data dir, once taken.
  archived text,
  archived_at timestamptz,
  -- What a print file says about itself: slicer estimates, filaments, settings (PARSEC-T-20.3).
  meta jsonb,
  error text,
  unique (printer_id, path)
);
create index printer_files_kind on printer_files (printer_id, kind, modified_at);

-- How far the printer's clock (used in file names) is from UTC, in minutes, worked out from its card.
alter table printers add column clock_offset_min int;

-- Jobs: where each one came from, and everything known about it.
alter table printer_jobs
  add column source text not null default 'watcher' check (source in ('watcher', 'timelapse', 'card', 'manual')),
  add column task_id text,
  add column subtask_id text,
  add column gcode_file text,
  add column print_type text,
  add column file_id bigint references printer_files (id) on delete set null,
  add column timelapse_id bigint references printer_files (id) on delete set null,
  -- PREPARE → RUNNING: when the printer started laying plastic.
  add column running_at timestamptz,
  -- The printer's own remaining-time estimate when it began running, in minutes.
  add column first_remaining_min int,
  add column layers int,
  add column last_layer int,
  add column last_percent int,
  -- From the print file: the slicer's time and weight, filaments [{type, colour, grams, metres, tray}], cost.
  add column est_seconds int,
  add column est_grams real,
  add column filaments jsonb,
  add column cost real,
  -- Worked out when the job ends from its samples and log: prepare and pause time, temperatures, filament swaps,
  -- errors, AMS use, Wi-Fi (PARSEC-T-20.2).
  add column summary jsonb not null default '{}',
  -- Ends that weren't seen (a reconstructed job's end, from its timelapse or estimate).
  add column ended_inferred boolean not null default false;
create index printer_jobs_plate on printer_jobs (plate_id);
create index printer_jobs_started on printer_jobs (started_at);

-- Readings over time: every 10 s while printing, every minute otherwise, and on every change of state or stage.
create table printer_samples (
  printer_id int not null references printers (id) on delete cascade,
  at timestamptz not null,
  job_id bigint references printer_jobs (id) on delete set null,
  state text,
  stage int,
  percent smallint,
  remaining_min int,
  layer int,
  layers int,
  nozzle real,
  nozzle_target real,
  bed real,
  bed_target real,
  chamber real,
  chamber_target real,
  fan_part smallint,
  fan_aux smallint,
  fan_chamber smallint,
  fan_heatbreak smallint,
  speed_level smallint,
  speed_pct smallint,
  wifi_dbm smallint,
  -- The tray feeding the nozzle: ams*4 + slot, 254 external, 255 none.
  tray_now smallint,
  door_open boolean,
  -- [{id, level, humidity, temp, trays: [remain% or null]}]
  ams jsonb,
  primary key (printer_id, at)
);
create index printer_samples_at on printer_samples using brin (at);
create index printer_samples_job on printer_samples (job_id) where job_id is not null;

-- Every change worth naming: state and stage changes, errors appearing and clearing, filament loaded and swapped,
-- speed, lights, door, firmware, lifetime counters, the card, connection (PARSEC-T-20.1).
create table printer_log (
  id bigserial primary key,
  printer_id int not null references printers (id) on delete cascade,
  at timestamptz not null default now(),
  job_id bigint references printer_jobs (id) on delete set null,
  kind text not null,
  detail jsonb not null default '{}'
);
create index printer_log_printer on printer_log (printer_id, at desc);
create index printer_log_kind on printer_log (kind, at);
create index printer_log_job on printer_log (job_id) where job_id is not null;
