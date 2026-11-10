-- P-10: a project's kits as groups (PARSEC-T-10.6). Add as many as you like; only started ones go into the printer
-- queues, each on plates of its own, in the order they were started, so you can work through one preset at a time.

alter table kit_prints add column status text not null default 'printing' check (status in ('waiting', 'printing'));
alter table kit_prints add column started_at timestamptz;
update kit_prints set started_at = created_at;
