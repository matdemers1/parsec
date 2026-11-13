-- Hole allowance (2026-11-13): millimetres added to a part's holes at print size, written into its 3MFs as Bambu's
-- per-object X-Y hole compensation. The outside is untouched, so a part shrunk to fit a hole can still take a part in
-- its own hole. 0 is none.
alter table parts add column hole_mm double precision not null default 0 check (hole_mm between -1 and 1);

-- The Falcon's pins with an axle hole are shrunk 95% across (migration 008), and so are the axles that go in them
-- (022); the holes are modelled at exactly the axle's size. +0.3 mm per side gives axles in them about the clearance
-- pins have in full-size holes; the owner's fit test (+0 / 0.2 / 0.3 / 0.4) decides the final value.
update parts set hole_mm = 0.3
  where elem in ('4211865', '4140801', '4140806') and project_id in (select id from projects where kind = 'falcon');
