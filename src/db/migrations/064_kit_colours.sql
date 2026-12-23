-- A kit can use one file in two of its colours (PARSEC-T-44.4): two white bins and a black one of the same size.
alter table kit_items drop constraint kit_items_pkey;
alter table kit_items add primary key (kit_id, file_id, role);
