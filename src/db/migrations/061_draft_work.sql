-- Working out what a draft import would become (its plates, and when it would be done) can go to the worker too.
alter table work_jobs drop constraint work_jobs_kind_check;
alter table work_jobs add constraint work_jobs_kind_check check (kind in ('import', 'replan', 'draft'));
