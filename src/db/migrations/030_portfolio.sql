-- Projects as a portfolio (PARSEC-T-16.3): when one is due, how much it matters against the others, the order the
-- owner lists them in (the Schedule mixes plates onto shared printers in this order, PARSEC-T-16.5), and whether it's
-- finished and put away.
alter table projects
  add column due_date date,
  add column priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  add column rank int not null default 0,
  add column archived_at timestamptz;

-- Today's order is the order they were made in.
update projects set rank = id;
