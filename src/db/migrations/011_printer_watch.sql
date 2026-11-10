-- P-9: watching printers over the LAN (PARSEC-T-9.1, PARSEC-T-9.2). Read-only: Parsec listens to the printer's status
-- reports and asks it for a full one when it connects; it never sends a print command.

-- How to reach a printer in LAN mode. The access code is the printer's MQTT password, sealed with PARSEC_SECRET_KEY
-- (AES-256-GCM, as TOTP secrets are); the owner types it in and it's never shown again. The printer's TLS certificate is
-- self-signed, so its fingerprint is pinned the first time Parsec connects.
create table printer_lan (
  printer_id int primary key references printers (id) on delete cascade,
  host text not null,
  serial text not null,
  access_code text not null,
  enabled boolean not null default true,
  cert_sha256 text,
  updated_at timestamptz not null default now()
);

-- The latest a printer has said, for the queue page; and, when a print stops early, the question to put to the owner.
create table printer_status (
  printer_id int primary key references printers (id) on delete cascade,
  connected boolean not null default false,
  error text,
  state text,
  job text,
  percent int,
  remaining_min int,
  layer int,
  layers int,
  print_error bigint,
  plate_id int references plates (id) on delete set null,
  prompt text check (prompt in ('failed')),
  prompt_plate_id int references plates (id) on delete set null,
  updated_at timestamptz not null default now()
);
