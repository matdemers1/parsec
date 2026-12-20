-- P-35: roles become rows, so admins can make their own; groups of people that carry a role and that projects and
-- printers are shared with; and one place in the database that answers "what can this person do".

create table roles (
  id text primary key,
  name text not null,
  blurb text not null default '',
  -- Names from src/shared/access.ts.
  permissions text[] not null default '{}',
  builtin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index roles_name on roles (lower(name));

-- The four roles everyone has had since P-18, with the seven old permissions split up: nobody gains anything, and
-- nobody loses anything but this: a Viewer can no longer command a printer they own (the role says it never changes anything).
insert into roles (id, name, blurb, builtin, permissions) values
  ('admin', 'Admin', 'Everything, including people and settings.', true, array[
    'projects.create', 'projects.edit', 'projects.share', 'printers.watch', 'printers.use', 'printers.control', 'printers.manage', 'printers.share',
    'filament.edit', 'common.print', 'library.edit', 'kits.edit', 'schedule.view', 'stats.view', 'tokens.create',
    'admin.users', 'admin.roles', 'admin.security', 'admin.settings', 'admin.audit', 'admin.diagnostics', 'admin.system']),
  ('maker', 'Maker', 'Runs their own printers and projects.', true, array[
    'projects.create', 'projects.edit', 'projects.share', 'printers.watch', 'printers.use', 'printers.control', 'printers.manage', 'printers.share',
    'filament.edit', 'common.print', 'library.edit', 'kits.edit', 'schedule.view', 'stats.view', 'tokens.create']),
  ('member', 'Member', 'Works in projects they''re invited to.', true, array[
    'projects.edit', 'projects.share', 'printers.watch', 'printers.use', 'printers.control', 'library.edit', 'kits.edit', 'schedule.view', 'stats.view', 'tokens.create']),
  ('viewer', 'Viewer', 'Looks, never changes anything.', true, array['printers.watch', 'schedule.view', 'stats.view']);

alter table users drop constraint users_role_check;
alter table users add constraint users_role_fk foreign key (role) references roles (id);
alter table site_settings drop constraint site_settings_default_role_check;
alter table site_settings add constraint site_settings_default_role_fk foreign key (default_role) references roles (id);

create table groups (
  id serial primary key,
  name text not null,
  note text not null default '',
  -- What being in it adds to a member's own role; null adds nothing.
  role_id text references roles (id),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index groups_name on groups (lower(name));
create table group_members (
  group_id int not null references groups (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  added_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user on group_members (user_id);
create table project_groups (
  project_id int not null references projects (id) on delete cascade,
  group_id int not null references groups (id) on delete cascade,
  role text not null check (role in ('view', 'edit')),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (project_id, group_id)
);
create table printer_groups (
  printer_id int not null references printers (id) on delete cascade,
  group_id int not null references groups (id) on delete cascade,
  access text not null check (access in ('watch', 'use', 'control')),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (printer_id, group_id)
);

-- Everything someone may do: their role's permissions and their groups'. Nothing unless the account is active.
create function user_permissions(uid uuid) returns text[] language sql stable as $$
  select coalesce(array_agg(distinct p), '{}') from (
    select unnest(r.permissions) as p from users u join roles r on r.id = u.role where u.id = uid and u.status = 'active'
    union
    select unnest(r.permissions) from group_members gm join groups g on g.id = gm.group_id join roles r on r.id = g.role_id
      join users u on u.id = gm.user_id where gm.user_id = uid and u.status = 'active'
  ) x
$$;
create function user_can(uid uuid, perm text) returns boolean language sql stable as $$ select perm = any(user_permissions(uid)) $$;

-- Who is in which project and at what level, themselves or through a group. Read only without projects.edit.
create view project_access as
  select project_id, user_id,
    case when not user_can(user_id, 'projects.edit') then 'view' when bool_or(role = 'owner') then 'owner' when bool_or(role = 'edit') then 'edit' else 'view' end as role
  from (
    select project_id, user_id, role from project_members
    union all
    select pg.project_id, gm.user_id, pg.role from project_groups pg join group_members gm on gm.group_id = pg.group_id
  ) m group by project_id, user_id;

-- Who a printer is shared with and at what level, themselves or through a group, held to what their role allows.
create view printer_access as
  select printer_id, user_id, (array['watch', 'use', 'control'])[level] as access
  from (
    select s.printer_id, s.user_id, least(
      max(case s.access when 'control' then 3 when 'use' then 2 else 1 end),
      case when user_can(s.user_id, 'printers.control') then 3 when user_can(s.user_id, 'printers.use') then 2 when user_can(s.user_id, 'printers.watch') then 1 else 0 end
    ) as level
    from (
      select printer_id, user_id, access from printer_shares
      union all
      select pg.printer_id, gm.user_id, pg.access from printer_groups pg join group_members gm on gm.group_id = pg.group_id
        join printers p on p.id = pg.printer_id where p.owner_id is distinct from gm.user_id
    ) s group by s.printer_id, s.user_id
  ) x where level > 0;

-- An invite can carry any role, not only "may start projects" (PARSEC-T-34.6).
alter table invites add column site_role text references roles (id) on delete cascade;
