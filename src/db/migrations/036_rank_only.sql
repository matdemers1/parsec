-- Projects are ranked by the owner's list order alone: drop the high/normal/low priority.
-- Re-rank first so today's effective order (priority, then list order) is kept.
update projects set rank = r.n
from (
  select id, row_number() over (order by case priority when 'high' then 0 when 'normal' then 1 else 2 end, rank, id) as n
  from projects
) r
where r.id = projects.id;

alter table projects drop column priority;
