-- A printer can stick to one colour until it's finished: its plates in that filament print first, across projects, and
-- the other printers leave that filament to it. Null: the usual order. (057-061 are taken by work not merged yet.)
alter table printers add column focus_filament text references filaments (code) on delete set null;
