-- P-7: sections and steps for any project, each part's pieces split across steps, and stage pipelines
-- (PARSEC-T-7.1, PARSEC-T-7.4). The v1 booklet steps become ordinary steps with a booklet page attached, and their
-- dry-fit / glued timestamps become marks on the Falcon's Dry-fit and Glued stages.

create table sections (
  id serial primary key,
  project_id int not null references projects (id) on delete cascade,
  name text not null,
  position double precision not null,
  created_at timestamptz not null default now()
);
create index sections_order on sections (project_id, position);

create table build_steps (
  id serial primary key,
  project_id int not null references projects (id) on delete cascade,
  section_id int not null references sections (id) on delete cascade,
  position double precision not null,       -- order within the section
  name text not null default '',
  booklet_step int,                         -- v1: the step's number in the instruction booklet
  page int,                                 -- v1: the booklet page it's on
  x double precision,                       -- v1: where the step number sits on the page, PDF points
  y double precision,
  created_at timestamptz not null default now(),
  unique (project_id, booklet_step)
);
create index build_steps_order on build_steps (section_id, position);

-- How many of a part's pieces each step uses. What's left of parts.qty is unassigned (planned last).
create table step_parts (
  step_id int not null references build_steps (id) on delete cascade,
  project_id int not null,
  elem text not null,
  qty int not null check (qty > 0),
  primary key (step_id, elem),
  foreign key (project_id, elem) references parts (project_id, elem) on delete cascade
);
create index step_parts_elem on step_parts (project_id, elem);

-- A project's pipeline, in order. The first stage is always 'print': its counts come from finished plates.
create table stages (
  id serial primary key,
  project_id int not null references projects (id) on delete cascade,
  name text not null,
  position double precision not null,
  kind text not null default 'manual' check (kind in ('print', 'manual'))
);
create unique index stages_one_print on stages (project_id) where kind = 'print';

-- Pieces of a part in a step that have reached a stage (cumulative: reaching Paint means it was Primed too).
create table stage_progress (
  step_id int not null references build_steps (id) on delete cascade,
  elem text not null,
  stage_id int not null references stages (id) on delete cascade,
  project_id int not null,
  n int not null check (n >= 0),
  updated_at timestamptz not null default now(),
  primary key (step_id, elem, stage_id)
);

-- A whole step has reached a stage: every piece in it, and the step itself even when it has no parts (most booklet
-- steps only place pieces printed for an earlier one).
create table step_marks (
  step_id int not null references build_steps (id) on delete cascade,
  stage_id int not null references stages (id) on delete cascade,
  project_id int not null,
  at timestamptz not null default now(),
  user_id uuid references users (id) on delete set null,
  primary key (step_id, stage_id)
);

-- Which step a plate's first piece is for (generic projects; v1 plates say which booklet page instead).
alter table plates add column step_id int references build_steps (id) on delete set null;

-- ---------- every project gets a pipeline ----------

insert into stages (project_id, name, position, kind) select id, 'Printed', 1, 'print' from projects;
insert into stages (project_id, name, position) select id, 'Dry-fit', 2 from projects where kind = 'falcon';
insert into stages (project_id, name, position) select id, 'Glued', 3 from projects where kind = 'falcon';
insert into stages (project_id, name, position) select id, 'Assembled', 2 from projects where kind = 'generic';

-- ---------- the v1 booklet ----------

insert into sections (project_id, name, position) select distinct project_id, 'Instruction booklet', 1 from steps;
insert into build_steps (project_id, section_id, position, name, booklet_step, page, x, y)
  select s.project_id, sec.id, s.step, 'Step ' || s.step, s.step, s.page, s.x, s.y
  from steps s join sections sec on sec.project_id = s.project_id;
insert into step_marks (step_id, stage_id, project_id, at)
  select b.id, st.id, s.project_id, s.dryfit_at from steps s
  join build_steps b on b.project_id = s.project_id and b.booklet_step = s.step
  join stages st on st.project_id = s.project_id and st.name = 'Dry-fit'
  where s.dryfit_at is not null;
insert into step_marks (step_id, stage_id, project_id, at)
  select b.id, st.id, s.project_id, s.glued_at from steps s
  join build_steps b on b.project_id = s.project_id and b.booklet_step = s.step
  join stages st on st.project_id = s.project_id and st.name = 'Glued'
  where s.glued_at is not null;
-- Print Order.md lists each part at its first appearance ("steps 12–14"): all its pieces go to the first of those.
insert into step_parts (step_id, project_id, elem, qty)
  select st, project_id, elem, qty from (
    select coalesce(
        (select b.id from build_steps b where b.project_id = p.project_id and b.booklet_step = substring(p.steps from '([0-9]+)')::int),
        (select b.id from build_steps b where b.project_id = p.project_id and b.page = p.page order by b.booklet_step limit 1)) as st,
      p.project_id, p.elem, p.qty
    from parts p join projects pj on pj.id = p.project_id
    where pj.kind = 'falcon' and p.import_id is null) x
  where st is not null;
drop table steps;

-- ---------- generic projects: one section per imported section, one step in each ----------

insert into sections (project_id, name, position)
  select p.project_id, p.steps, min(p.page) from parts p join projects pj on pj.id = p.project_id
  where pj.kind = 'generic' and p.import_id is null group by p.project_id, p.steps;
insert into build_steps (project_id, section_id, position, name)
  select s.project_id, s.id, 1, 'Step 1' from sections s join projects pj on pj.id = s.project_id where pj.kind = 'generic';
insert into step_parts (step_id, project_id, elem, qty)
  select b.id, p.project_id, p.elem, p.qty from parts p
  join sections s on s.project_id = p.project_id and s.name = p.steps
  join build_steps b on b.section_id = s.id
  join projects pj on pj.id = p.project_id
  where pj.kind = 'generic' and p.import_id is null;
