-- Time away: when someone can't get to their printers, on top of their weekly hands-on hours. What's printing finishes;
-- nothing starts until they're back.
create table time_away (
  id serial primary key,
  user_id uuid not null references users (id) on delete cascade,
  from_at timestamptz not null,
  to_at timestamptz not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  check (to_at > from_at)
);
create index time_away_when on time_away (user_id, to_at);

-- A printer that's down for maintenance until someone says it's back has no end.
alter table printer_blocks alter column to_at drop not null;
-- Its plates went to the other printers: the ones that stay on it. Until it's back, re-plans give it no others. Null when
-- its plates wait for it.
alter table printer_blocks add column stays integer[];
