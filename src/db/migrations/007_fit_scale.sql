-- Clearance fit: some printed parts need to come out a little smaller than the project scale to go together,
-- e.g. Technic pins in Technic holes. Multipliers on the project scale in the STL's own axes (x, y, z); NULL is 1, 1, 1.
-- Not to be confused with bed fit (src/domain/fit.ts).
alter table parts add column fit_scale double precision[]
  check (fit_scale is null or (cardinality(fit_scale) = 3 and 0.5 <= all (fit_scale) and 1.5 >= all (fit_scale)));
alter table parts add column fit_note text not null default '';

-- The 250% pin fit test (2026-11-10): the black friction pin (2780) fit best at 95% across, length unchanged.
update parts set fit_scale = '{0.95,0.95,1}', fit_note = 'Pin fit test 2026-11-10 at 250%: 95% across fit best; length kept.'
  where elem = '4121715' and project_id in (select id from projects where kind = 'falcon');
