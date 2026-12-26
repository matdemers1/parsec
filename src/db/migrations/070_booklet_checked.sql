-- The v1 build's 63 doubtful booklet pages, looked up in the booklet by eye: 48 were right and these 15 move, with the
-- build step their pieces sit on. Same as CHECKED_PAGES in src/domain/bookletChecked.ts, which a fresh import uses.
create temp table checked_pages (elem text primary key, page int not null, steps text not null, step int not null) on commit drop;
insert into checked_pages values
    ('3005741', 110, 'step 152', 152),
    ('4164133', 118, 'steps 171–173', 171),
    ('4515337', 139, 'step 233', 233),
    ('4211483', 146, 'steps 250–253', 250),
    ('4537551', 152, 'steps 275–276', 275),
    ('4654432', 153, 'steps 277–278', 277),
    ('4556152', 176, 'steps 334–337', 334),
    ('6135014', 192, 'step 396', 396),
    ('4205760', 280, 'steps 626–635', 626),
    ('4210997', 284, 'steps 647–652', 647),
    ('4539102', 336, 'steps 789–796', 789),
    ('303401', 387, 'steps 983–986', 983),
    ('4556158', 403, 'steps 1039–1040', 1039),
    ('4558168', 440, 'steps 1171–1179', 1171),
    ('3005748', 460, 'step 1262', 1262);
update parts p set page = c.page, steps = c.steps
from checked_pages c, projects pj
where pj.id = p.project_id and pj.kind = 'falcon' and p.elem = c.elem;
update step_parts sp set step_id = b.id
from checked_pages c, projects pj, build_steps b
where pj.id = sp.project_id and pj.kind = 'falcon' and sp.elem = c.elem and b.project_id = sp.project_id and b.booklet_step = c.step
  and (select count(*) from step_parts o where o.project_id = sp.project_id and o.elem = sp.elem) = 1;
update parts p set confidence = '' from projects pj where pj.id = p.project_id and pj.kind = 'falcon' and p.confidence <> '';
-- The 33 with no file aren't parts of the ship: the figures, what they hold, and the tool for taking bricks apart. Same as
-- NOT_IN_THE_SHIP.
delete from unprintable_parts u using projects pj
where pj.id = u.project_id and pj.kind = 'falcon' and u.elem in ('4498713', '4609050', '4632767', '4653753', '4654448', '6051334', '6058788', '6063666', '6063675', '6075237', '6078373', '6117858', '6122095', '6122096', '6124646', '6124903', '6124907', '6124928', '6125647', '6127307', '6127357', '6127399', '6127401', '6138412', '6159776', '6194148', '6195427', '6195431', '6195440', '6195443', '6195451', '6195522', '6195524');
