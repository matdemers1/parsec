-- What's on a printer and what's next on it are asked for by printer, across projects; the only index started with the
-- project.
create index plates_printer on plates (printer_id, status);
