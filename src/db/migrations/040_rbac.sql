-- P-18: accounts for more than one household. Site roles with named permissions (src/auth/rbac.ts), sign-up requests
-- an admin approves, accounts an admin can disable, and an audit log of who did what to whom.

-- ---------- users: a role and a status instead of two flags ----------
alter table users add column role text not null default 'member' check (role in ('admin', 'maker', 'member', 'viewer'));
alter table users add column status text not null default 'active' check (status in ('pending', 'active', 'disabled'));
-- What a sign-up request said about itself, for the admin who reads it.
alter table users add column signup_note text not null default '';
alter table users add column reviewed_by uuid references users (id) on delete set null;
alter table users add column reviewed_at timestamptz;
alter table users add column disabled_at timestamptz;

update users set role = case when is_admin then 'admin' when can_create_projects then 'maker' else 'member' end;

alter table users drop column is_admin;
alter table users drop column can_create_projects;

create index users_pending on users (created_at) where status = 'pending';

-- ---------- site settings: one row ----------
create table site_settings (
  id boolean primary key default true check (id),
  -- 'approval': anyone can ask for an account and an admin lets them in; 'closed': invite links only.
  signup_mode text not null default 'approval' check (signup_mode in ('approval', 'closed')),
  -- The role an approved request gets unless the admin picks another.
  default_role text not null default 'member' check (default_role in ('maker', 'member', 'viewer')),
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into site_settings default values;

-- ---------- audit log ----------
-- Who did what, to whom, from where. Kept apart from `events`, which is the project timeline and can be undone.
create table audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor_id uuid references users (id) on delete set null,
  action text not null,
  target_user_id uuid references users (id) on delete set null,
  detail jsonb not null default '{}',
  ip text
);
create index audit_log_at on audit_log (at desc);
create index audit_log_target on audit_log (target_user_id, at desc);
