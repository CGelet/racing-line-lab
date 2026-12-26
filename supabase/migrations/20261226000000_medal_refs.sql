-- Medal reference times per car (tools/medal-refs.js), so the browser no longer needs the day's pro line while the
-- day is open: the pro line is the near-optimal route, and it now shows only once the day has closed, like the Pro
-- ghost's code and the top routes. { "gt": { "t": 46.0, "sec": [s1, s2, s3] }, "formula": {...}, "hatch": {...} }
alter table days add column medals jsonb;

-- Same columns in the same order (pro is null until the day closes), plus medals at the end. A day whose medals
-- haven't been filled in yet (just after this migration, until tools/publish-days.js runs) still sends its pro line,
-- so the page never shows medal times worked out without either.
create or replace view today_track as
  select day, opens_at, track,
         case when now() >= opens_at + interval '24 hours' or medals is null then pro end as pro,
         core, medals
  from days
  where opens_at <= now() and opens_at > now() - interval '3 days';
