-- Failed slices stay failed (2026-11-13). A failed slice used to be queued again by the next re-plan, and every
-- drained queue re-plans, so the Printer Console's step skins failed, re-planned and re-queued every few seconds from
-- 2026-11-11 (about 150,000 failed jobs). They had been laid on the side facing in: largestFaceDown counted a lip's
-- inner faces as well as the outside one, and on it Bambu found a floating cantilever. It counts the outside only
-- now; the two skins go on their flat outer faces (both slice: about 145 g, 3 h 40 m on the H2S) and slice afresh.
update parts set down = case elem when 'printer-console-v2-stp-skin-l' then '-x' else '+x' end
  where project_id in (select id from projects where slug = 'printer-console')
    and ((elem = 'printer-console-v2-stp-skin-l' and down = '+x') or (elem = 'printer-console-v2-stp-skin-r' and down = '-x'));
delete from part_slices
  where project_id in (select id from projects where slug = 'printer-console') and elem in ('printer-console-v2-stp-skin-l', 'printer-console-v2-stp-skin-r');
delete from slice_jobs
  where project_id in (select id from projects where slug = 'printer-console') and elem in ('printer-console-v2-stp-skin-l', 'printer-console-v2-stp-skin-r')
    and status in ('queued', 'failed');
-- Failed jobs a later slice has answered are only noise now.
delete from slice_jobs j where j.status = 'failed'
  and exists (select 1 from part_slices s where s.project_id = j.project_id and s.elem = j.elem and s.model = j.model and s.scale = j.scale and s.preset = j.preset);
