-- Today (PARSEC-P-39).
-- How someone likes to print: get the plate's 3MF and print it from Bambu Studio, or have the app start it.
alter table users add column print_from text not null default 'studio' check (print_from in ('studio', 'app'));
-- When a queued plate's 3MF was last taken: Today shows it as being printed, and a re-plan leaves it alone for a while.
-- hold_until: don't start it before then (saving a trip to the printer).
alter table plates add column downloaded_at timestamptz, add column hold_until timestamptz;
-- Which pieces failed (places in the plate's layout) and what went wrong, when someone says.
alter table plates add column failed_at int[], add column fail_reason text check (fail_reason in ('lifted', 'stringy', 'snapped', 'supports', 'other'));
