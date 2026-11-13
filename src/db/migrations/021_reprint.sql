-- Reprint pieces (2026-11-13): some of a plate's pieces came out unusable (printed before a clearance fit was set,
-- say), so they're printed again. They stay on the plate, which is still what was printed and charged; the re-plan
-- queues `scrapped` more of the part.
alter table plate_items add column scrapped int not null default 0;
alter table plate_items add constraint plate_items_scrapped check (scrapped >= 0 and scrapped <= count);
