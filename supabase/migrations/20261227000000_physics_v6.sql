-- Physics version 6 (realistic slides, Dec 27 2026). Times set on the old physics aren't comparable with the new
-- ones (the old slide model let late braking pay), so today's daily board and the permanent-track boards start
-- fresh. Closed dailies keep their final boards: they were run and judged on the physics of their day.
-- Nothing is lost: the moved runs are kept in runs_physics5, which only the service role can read, so they can be
-- put back if this change is rolled back:
--   delete from runs where day is null or day >= 5;
--   insert into runs overriding system value select * from runs_physics5;
create table runs_physics5 as
  select * from runs where day is null or day >= (select max(day) from days where opens_at <= now());
alter table runs_physics5 enable row level security;
revoke all on runs_physics5 from public, anon, authenticated;
grant select, insert, delete on runs_physics5 to service_role;
delete from runs where id in (select id from runs_physics5);
