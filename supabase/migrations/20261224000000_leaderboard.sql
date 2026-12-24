-- Leaderboard schema (see docs/leaderboard.md). Applied by .github/workflows/supabase.yml.
-- One board per map x car x downforce. A map is a daily ('daily-12') or a permanent track ('ardena'; more get added
-- to src/core.js over time, and the server learns them from the same core build).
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
  map        text not null check (map ~ '^(daily-[0-9]+|[a-z0-9-]{1,32})$'),  -- 'daily-12' or a permanent track id
  day        int references days(day),        -- set for dailies, null for permanent tracks
  car        text not null check (car in ('gt','formula','hatch')),
  aero       text not null check (aero in ('low','medium','high')),            -- downforce
  player     uuid not null,                   -- random id made by the browser, not personal data
  name       text not null check (char_length(name) between 1 and 18),         -- not word-filtered (Colton's call)
  hidden     boolean not null default false,  -- set by hand in the dashboard to take a run off the board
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
  check ((day is null) = (map !~ '^daily-')),
  unique (map, car, aero, player)             -- one best per player per board
);
create index runs_board on runs (map, car, aero, status, time_ms, time, created_at);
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
-- Every board: times show the moment they're checked. Ranks per map x car x downforce.
create view board as
  select map, day, car, aero, name, time, time_ms, splits, spins, created_at,
         rank() over (partition by map, car, aero order by time_ms, time::float8, created_at) as rank
  from runs where status in ('ok','mismatch') and not hidden;
-- Past dailies for the archive picker: number, date, whether it's final, and how many ran it.
create view dailies as
  select d.day, d.opens_at, d.opens_at + interval '24 hours' as closes_at,
         now() >= d.opens_at + interval '24 hours' as final,
         (select count(*) from runs r where r.day = d.day and not r.hidden) as runs
  from days d where d.opens_at <= now();
-- Fastest routes: the plan codes of the top 20 on each daily board, only once that daily has closed, so nobody
-- can copy a line while the board is live. Permanent tracks never close, so their plans stay hidden.
create view routes as
  select x.map, x.day, x.car, x.aero, x.rank, x.name, x.time, x.fmt, x.code
  from (select r.*, rank() over (partition by map, car, aero order by time_ms, time::float8, created_at) as rank
        from runs r where status in ('ok','mismatch') and not hidden and day is not null) x
  join days d on d.day = x.day
  where now() >= d.opens_at + interval '24 hours' and x.rank <= 20;
-- Tracks of closed dailies, so the game can draw and re-run a revealed route.
create view closed_days as
  select day, track, pro from days where now() >= opens_at + interval '24 hours';
grant select on today_track, board, dailies, routes, closed_days to anon;

-- Daily cleanup, called by the nightly workflow. Daily runs older than 90 days are deleted except each board's
-- top 20, which are kept for good so old routes stay viewable. Permanent-track boards are never trimmed.
-- Rate keys are kept 2 days.
create function cleanup() returns void language sql security definer as $$
  delete from runs where id in (
    select id from (select id, day, rank() over (partition by map, car, aero order by time_ms, time::float8, created_at) rk
                    from runs where day is not null and status in ('ok','mismatch') and not hidden) x
    where x.day < (select max(day) from days where opens_at <= now()) - 90 and x.rk > 20);
  delete from runs where day is not null and day < (select max(day) from days where opens_at <= now()) - 90
    and (status = 'rejected' or hidden);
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
  insert into runs (map, day, car, aero, player, name, fmt, core, code, time, time_ms, splits, spins, status, detail)
  select r->>'map', (r->>'day')::int, r->>'car', r->>'aero', (r->>'player')::uuid, r->>'name', r->>'fmt', r->>'core', r->>'code',
         r->>'time', (r->>'time_ms')::int, r->'splits', (r->>'spins')::int, r->>'status', r->'detail'
  on conflict (map, car, aero, player) do update set name = excluded.name, fmt = excluded.fmt, core = excluded.core,
    code = excluded.code, time = excluded.time, time_ms = excluded.time_ms, splits = excluded.splits, spins = excluded.spins,
    status = excluded.status, detail = excluded.detail, created_at = now()
  where excluded.time_ms < runs.time_ms or (excluded.time_ms = runs.time_ms and excluded.time::float8 < runs.time::float8);
$$;
-- A player's rank and the board size, without exposing player ids.
create function rank_of(m text, c text, a text, p uuid) returns table (rank bigint, of_n bigint) language sql security definer as $$
  with b as (select player, rank() over (order by time_ms, time::float8, created_at) rk from runs
             where map = m and car = c and aero = a and status in ('ok','mismatch') and not hidden)
  select (select rk from b where player = p), (select count(*) from b);
$$;
revoke execute on function rate_hit(text, bigint), best_run(jsonb), rank_of(text, text, text, uuid) from public, anon, authenticated;
grant execute on function rank_of(text, text, text, uuid) to anon;   -- the game asks "my rank" with its own random id

-- Feedback from the in-game form. The browser can only insert, through send_feedback; nobody can read it with the anon key.
create table feedback (
  id         bigint generated always as identity primary key,
  kind       text not null check (kind in ('bug','idea','other')),
  message    text not null check (char_length(message) between 10 and 1000),
  name       text check (char_length(name) <= 18),
  plan       text check (char_length(plan) <= 8192),    -- optional, only if the player ticks "attach my plan"
  context    jsonb not null,                            -- { core, screen, track, car, viewport, browser }
  issue      int,                                       -- GitHub issue it was collected into
  created_at timestamptz not null default now()
);
alter table feedback enable row level security;
create index feedback_new on feedback (created_at) where issue is null;
-- Rate limiting needs the request's IP, so the in-game form posts to a tiny "feedback" Edge Function that
-- computes the daily-salted key (as submit does) and then calls this with the service role.
create function send_feedback(f jsonb, k text) returns void language plpgsql security definer as $$
begin
  if rate_hit('fb:' || k, extract(epoch from now())::bigint / 3600) > 5 then raise exception 'rate limited'; end if;
  insert into feedback (kind, message, name, plan, context)
  values (f->>'kind', f->>'message', nullif(f->>'name', ''), nullif(f->>'plan', ''), coalesce(f->'context', '{}'::jsonb));
end $$;
revoke execute on function send_feedback(jsonb, text) from public, anon, authenticated;

-- The service role (Edge Functions and the nightly job) gets exactly what it uses. The project is created with
-- "grant API access to new tables automatically" off, so nothing is granted by default, and the revokes above
-- removed the functions' default PUBLIC execute right.
grant select, insert, update, delete on days, runs, rate, feedback to service_role;
grant usage on all sequences in schema public to service_role;
grant execute on function cleanup(), rate_hit(text, bigint), best_run(jsonb), rank_of(text, text, text, uuid), send_feedback(jsonb, text) to service_role;
