-- Physics version 7 (Dec 28 2026): after running wide the car steers back to its line using spare grip (no free
-- float back), big slides carry onto the run-off, sliding friction holds the drift in, and each car has its own peak
-- band and sliding grip. Times on physics 6 aren't comparable, so the permanent-track boards and today's daily board
-- start fresh. Released at midnight as Daily #6 opened, so Daily #5 closed on the physics it was run on and keeps its final board.
-- Nothing is lost: the moved runs are kept in runs_physics6, which only the service role can read, so they can be
-- put back if this change is rolled back:
--   delete from runs where day is null or day >= 6;   -- the physics 7 runs
--   insert into runs overriding system value select * from runs_physics6;
create table runs_physics6 as
  -- day 6 at the earliest, so a run that starts a few seconds early can't touch Daily #5's board
  select * from runs where day is null or day >= greatest(6, (select max(day) from days where opens_at <= now()));
alter table runs_physics6 enable row level security;
revoke all on runs_physics6 from public, anon, authenticated;
grant select, insert, delete on runs_physics6 to service_role;
delete from runs where id in (select id from runs_physics6);
