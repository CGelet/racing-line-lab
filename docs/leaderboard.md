# Going public: playracingline.com, Cloudflare Pages, and free leaderboards (draft)

Status (2026-12-24): the Supabase project exists (East US) and its secrets are in the repo. `.github/workflows/supabase.yml` deploys the schema, the submit and feedback Edge Functions and the server dailies on every push to main that touches them, and after midnight merges. The game's leaderboard and feedback screens are built and stay hidden until Cloudflare Pages gets `RLL_SUPABASE_URL` and `RLL_SUPABASE_ANON` (the go-live switch, see "What Colton does").

## Decisions so far

- **Homelab-agnostic (Colton, 2026-12-23).** Nothing runs on, or connects to, Colton's home network: no self-hosting, no Cloudflare Tunnel, no database at home. Everything is Cloudflare + Supabase + GitHub, so it keeps working whoever maintains it.
- **Truly externally hosted under its own domain: `playracingline.com`** (Colton owns it, 2026-12-24), not `cgelet.github.io/racing-line-lab`.
- **Free to run.** The only cost is the domain (about $10–15 a year).
- **Instant checking (design A), decided 2026-12-23.** Every posted run is re-run by the Edge Function before it reaches the board; the nightly job re-checks everything as a safety net.
- **One global release: 00:00 America/New_York for everyone, decided 2026-12-23.** Same moment as `nightly.yml`'s midnight release.
- **No monetisation.** No ads, donations or paid extras; the privacy statement stays as written.
- **Release cadence unchanged:** merges to main still ship at once (Cloudflare Pages builds every push), and labelled PRs still ship at midnight.
- **CI runs only the tests that cover changed files** (see "Actions minutes").
- **A feedback page** in the game, stored in the same Supabase project (see "Feedback").
- **Boards per map × car × downforce (2026-12-24),** picked with three dropdowns. Every daily and every permanent track has boards, and more permanent tracks will be added for play outside the dailies (see "Boards and the leaderboard screen").
- **Names are free text with a short filter (Colton, 2026-12-25, before sharing more widely; replaces "no word filter" from 2026-12-24).** Mild swearing is allowed; slurs, hate terms and explicit sexual words are refused. Invisible and control characters are removed; a run can still be hidden by hand.
- **A Post button, not automatic (2026-12-24).** After a lap the player chooses to post it; a posted time is checked and on the board at once.
- **Fastest routes are revealed when a daily closes:** after its 24 hours, anyone can load the top lines on that daily's boards.
- **Built for a large public audience.** The repo goes private. The game's code still ships to every browser, so secrecy isn't the protection; the server re-running every plan is.

## The pieces

```
                 playracingline.com
Player's browser ───────────────────────────► Cloudflare Pages      the game (static files), free, any traffic
       │
       │  read: today's track, board, my rank         (Postgres views, no function call)
       │  write: POST a run                          (Edge Function)
       ▼
   Supabase (free plan) ─ Postgres + Edge Functions
       ▲
       │  nightly: make tomorrow's track from the secret seed, re-check every run, clean up old rows
 GitHub Actions (nightly.yml)
```

