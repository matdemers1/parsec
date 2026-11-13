-- The owner asked for the pins' 95%-across fit on the Falcon's Technic axles too (2026-11-13), after axles printed at
-- full size on X1C #0004. Every plain axle (2, 3, 4, 5, 6, 7 and 12 long), with its length along the STL's z like the
-- pins, so x and y shrink and z stays. Axles with stop and hybrids are still left out.
update parts set fit_scale = '{0.95,0.95,1}', fit_note = 'Same as the pins (owner, 2026-11-13): 95% across; length kept.'
  where fit_scale is null
    and elem in ('4142865', '4211815', '6130007', '370526', '4211639', '370626', '4211805', '370826')
    and project_id in (select id from projects where kind = 'falcon');
