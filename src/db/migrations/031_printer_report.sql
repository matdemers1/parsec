-- The whole status report each watched printer last sent (PARSEC-T-17.2), merged from its partial updates, so the
-- Printers page can show temperatures, fans, the AMS, errors and the rest after a restart. Saved every few seconds
-- while the printer talks; the live view comes straight from the watcher.
alter table printer_status
  add column report jsonb,
  add column report_at timestamptz;
