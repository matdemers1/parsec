-- Plans on hosted Parsec (PARSEC-T-23.2). Self-hosted Parsec ignores them: everything is on there.
-- Basic plans and slices with printers set up by hand; Farm adds live printers (through a relay, T-23.4), up to an
-- allowance: plan_printers, or the plan's own (10) when null. Set by an admin until billing (T-23.6).
alter table users add column plan text not null default 'basic' check (plan in ('basic', 'farm'));
alter table users add column plan_printers int check (plan_printers is null or plan_printers between 0 and 1000);
