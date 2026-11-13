-- Axle holes cut wider (2026-11-13). Bambu's hole compensation only widened 4211865's axle hole where plastic closes
-- right round it; the slotted stretch kept its modelled size and left a ridge inside the hole. Parsec now finds the
-- cross in the mesh and cuts it wider as a negative part, the same at every layer (axlehole.ts), so hole_mm on a part
-- with an axle hole means that cut. The owner's fit test found +0.2 mm per side good (+0.3 was the guess); a second
-- test at +0.10 / 0.15 / 0.20 checks whether a snugger fit works.
update parts set hole_mm = 0.2
  where elem in ('4211865', '4140801', '4140806') and hole_mm = 0.3 and project_id in (select id from projects where kind = 'falcon');
