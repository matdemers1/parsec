-- The one printer a part should print on, picked on the Pieces tab (PARSEC-T-41.3); null is any that takes it.
alter table parts add column printer_id integer references printers (id) on delete set null;
