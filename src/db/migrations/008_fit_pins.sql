-- The owner applied the black pin's 95%-across fit (migration 007) to every Technic pin and axle-pin in the Falcon
-- (2026-11-10). All print upright with the pin along the STL's z, like the tested pin, so x and y shrink and z stays.
-- Not included: axles, axles with stop, and hybrids whose other end has its own fit (pin with bar, pin with socket).
update parts set fit_scale = '{0.95,0.95,1}', fit_note = 'Same as the black pin (fit test 2026-11-10 at 250%): 95% across; length kept.'
  where fit_scale is null
    and elem in ('4211807', '4514553', '4143005', '4211483', '6013938', '4140801', '4140806', '4211865', '4206482', '4666579', '6015356', '6089119')
    and project_id in (select id from projects where kind = 'falcon');
