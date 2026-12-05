-- Colour runs (PARSEC-T-7.5): projects other than the v1 build plan a printer's plates in runs of one filament, about a
-- spool (1 kg) at a time, instead of strictly in build order. New projects get it from projects.ts.
update projects set settings = settings || '{"colourRuns": true}'::jsonb where kind <> 'falcon' and not settings ? 'colourRuns';
