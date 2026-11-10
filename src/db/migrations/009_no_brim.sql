-- Bambu Studio's auto brim adds a brim to tall, thin parts. The pins crossed its threshold at 95% across (008), and on
-- a pin the brim leaves a lip on the end that goes into a hole. Per part: true writes brim_type no_brim on its objects.
alter table parts add column no_brim boolean not null default false;

-- The owner asked for no brim on the pins and axle-pins only (2026-11-10); every other part keeps auto.
update parts set no_brim = true
  where elem in ('4121715', '4211807', '4514553', '4143005', '4211483', '6013938', '4140801', '4140806', '4211865', '4206482', '4666579', '6015356', '6089119')
    and project_id in (select id from projects where kind = 'falcon');
