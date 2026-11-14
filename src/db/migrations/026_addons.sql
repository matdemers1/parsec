-- Gridfinity add-ons (PARSEC-T-11.6): files uploaded into a library rather than found in its folder or generated.
-- Where one came from (a design's title, designer and licence), and who added it.
alter table library_files add column source text;
alter table library_files add column added_by uuid references users (id) on delete set null;
