-- P-13: what a project prints in (PARSEC-T-13.1). PLA Basic stays the default, so every existing project is unchanged;
-- a PETG HF project picks from Bambu's PETG HF colours and slices and writes 3MFs with its PETG HF profiles.

alter table projects add column material text not null default 'pla-basic' check (material in ('pla-basic', 'petg-hf'));

-- Each filament belongs to one material (its colour codes never overlap: PLA Basic 10xxx, PETG HF 33xxx).
alter table filaments add column material text not null default 'pla-basic';

-- The material a slice job was queued for: a job that finishes after its project changed material is thrown away.
alter table slice_jobs add column material text not null default 'pla-basic';
