-- The colour a printer sticks to is chosen for each project it prints, beside pausing it there. Every project with plates
-- waiting in a printer's colour takes it over. printers.focus_filament stays, unread, so the version before still runs.
alter table project_printers add column focus_filament text references filaments (code) on delete set null;
update project_printers pp set focus_filament = pr.focus_filament
from printers pr
where pr.id = pp.printer_id and pr.focus_filament is not null and exists (
  select 1 from plates p join projects pj on pj.id = p.project_id
  where p.project_id = pp.project_id and p.printer_id = pp.printer_id and p.filament_code = pr.focus_filament
    and p.status in ('queued', 'printing') and pj.archived_at is null);
