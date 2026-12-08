-- P-19: share a printer with someone who has an account. Projects already have members (project_members); a printer
-- had only its owner. Watch: live status and camera. Use: also put it on your own projects, so their plates queue on it
-- after the owner's. Control: also send plates and commands. The LAN code, alerts and the printer itself stay the owner's.
create table printer_shares (
  printer_id int not null references printers (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  access text not null check (access in ('watch', 'use', 'control')),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (printer_id, user_id)
);
create index printer_shares_user on printer_shares (user_id);
