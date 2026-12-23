-- Who makes a colour you added yourself: Bambu Studio's lines say it for their own.
alter table filaments add column maker text;

-- Spools on the way: ordered, not on the shelf yet. One row a spool, so half an order can arrive.
create table spool_orders (
  id serial primary key,
  owner_id uuid not null references users (id) on delete cascade,
  code text not null references filaments (code) on delete cascade,
  grams double precision not null default 1000 check (grams > 0),
  ordered_at timestamptz not null default now()
);
create index spool_orders_owner on spool_orders (owner_id, code, ordered_at);

-- The order a spool arrived from, so taking the spool off again (a wrong scan) puts it back on the way.
alter table spools add column ordered_at timestamptz;
