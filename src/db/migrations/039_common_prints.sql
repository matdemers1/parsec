-- Run-out prints became Common prints (8 Dec 2026): the same hidden per-material projects, now a page of their own for
-- the simple prints the owner makes over and over, with a Run-out tab for finishing low spools on them.
update projects set name = 'Common prints (' || case material when 'petg-hf' then 'PETG HF' else 'PLA Basic' end || ')' where runout;
update projects p set slug = 'common-prints-' || p.material where p.runout and not exists (select 1 from projects q where q.slug = 'common-prints-' || p.material);
-- The files a common print was made from, as uploaded (a 3MF's own extracted meshes aren't listed).
alter table runout_items add column files text[] not null default '{}';
update runout_items set files = array[file];
