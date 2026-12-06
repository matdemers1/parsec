-- Hands-on hours (PARSEC-T-16.8): when each person is around to clear a bed and start the next plate, with their time
-- zone. Finish dates and the shared queues start plates only inside these hours. Null: every day 08:00-23:00 Eastern.
alter table users add column hands_on jsonb;
