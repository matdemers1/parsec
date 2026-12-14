-- P-21 / T-21.2: diagnostics. Until now only the latest printer_status.error survived; these keep what happened,
-- who it happened to and which request, for 30 days, plus the problems people report from the app.

create table diag_events (
  id bigserial primary key,
  at timestamptz not null default now(),
  level text not null default 'info' check (level in ('debug', 'info', 'warn', 'error')),
  -- Dotted, e.g. conn.up, conn.down, conn.error, api.5xx, client.error, bambu.signin.failed (see src/domain/diag.ts).
  kind text not null,
  user_id uuid references users (id) on delete set null,
  printer_id int references printers (id) on delete set null,
  -- Bambu accounts arrive with T-21.3; kept as a plain id so this table needn't wait for them.
  bambu_account_id int,
  request_id text,
  message text not null default '',
  -- Scrubbed of secrets before it is written (src/obs/redact.ts).
  detail jsonb not null default '{}'
);
create index diag_events_at on diag_events (at desc);
create index diag_events_user on diag_events (user_id, at desc) where user_id is not null;
create index diag_events_printer on diag_events (printer_id, at desc) where printer_id is not null;
create index diag_events_kind on diag_events (kind, at desc);
create index diag_events_request on diag_events (request_id) where request_id is not null;

-- "Report a problem": what someone said, and what Parsec saw around it.
create table problem_reports (
  id serial primary key,
  at timestamptz not null default now(),
  user_id uuid references users (id) on delete set null,
  note text not null,
  page text not null default '',
  user_agent text not null default '',
  build text not null default '',
  -- The browser's side: recent failed requests (with their ids) and errors, scrubbed.
  client jsonb not null default '{}',
  status text not null default 'open' check (status in ('open', 'closed')),
  closed_at timestamptz,
  closed_by uuid references users (id) on delete set null,
  reply text not null default ''
);
create index problem_reports_open on problem_reports (at desc) where status = 'open';
