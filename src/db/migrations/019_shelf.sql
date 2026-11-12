-- P-14 (PARSEC-T-14.1): one shelf of spools per user, shared by every project they own. Stock used to be per project
-- (REQ-019), so three projects printing off one shelf counted the same spools three times. stock_moves stays as
-- history; the owner confirms a starting count per filament from it.

create table spools (
  id serial primary key,
  owner_id uuid not null references users (id) on delete cascade,
  code text not null references filaments (code),
  -- Filament on it when it was last weighed, or new: net grams, not the spool.
  grams double precision not null check (grams >= 0),
  weighed_at timestamptz not null default now(),
  status text not null default 'sealed' check (status in ('sealed', 'open', 'empty')),
  note text not null default '',
  added_at timestamptz not null default now(),
  emptied_at timestamptz
);
create index spools_owner on spools (owner_id, code);

-- What a finished plate took, and from which spool: none when the shelf had nothing left of it. Undoing the plate
-- deletes its charges, so the grams go back.
create table spool_charges (
  id bigserial primary key,
  plate_id int not null references plates (id) on delete cascade,
  owner_id uuid not null references users (id) on delete cascade,
  code text not null,
  spool_id int references spools (id) on delete set null,
  grams double precision not null,
  at timestamptz not null default now()
);
create index spool_charges_spool on spool_charges (spool_id);
create index spool_charges_plate on spool_charges (plate_id);
create index spool_charges_owner on spool_charges (owner_id, code);

-- When the owner set up their shelf (confirmed starting counts, or started empty). Finished plates are charged to the
-- shelf from then on.
alter table users add column shelf_started_at timestamptz;
