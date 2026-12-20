-- P-34: the audit log says more, and can't be changed; sessions and tokens under the admin's control; security rules;
-- and alerts for admins.

-- ---------- the log ----------
alter table audit_log add column token_id int references api_tokens (id) on delete set null;
alter table audit_log add column project_id int references projects (id) on delete set null;
alter table audit_log add column printer_id int references printers (id) on delete set null;
-- The name of the project, printer, role or group at the time, so an entry still reads after it's gone.
alter table audit_log add column object text;
alter table audit_log add column user_agent text;
alter table audit_log add column request_id text;
update audit_log a set printer_id = (a.detail ->> 'printerId')::int
  where a.detail ->> 'printerId' ~ '^\d{1,9}$' and exists (select 1 from printers p where p.id = (a.detail ->> 'printerId')::int);
create index audit_log_actor on audit_log (actor_id, id desc);
create index audit_log_action on audit_log (action, id desc);
create index audit_log_project on audit_log (project_id, id desc) where project_id is not null;
create index audit_log_printer on audit_log (printer_id, id desc) where printer_id is not null;

-- Entries can't be changed or removed. Two things may: clearing a reference to something that's been deleted, and the
-- server's own upkeep (the retention period, taking a deleted person's details out), which says so in its transaction.
create function audit_log_guard() returns trigger language plpgsql as $$
begin
  if current_setting('parsec.audit_upkeep', true) = 'on' then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE'
    and (new.id, new.at, new.action, new.detail) = (old.id, old.at, old.action, old.detail)
    and (new.ip, new.object, new.user_agent, new.request_id) is not distinct from (old.ip, old.object, old.user_agent, old.request_id)
    and (new.actor_id is null or new.actor_id = old.actor_id) and (new.target_user_id is null or new.target_user_id = old.target_user_id)
    and (new.token_id is null or new.token_id = old.token_id) and (new.project_id is null or new.project_id = old.project_id)
    and (new.printer_id is null or new.printer_id = old.printer_id) then
    return new;
  end if;
  raise exception 'the audit log can''t be changed';
end $$;
create trigger audit_log_fixed before update or delete on audit_log for each row execute function audit_log_guard();

-- ---------- security rules: the defaults are what Parsec did before ----------
alter table site_settings
  -- Keep entries this many days; null keeps them for good.
  add column audit_days int check (audit_days between 30 and 3650),
  add column require_2fa text not null default 'off' check (require_2fa in ('off', 'admins', 'everyone')),
  -- Until then people are told, not stopped.
  add column require_2fa_from timestamptz,
  add column password_min int not null default 12 check (password_min between 12 and 64),
  -- Signed out after this long without use.
  add column idle_minutes int not null default 43200 check (idle_minutes between 15 and 129600),
  -- Signed out this long after signing in, used or not; null: no limit.
  add column session_max_days int check (session_max_days between 1 and 365),
  -- API tokens stop this long after they were made; null: no limit.
  add column token_max_days int check (token_max_days between 1 and 3650),
  -- Wrong passwords before an account's sign-in is locked; null: only slowed down, never locked.
  add column lockout_after int check (lockout_after between 5 and 100),
  add column lockout_minutes int not null default 15 check (lockout_minutes between 1 and 1440);

-- A new authenticator waits here until a code proves it, so starting again never turns two-factor off.
alter table credentials add column totp_pending text;

-- ---------- alerts for admins ----------
create table admin_alerts (
  id bigserial primary key,
  at timestamptz not null default now(),
  kind text not null,
  title text not null,
  body text not null default '',
  audit_id bigint references audit_log (id) on delete set null
);
create index admin_alerts_at on admin_alerts (at desc);
create table admin_alert_seen (
  alert_id bigint not null references admin_alerts (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  primary key (alert_id, user_id)
);
create table admin_alert_mutes (
  user_id uuid not null references users (id) on delete cascade,
  kind text not null,
  primary key (user_id, kind)
);

-- Wrong passwords in a row, and the lock they put on when the rules lock accounts (PARSEC-T-34.4).
alter table users add column failed_signins int not null default 0;
alter table users add column locked_until timestamptz;
