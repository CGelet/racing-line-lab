-- Daily leaderboard schema (design sketch, see docs/leaderboard.md). Not applied anywhere yet.
-- Row Level Security is on for every table. The browser (anon key) may only read the public views below;
-- every write goes through the submit Edge Function or the nightly workflow, which use the service-role key.

-- Daily tracks made from the secret seed by the nightly workflow, ahead of time. Hidden until they open.
create table days (
  day        int primary key,                 -- Daily #N
  opens_at   timestamptz not null,            -- 00:00 America/New_York on that date
  track      jsonb not null,                  -- { name, width, pts } as dailyTrack returns it
  pro        text not null,                   -- encoded pro line (dailyEncode)
  core       text not null                    -- short hash of src/core.js that made it
);
alter table days enable row level security;

create table runs (
  id         bigint generated always as identity primary key,
  day        int  not null references days(day),
  car        text not null check (car in ('gt','formula','hatch')),   -- one board per day per car
  aero       text not null check (aero in ('low','medium','high')),
  player     uuid not null,                   -- random id made by the browser, not personal data
  name       text not null check (char_length(name) between 1 and 18),
  fmt        text not null,                   -- plan format, e.g. RLL2
  core       text not null,                   -- core hash that verified it
  code       text not null check (char_length(code) <= 8192),        -- the plan, so any run can be re-checked
  time       text not null,                   -- official lap time, exact String(double)
  time_ms    int  not null,                   -- rounded, for ordering and display
  splits     jsonb not null,                  -- exact strings
  spins      int  not null,
  status     text not null check (status in ('ok','mismatch','rejected')),
  detail     jsonb,                           -- the client's claim when it differed from the official result
  created_at timestamptz not null default now(),
  unique (day, car, player)                   -- one best per player per board
);
create index runs_board on runs (day, car, status, time_ms, time, created_at);
create index runs_age on runs (created_at);
alter table runs enable row level security;

-- Rate limiting by HMAC(daily salt, ip): never the ip itself. Rows older than 2 days are deleted.
create table rate (
  key   text not null,
  hour  bigint not null,
  count int not null,
  primary key (key, hour)
);
alter table rate enable row level security;

-- What the browser may read. Views run with the owner's rights, so they expose only these columns and rows.
create view today_track as
  select day, opens_at, track, pro, core from days
  where opens_at <= now() and opens_at > now() - interval '3 days';
create view board as
  select day, car, aero, name, time, time_ms, splits, created_at,
         rank() over (partition by day, car order by time_ms, time, created_at) as rank
  from runs where status in ('ok','mismatch');
grant select on today_track, board to anon;

-- Daily cleanup, called by the nightly workflow: keep 90 days of runs and 2 days of rate keys.
create function cleanup() returns void language sql security definer as $$
  delete from runs where created_at < now() - interval '90 days';
  delete from rate where hour < extract(epoch from now())::bigint / 3600 - 48;
$$;
revoke execute on function cleanup() from public, anon, authenticated;

-- Helpers for the submit function (service role only).
create function rate_hit(k text, h bigint) returns int language sql security definer as $$
  insert into rate (key, hour, count) values (k, h, 1)
  on conflict (key, hour) do update set count = rate.count + 1 returning count;
$$;
-- Insert a run, or replace the player's run on that board only if the new one is faster.
create function best_run(r jsonb) returns void language sql security definer as $$
  insert into runs (day, car, aero, player, name, fmt, core, code, time, time_ms, splits, spins, status, detail)
  select (r->>'day')::int, r->>'car', r->>'aero', (r->>'player')::uuid, r->>'name', r->>'fmt', r->>'core', r->>'code',
         r->>'time', (r->>'time_ms')::int, r->'splits', (r->>'spins')::int, r->>'status', r->'detail'
  on conflict (day, car, player) do update set aero = excluded.aero, name = excluded.name, fmt = excluded.fmt, core = excluded.core,
    code = excluded.code, time = excluded.time, time_ms = excluded.time_ms, splits = excluded.splits, spins = excluded.spins,
    status = excluded.status, detail = excluded.detail, created_at = now()
  where excluded.time_ms < runs.time_ms or (excluded.time_ms = runs.time_ms and excluded.time::float8 < runs.time::float8);
$$;
-- A player's rank and the board size, without exposing player ids.
create function rank_of(d int, c text, p uuid) returns table (rank bigint, of_n bigint) language sql security definer as $$
  with b as (select player, rank() over (order by time_ms, time, created_at) rk from runs
             where day = d and car = c and status in ('ok','mismatch'))
  select (select rk from b where player = p), (select count(*) from b);
$$;
revoke execute on function rate_hit(text, bigint), best_run(jsonb), rank_of(int, text, uuid) from public, anon, authenticated;
grant execute on function rank_of(int, text, uuid) to anon;   -- the game asks "my rank" with its own random id
