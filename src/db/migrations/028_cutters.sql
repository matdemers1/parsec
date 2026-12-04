-- 3MF imports keep a Bambu project's negative parts (PARSEC-T-6.4): a cut connector's hole, as an STL in the part's
-- own frame, written back as a negative part in its plate and slice 3MFs.
alter table parts add column cutter_stl text;
