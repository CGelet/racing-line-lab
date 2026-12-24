-- Pro ghosts (see docs/leaderboard.md): for each daily, a drivable plan on its pro line for every car and downforce,
-- made by tools/pro-ghost.js when the nightly job stores the day. { "gt|medium": { "time": "...", "code": "RLL1-..." } }
alter table days add column ghosts jsonb;

-- The board's "Pro" row: its time shows while the daily is open, its code (the line itself) only once it has closed,
-- so nobody can copy the optimal line during the day.
create view pro_board as
  select 'daily-' || d.day as map, d.day, split_part(g.key, '|', 1) as car, split_part(g.key, '|', 2) as aero,
         g.value ->> 'time' as time,
         case when now() >= d.opens_at + interval '24 hours' then g.value ->> 'code' end as code
  from days d, jsonb_each(d.ghosts) g
  where now() >= d.opens_at;
grant select on pro_board to anon;
