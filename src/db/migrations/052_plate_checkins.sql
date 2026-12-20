-- After a plate comes off the bed, ask how it went (PARSEC: print check-in). checked_at says it was answered;
-- outcome is what was said: 'good' (every piece fine) or 'some' (some pieces failed and were sent to print again).
-- A plate that's done with checked_at null is waiting for an answer, so every plate already done counts as answered.
alter table plates add column checked_at timestamptz, add column outcome text check (outcome in ('good', 'some'));
update plates set checked_at = coalesce(done_at, now()) where status = 'done';
