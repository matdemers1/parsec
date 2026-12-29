-- Following the printer: prints started there, and a plate's file printed again.

-- A finished plate's file printed again with no identical plate waiting: 'ask' until someone says what it was for.
alter table printer_jobs add column again text check (again in ('ask', 'more', 'replace', 'extra'));
create index printer_jobs_again on printer_jobs (printer_id) where again = 'ask';

-- Filament such a run used: charged to the plate it's a copy of, but apart from the plate's own charge.
alter table spool_charges add column job_id bigint references printer_jobs (id) on delete cascade;

-- A print from Bambu's cloud first reports task "0". Kept as its id, it never matched Bambu's history, which then added
-- the same print a second time: the watched one takes what Bambu knew, and its double goes.
update printer_jobs set task_id = null where task_id = '0';
update printer_jobs set subtask_id = null where subtask_id = '0';
create temporary table twins on commit drop as
  select distinct on (w.id) w.id as keep, c.id as twin, c.task_id, c.cloud, c.est_seconds, c.est_grams
  from printer_jobs w join printer_jobs c on c.printer_id = w.printer_id and c.source = 'cloud' and c.name = w.name
    and abs(extract(epoch from c.started_at - w.started_at)) < 600
  where w.source = 'watcher' and w.task_id is null
  order by w.id, abs(extract(epoch from c.started_at - w.started_at));
update printer_jobs j set task_id = t.task_id, cloud = coalesce(j.cloud, t.cloud), est_seconds = coalesce(j.est_seconds, t.est_seconds),
  est_grams = coalesce(j.est_grams, t.est_grams) from twins t where j.id = t.keep;
delete from printer_jobs j using twins t where j.id = t.twin;