| Part | Service | Free allowance that matters | Our expected use |
|---|---|---|---|
| Game files | Cloudflare Pages | Unlimited traffic; 500 builds a month; private repos fine ([limits](https://developers.cloudflare.com/pages/platform/limits/)) | ~30–60 builds a month |
| Database | Supabase Postgres | 500 MB per project ([pricing](https://supabase.com/pricing)) | ~300 bytes a run; 90 days of 10,000 runs a day is ~270 MB |
| Lap checks | Supabase Edge Functions | 500,000 calls a month, **2 s CPU** per request ([limits](https://supabase.com/docs/guides/functions/limits)) | One call per posted lap, 20–90 ms CPU each |
| Daily jobs | GitHub Actions | 2,000 minutes a month on a private repo | See "Actions minutes" below |

Why Supabase instead of Cloudflare Workers: a lap check needs about 14 ms of CPU on a warm server and about 90 ms on a cold one. Workers Free allows 10 ms per request and enforces it (error 1102) ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)). Supabase allows 2 s, and also gives us the database. Leaderboard *reads* go straight to Postgres views, so they don't use up function calls.

Measured on dev-vm (Node 22, deterministic core), in ms per check:

| Step | Typical | Worst | Cold (first run) | Cached per day? |
|---|---|---|---|---|
| Generate the day's track | 4.3 | 14 | 46 | yes: the nightly job stores it |
| Centreline and turns | 3.7 | 11 | 22 | partly |
| Build the player's line | 5.7 | 19 | 45 | no |
| Simulate the lap | 8.2 | 20 | 48 | no |

## When runs are checked: instant (chosen) or nightly

Both are free. They differ in what the board shows during the day.

| | **A. Instant** (recommended) | **B. Nightly** |
|---|---|---|
| On posting | The Edge Function re-runs the plan and stores the **server's** time | The player's claimed time is stored straight away, marked "unverified" |
| What the board shows | Only checked times | Claimed times all day; a faked time is visible until the night's check |
| At night | Re-checks everything anyway (a safety net, and catches any core-version bug) | The nightly job re-runs every run in Node; fakes are removed and that player id is barred from the board |
| Server code | One Edge Function | **None.** The browser inserts directly into a locked-down table (RLS insert policy plus SQL checks), so any free database works |
| Free limits that apply | Supabase 500,000 calls a month | GitHub Actions minutes (see below) |
| Nightly CPU at 10,000 runs a day | ~2 min | ~8–10 min |

- B is simpler, and it would even work with Cloudflare D1 and a tiny Worker (an insert fits easily under Workers Free's 10 ms), because nothing heavy runs per request.
- A's advantage is that nobody, at any point, sees a faked time on the board. With lots of players, a fake time at #1 for most of a day is the thing people notice and screenshot.
- A middle ground for B: also check the top 20 of each board every hour. That keeps the visible top clean for a few Actions minutes an hour.
- Either way the nightly job re-checks every run, so the **final** board for a day is always verified.

## Supabase free-plan catches

- **Pausing:** a free project pauses after a week with too little database activity ([project pausing](https://supabase.com/docs/guides/platform/free-project-pausing)). A daily game, plus the nightly job writing tomorrow's track, keeps it active. If it ever pauses, the game falls back to the built-in daily (offline mode, not on the board), and the project is resumed from the dashboard.
- **Two active free projects per account.**
- **No backups on the free plan.** The nightly job exports the last day's runs as a workflow artifact, which is enough for a game.
- If it outgrows the free plan, Supabase Pro is $25 a month. That's the upgrade path, not a need today.

## Daily tracks from a secret seed (fairness)

Today every device generates the daily from its own date, so anyone can generate tomorrow's track today and optimise a plan overnight.

- The nightly workflow generates the track for day N+1 from `RLL_DAILY_SECRET` (a GitHub secret), computes its pro line (~16 s), and writes both to the `days` table with `opens_at`.
- The `today_track` view only returns rows whose `opens_at` has passed, so tomorrow's track isn't readable anywhere public.
- **One global release time.** With a server-held track, "local midnight" would let anyone in a time zone east of you play first, or move their clock to UTC+14. So the daily opens for everyone at **00:00 America/New_York**, the same moment `nightly.yml` releases updates, and each board closes 24 hours later. This changes today's behaviour (each device switches at its own local midnight). Decided: global midnight Eastern.
- Offline, or if Supabase is unreachable: the game uses the built-in generator (as now), marks the run "practice", and doesn't offer posting.

## Boards and the leaderboard screen

A board is one **map × car × downforce**: 3 cars × 3 downforce levels = 9 boards per map. Each player keeps one best per board.

**The screen: three dropdowns across the top.**

```
 [ Map: Daily #14 · today ▾ ]  [ Car: GT ▾ ]  [ Downforce: Medium ▾ ]
 LIVE · closes in 6 h 12 m · 1,284 drivers
  1  apexhunter      1:02.418
  2  …
 ─────────
 412  you            1:05.902   ← always shown, even off the first page
```

- **Car and Downforce** start on whatever the player last raced, so the board they land on is the one they just posted to.
- **Map** has two groups:
  - **Daily:** "Today · Daily #14" (live, with a countdown to close), "Yesterday · Daily #13" (final, routes visible), then "Past dailies…", which opens a scrolling list from the `dailies` view: number, date, number of drivers, and the winning time for the current car and downforce. A date picker isn't worth it; nobody looks for a daily by date.
  - **Tracks:** every permanent track (Ardena, Coastline, Kestrel, and new ones as they're added). These boards never close.
- **Badges:** **LIVE** (counting down) on today's daily, **FINAL** on closed dailies, nothing on permanent tracks.
- **Fastest routes (closed dailies only):** each of the top 20 rows gets a **Load line** button. It opens that daily with the line drawn in the editor so the player can watch it drive or race against it. Until a daily closes its plans are never sent to browsers, so a live line can't be copied.
- **Permanent tracks:** times only; their plans are never revealed (decided 2026-12-24: those boards never close, so a revealed #1 line would just be copied).
- **After a run:** the result screen shows a **Post to leaderboard** button when the lap beats the player's best on that board (otherwise "Your best here: 1:05.902"). After posting: "Posted · #412 of 1,284 · Daily #14 · GT · Medium" with a "View board" link.
- **First post:** pressing Post the first time asks for a name (kept in localStorage, changeable in settings).
- **Offline or Supabase paused:** the board says "Leaderboard offline", the game is otherwise unchanged.

Size check: one row per player per board, about 300 bytes. 10,000 players on 9 boards of one permanent track is 27 MB. Dailies are trimmed after 90 days to their top 20 per board (180 rows, ~54 KB a day, ~20 MB a year), so 500 MB holds several permanent tracks plus years of daily history.

## API (all through Supabase)

Reads go through PostgREST with the public anon key, which is safe to ship in the page because Row Level Security only exposes the two views and one function:

| Call | Returns |
|---|---|
| `GET /rest/v1/today_track?order=day.desc&limit=1` | `{ day, opens_at, track, pro, core }` |
| `GET /rest/v1/board?map=eq.daily-12&car=eq.gt&aero=eq.medium&order=rank&limit=50` | `rank, name, time, splits, spins` (no player ids). `map` is `daily-N` or a track id like `ardena` |
| `GET /rest/v1/dailies?order=day.desc&limit=30` | `day, opens_at, closes_at, final, runs`, for the past-dailies picker |
| `GET /rest/v1/routes?map=eq.daily-11&car=eq.gt&aero=eq.medium&order=rank` | top 20 `rank, name, time, fmt, code`, **only for dailies that have closed** |
| `POST /rest/v1/rpc/rank_of` `{ m, c, a, p }` | `{ rank, of_n }` for the player's own random id |
| `POST /functions/v1/submit` (A) or `POST /rest/v1/runs` (B) | see below |

Submit body: `{ map, car, aero, fmt: "RLL1", code, core, claimed: { time, splits[], spins }, player, name }`. A daily (`daily-N`) only takes runs while it's open (24 hours plus an hour's grace); a permanent track always does, and the server knows a track once a release adds it to `src/core.js`.

- **Exact numbers:** `time` and `splits` are sent as exact strings (`String(number)` round-trips a double). Rounding to ms is only for display.
- **`player`:** a random UUID the game makes once and keeps in localStorage. It's not personal data. It lets the server keep one best per player per board and answer "my rank". Forging one only lets someone post as another random id, never change someone else's time.
- **Ties:** equal times rank by who posted first.

### Verification rule (both designs)

1. Refuse if `core` (a short hash of `src/core.js` stamped by the build) isn't the server's, with "the game was updated, reload". The function and the game deploy from the same commit, so this only happens to a tab left open across a release.
2. Decode the plan with the same core function the game uses, then apply the same clamps.
3. Run `scorePlan` (prerequisite 3).
4. **Exact match** of time, every split and spins → `ok`.
5. Anything different: the server's result is the official one (A stores it as `mismatch`; B removes a claim that's faster than its real result and bars that player id), the claim is kept in `detail`, and a counter is bumped. With deterministic physics (PR #8) an honest player never mismatches, so the nightly job opens a GitHub issue if one appears without an obvious fake.
6. A DNF → refused ("The lap did not finish"). There is no lower time floor: the server re-drives the plan itself, so a claimed time that's too fast just gets the server's real time.

## Anti-cheat and abuse limits

- **Payload:** 8 KB at most. **Markers:** 80 at most, each clamped like the game's `cleanMarks`. **Line offsets:** 150 m at most, like `parseCode`.
- **The plan is the proof:** every plan is re-run, so an impossible time never stays on the board.
- **Rate limit:** 60 posts an hour per network (IP) and 20 an hour per player id, so one browser can't use a whole shared network's allowance and a school or office can still play together. Posting is a button press, and the button is only offered for a lap that beats the player's own best on that board, so normal play stays far below this. The key is `HMAC(daily salt, ip)`, with the salt derived from `RLL_SECRET` and the UTC date, so keys can't be linked across days (player ids are hashed the same way). Raw IPs are never stored, and keys are deleted after 2 days. (B without a function rate-limits per player id in SQL instead; weaker, since ids are free to make.)
- **Names:** free text, 18 characters at most. `badName` in the submit function refuses slurs, hate terms and explicit sexual words ("Please pick a different name"), checked on a folded copy so look-alike digits, accents, spacing and long letter runs don't get around it; short terms only match as whole words, to spare names like Scunthorpe or Torpedo. Invisible and control characters (zero-width spaces, right-to-left overrides, newlines) are stripped because they break the layout or fake a blank name. To take a run down, set `hidden = true` on it in the Supabase table editor; it disappears from every board, rank and route.
- **Not prevented:** someone using an optimiser to find a near-perfect plan. It's still a legal plan in a planning game. Hiding tomorrow's track stops pre-solving.

## Feedback

A **Feedback** screen in the game (from the menu and the Help page), stored in the same Supabase project.

- **Form:** a type (Bug / Idea / Other), a message (10–1,000 characters), and an optional "attach my current plan" tick that adds the plan code, so a bug can be replayed exactly. An optional name; no email field (nothing to protect, and players who want a reply can leave a nickname).
- **Sent automatically with it:** game version (core hash), the screen it came from, track/car, screen size and browser name. No IP, no account.
- **Storage:** a `feedback` table with RLS. The browser can **insert only** (it can never read anyone's feedback) through a `send_feedback` function that checks lengths and rate-limits (5 an hour per client, same daily-salted key as runs). A hidden honeypot field drops simple spam bots.
- **Reading it:** the nightly job collects the day's new feedback into **one GitHub issue** in the (private) repo, labelled `feedback`, with a link per item to replay an attached plan; Colton can also browse the table in the Supabase dashboard. Bugs can then go straight into the normal `claude/` branch → PR flow.
- **Retention:** feedback is deleted after 180 days, or when its issue is closed, whichever comes later.
- **Before Supabase exists:** the screen can be built and shown with a "coming soon" note, or left out until phase 2. Not via GitHub issues directly: once the repo is private, players can't open them.

## Privacy statement (for the help page)

> Posting a lap stores the name you enter, your plan, your time and a random ID made by your browser. Your name and time are shown on the board at once; when a daily closes, the plans of the top 20 on each of its boards can be viewed by anyone. Feedback stores what you write, the game version and your browser and screen size, plus your plan if you choose to attach it. Your IP address is never stored; a scrambled one-day key is kept for two days to stop spam. Daily runs are deleted after 90 days, except the top 20 on each board, which stay so old routes can be viewed; feedback is deleted after 180 days.

## Prerequisites in the code (before the leaderboard)

1. ✅ **Deterministic physics** (PR #8), with **Deno** (Supabase's runtime, 2.1 and latest) in the determinism check (PR #14): 0 differing game results.
2. ✅ **Plan format:** `RLL1` codes with the original adaptive nodes (the three-handle redesign, PR #11, was dropped on 2026-12-24). Submissions carry `fmt`, so a later format can be added.
3. ✅ **One scoring function** shared by the game and the server (PR #14): `CORE.encodePlan`, `decodePlan`, `canonPlan`, `scorePlan(track, car, aero, plan)` → `{ time, splits, spins, dnf }`.
4. ✅ **The game scores the canonical plan** (PR #14): it drives the plan its code gives back, so the watched lap, the code and a server check agree exactly.
5. ✅ **Seeded daily generator** (PR #15): `dailyTrack(n, hint, seed)` plus `tools/daily-seed.js`, which derives each day's seed as `HMAC-SHA256(RLL_DAILY_SECRET, day)` and prints the `days` row. The public seed stays for offline practice.
6. **Speed pass (optional):** the per-day work moves to the nightly job, and the line build is the next biggest cost. Any speed-up must keep the fingerprint test bit-identical.

## Actions minutes on a private repo

Private repos get 2,000 free minutes a month, and **macOS runners count 10×**. Today every push runs CI (~4 min) and Determinism (3 Linux jobs plus a ~5 min macOS job, so ~60 billed minutes). That would run out in about 30 pushes.

- **Only test what changed** (decided). A small first job looks at the changed files and the heavy jobs run only when their inputs changed; skipped jobs count as passed, so the midnight release still sees green checks:
  - unit tests: `src/core.js`, `src/daily-pro.js`, `tests/**`, `tools/**`
  - build + browser tests: `src/**`, `e2e/**`, `scripts/**`, `playwright.config.js`, `package*.json`
  - every-browser determinism (macOS included): `src/core.js`, `src/daily-pro.js`, `tests/fingerprint.js`, `tools/*fingerprint*`, `e2e/determinism.spec.js`, plus once a week
  - any workflow file changed → everything runs
  - the deploy itself still runs `npm test` before publishing
- `nightly.yml`: a few minutes a night (A), or about 10 minutes at 10,000 runs a day (B). The hourly top-20 check for B would add about 60–90 minutes a month.
- Pro-line top-ups go away with the server-held seed (the nightly job makes one pro line a night, ~16 s).
- Cloudflare Pages builds the site itself, so the GitHub Pages deploy workflow is retired.
- Budget at 10,000 runs a day: A ≈ 300–500 minutes a month; B ≈ 500–700. Both fit in 2,000 with room for normal development.

## Moving off `cgelet.github.io`

GitHub Pages stops on a private repo (on the free GitHub plan), and the old URL's path is the repo name. To keep friends' links working:

1. Rename this repo (for example to `rll-game`) and make it private.
2. Create a new tiny **public** repo named `racing-line-lab` holding only a redirect page (`<meta http-equiv="refresh">` plus a link) to the new domain, served by GitHub Pages. Shared challenge codes in the URL fragment are carried over by a one-line script.
3. Old links keep working forever, and nothing else of the game stays public.

## What Colton does, in order

Each phase works on its own. Stop after any phase.

**Phase 1: own domain (about 30 minutes)**
1. Create a free Cloudflare account at dash.cloudflare.com. Turn on two-factor authentication.
2. `playracingline.com` is already registered at Cloudflare, so its DNS is there and there's nothing to do here.
3. Workers & Pages → Create → Pages → **Connect to Git** → authorise GitHub for **only** the racing-line-lab repo → select it.
   - Production branch: `main`. Build command: `npm run build`. Output directory: `dist`. Environment variable `NODE_VERSION=22`.
4. In the new project → Custom domains → add the domain (and `www`, redirecting to it). DNS is set automatically because the domain is on Cloudflare.
5. Tell Claude. Claude then opens PRs for the redirect repo, the Actions-minutes changes, and pointing `nightly.yml` at Cloudflare's build (it deploys from every push to main, including the midnight merges, so the Pages deploy step goes).
6. After that works: rename the repo and make it private (Settings → General → Danger zone). Cloudflare keeps building it.

**Phase 2: Supabase (about 20 minutes; the code prerequisites have landed, so this can start)**
1. Create a free account at supabase.com (sign in with GitHub, or email plus two-factor).
2. New project: name `racing-line-lab`, region **East US**, a strong database password (save it in your password manager).
3. Collect these values (Project Settings → API / General; Account → Access Tokens):
   - Project URL and **anon** key: public, they go in the game build.
   - Project ref.
   - **service_role** key: secret, never in the page.
   - A personal access token for deploys.
4. Add repo secrets (racing-line-lab → Settings → Secrets and variables → Actions):
   - `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`: used by the deploy workflow (`supabase db push` and `supabase functions deploy`, per [Supabase's GitHub Actions guide](https://supabase.com/docs/guides/functions/examples/github-actions))
   - `SUPABASE_SERVICE_ROLE_KEY`: the nightly job writes tomorrow's track and the check results
   - `RLL_SECRET` and `RLL_DAILY_SECRET`: two different random strings, for example from `openssl rand -hex 32` on your own machine
5. Tell Claude. Claude opens the PR that adds the deploy workflow, the schema and (for A) the function. The first deploy runs from Actions, and no secret ever reaches dev-vm.

**Phase 3: switch on**
1. Claude checks the deployed backend end to end (a real posted lap, the board, feedback) and sends a preview.
2. Cloudflare → Workers & Pages → the project → Settings → Variables and Secrets → **Production** → add two plain-text variables: `RLL_SUPABASE_URL` = `https://<project-ref>.supabase.co` and `RLL_SUPABASE_ANON` = the anon key. Both are public. Never put the service_role key here.
3. Deployments → Retry the latest production deployment (or merge anything). The next build has the leaderboard on.
4. To switch it off again: delete the two variables and redeploy.

## Decisions on the open questions (2026-12-24)

- Domain: `playracingline.com`, registered at Cloudflare.
- Names: free text, no word filter.
- Boards: map × car × downforce; dailies and permanent tracks.
- Posting: a Post button, not automatic.
- Routes: revealed for closed dailies only; permanent tracks never.
- Retention: daily runs deleted after 90 days, except each closed daily's top 20 per board, kept for good so old routes stay viewable. Permanent-track boards kept for good.

## Pro ghosts

Each daily has a **Pro** reference lap on every board (car × downforce): the day's pro line driven as a real plan,
made by `tools/pro-ghost.js` when `tools/publish-days.js` stores the day (it also fills in any stored day without one).
The generator puts a corner marker at each braking zone of the pro line's ideal speed profile, backs off until the lap
is clean (no spins), then raises each corner while it gets faster. It's deterministic, and its code scores to the same
time in the lap checker (tested).

- Stored in `days.ghosts` as `{ "gt|medium": { "time", "code" } }`.
- `pro_board` view: the time while the daily is open; the code (the line itself) only once it has closed, so nobody
  can copy the optimal line during the day. Permanent tracks have no Pro row.
- The board shows it as a purple PRO row in time order; after close it gets Watch and Code buttons.
- After a core change, `publish-days.js` redoes the ghosts of today's and later days whose `days.core` is older (and
  updates `core`), so the Pro time matches the physics the checker runs. Closed days keep theirs.
