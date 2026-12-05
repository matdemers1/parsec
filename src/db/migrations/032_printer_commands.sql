-- What Parsec sent each printer and who asked (PARSEC-T-17.4): pause, stop, temperatures, lights and the rest. Kept so
-- the printer's page can show it, and so there's a record when a print was stopped from here.
create table printer_commands (
  id bigserial primary key,
  printer_id int not null references printers (id) on delete cascade,
  user_id uuid references users (id) on delete set null,
  at timestamptz not null default now(),
  kind text not null,
  label text not null,
  payload jsonb not null,
  ok boolean not null,
  error text
);
create index printer_commands_printer on printer_commands (printer_id, at desc);
