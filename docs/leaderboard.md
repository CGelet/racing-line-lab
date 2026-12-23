# Daily leaderboard: requirements and design (draft)

Status: design only. Nothing here is deployed. Nothing is wired into CI. No Cloudflare account, token or resource exists yet.
`worker/` holds a sketch to make the design concrete. It is not built or deployed.

## Decisions so far

- **Homelab-agnostic (Colton, 2026-12-23).** Nothing runs on, or connects to, Colton's home network: no self-hosted API, no Cloudflare Tunnel, no database at home. The whole system is Cloudflare + GitHub, so it keeps working whoever maintains it and wherever they are.
- **Built for a large public audience**, which brings these planned changes:
  - **Private repo.** The game's code still ships to every browser; secrecy is not the protection, server verification is.
  - **Game moves from GitHub Pages to Cloudflare Pages.** GitHub Pages from a private repo needs a paid GitHub plan; Cloudflare Pages builds from a private repo for free and serves any amount of traffic.
  - **Its own domain** (about $10/year) rather than citadel-forge.com, which stays separate from the public game.
  - **Daily track served by the Worker at midnight from a secret seed.** Today each device generates the daily from its date, so anyone can generate tomorrow's track today and optimise a plan overnight. With a server-held seed, the next track doesn't exist anywhere public until it goes live. The game keeps a built-in fallback for offline play, which simply isn't eligible for the board.

## Goal

Players can post their **Daily #N** lap and see where they rank against everyone else on the same track that day.

A posted time must be one the plan really produces. The server re-runs the plan with the same `src/core.js` the game ships, and **the server's result is the official one**.

## Prerequisites (must land first)

1. **Deterministic physics (PR #8).** Every engine must produce bit-identical results (Chrome, Safari, Firefox, Node, and Cloudflare's `workerd`). Only then can the server re-run a plan and reach exactly the player's result, spins included.
   - Add `workerd` to `.github/workflows/determinism.yml`.
   - One way: run `tests/fingerprint.js` with `npx wrangler dev`, or with the `workerd` binary from npm, in CI.
2. **Corner-handles redesign (code format `RLL2`).** The submission carries the plan in the newest code format, plus a format version, so the server never has to guess.
   - The server accepts only the current format.
   - Old `RLL1` codes are converted by the client before submitting.
3. **One scoring function shared by the game and the server.**
   - Today `expand(marks, L)`, the clamping in `parseCode` and the exact `simulate` options for a time trial (`record: true`, `splits: sectorS(line)`, standing start) live in `src/app.html`.
   - Move them into `src/core.js` as `scorePlan(track, car, aero, plan)` → `{ time, splits, spins, dnf }`.
   - The app uses it for the lap the player watches; the server uses it to verify. Then there is one code path and nothing to drift.
4. **Score the canonical plan.**
   - A code rounds the line to 0.5 m and marker positions to 5 decimals, so `simulate(decode(encode(plan)))` can differ slightly from the in-memory plan the player watched.
   - The game must either snap plans to that grid while editing, or run the canonical plan for the lap it shows and submits. Then what you watch equals what you post.
   - This also fixes a small existing mismatch: a challenge's "time to beat" can differ from the sharer's PB.

## Architecture

```
Player's browser (Cloudflare Pages, own domain)  --HTTPS-->  Cloudflare Worker  --binding-->  D1 (SQLite)
                                                           (today's track, submit, ranks)
```
Until the move, the game stays on GitHub Pages (`cgelet.github.io/racing-line-lab`) and the Worker allows that origin.

- **Host:** the free `*.workers.dev` subdomain. It keeps the public game separate from citadel-forge.com, and it needs no DNS or zone access.
- **Code:** the Worker bundles `src/core.js` (as an ES module through a tiny build step) and the leaderboard API.
- **Storage:** D1 holds submissions and rate-limit counters.

### CPU budget (the deciding constraint)

Measured in Node 22 on dev-vm. One verification is: build the day's track, build the line, simulate the lap with sector splits.

| | Daily #1 | #2 | #3 | #10 | #37 |
|---|---|---|---|---|---|
| total, ms | 77 (cold JIT) | 51 | 36 | 30 | 19 |
| lap simulate only, ms | 23 | 13 | 6 | 5 | 4 |

The track part can be cached while the Worker instance stays warm. Even so, a warm re-run is about **5–25 ms**, and a cold one is **50–80 ms**.

| Plan | CPU per request | Fits? |
|---|---|---|
| Workers Free | **10 ms** ([limits](https://developers.cloudflare.com/workers/platform/limits/)) | No: cold requests fail with error 1102 |
| Workers Paid ($5/month minimum, 30 M CPU-ms/month included) | 30 s default, up to 5 min ([pricing](https://developers.cloudflare.com/workers/platform/pricing/)) | Yes, with large headroom |

That leaves two workable designs. Colton picks one:

- **A. Workers Paid, verify immediately (recommended if $5/month is fine).**
  - The Worker re-runs the plan inside the submit request and answers with the official time and rank.
  - At 50 ms per submission, 30 M CPU-ms covers about 600,000 submissions a month before any extra cost.
- **B. Free, verify in batches on GitHub Actions.**
  - The Worker only validates and stores the submission as `pending`, which is cheap (well under 10 ms: JSON parse plus one D1 write).
  - A scheduled workflow in this public repo (free minutes), every ~15 minutes and once after each day closes, does three things:
    - fetches pending runs from a token-protected endpoint
    - re-runs them in Node, which is the reference engine the pro lines are made with
    - posts the verdicts back
  - The board shows verified times, and the player's own pending time is marked "checking".
  - Downsides: a delay of up to ~30 minutes (GitHub starts scheduled jobs late), and one more shared secret.

### Free-tier limits that still apply

**Workers Free** ([limits](https://developers.cloudflare.com/workers/platform/limits/)):
- 100,000 requests a day (resets 00:00 UTC)
- 128 MB memory
- 50 subrequests per request

**D1 Free** ([pricing](https://developers.cloudflare.com/d1/platform/pricing/), [limits](https://developers.cloudflare.com/d1/platform/limits/)):
- 5 M rows read and 100 k rows written a day (resets 00:00 UTC; queries error once a limit is hit)
- 500 MB per database, 5 GB per account

Rows *scanned* count as reads, so every board query must use the index below.

Rough load: 1,000 players a day × a few submissions plus board views is a few thousand writes and well under 100 k reads. That's far inside the limits.

## API

All JSON. CORS allows only `https://cgelet.github.io`. Other origins get no `Access-Control-Allow-Origin`, and preflight is answered only for that origin.

| Method and path | Body / query | Returns |
|---|---|---|
| `POST /v1/runs` | `{ day, car, aero, fmt: "RLL2", code, claimed: { time, splits[], spins }, player, name }` | `{ status: "ok" \| "pending" \| "mismatch" \| "rejected", official: { time, splits, spins }, rank, of }` |
| `GET /v1/board?day=N&car=gt&limit=50` | | `{ day, car, closes_at, rows: [{ rank, name, time, splits, aero }] }` (verified rows only) |
| `GET /v1/me?day=N&car=gt&player=…` | | `{ rank, of, best: { time, splits } }` |
| `GET /v1/pending`, `POST /v1/verdicts` | Bearer `VERIFY_TOKEN` | Design B only: the batch verifier's endpoints |

- **Number format:** `time` and `splits` are sent as exact decimal strings (`String(number)` round-trips a double). Rounding to ms happens only for display.
- **`player`:** a random ID the game makes once and keeps in localStorage. It isn't personal data. It allows "my rank" and keeping one best per player per board. It can be forged, which only lets someone post under another random ID, never another player's time.
- **Ties:** equal times are ranked by who submitted first.

### Verification rule

1. Decode `code` with the same core function the game uses, then apply the same clamps.
2. Run `scorePlan`.
3. **Exact match** of `time`, every split and `spins` against `claimed` → `ok`.
4. If anything differs, the server's result is stored as the official time with status `mismatch`, the claimed values are kept in a `detail` column, and a counter is bumped. With prerequisite 1 in place this should never happen. A mismatch means a bug (an engine difference, or a client running another core version), so it's logged and investigated. The player sees the official time, not an error.
5. DNF, or a lap time below a sanity floor (for example the day's pro-line ideal × 0.9) → `rejected`.

### Core versions across releases

- Day N is live somewhere for about 50 hours: from 00:00 at UTC+14 until 24:00 at UTC−12. The board for day N accepts submissions only in that window (`closes_at`).
- A release that changes the physics (shipped at midnight Eastern by `nightly.yml`) would otherwise change results halfway through someone's day. So:
  - each submission includes `core`, a short hash of `src/core.js` that the build stamps into both the page and the Worker
  - the Worker bundles the current core plus the previous one, and verifies with the one named
  - a run is ranked within its day regardless of version
  - versions older than the previous one are refused with "please reload"
- The Worker deploys from the same commit as Pages, so they never drift.

## Anti-cheat and abuse limits

- **Payload:** at most 8 KB.
- **Plan shape:** must match the track's handle layout for `RLL2`.
- **Markers:** at most 80. Each value is clamped exactly like the game's `cleanMarks`: brake speed 20–300 km/h, length 0–250 m, throttle 10–100 %, position 0–1.
- **Line offsets:** at most 150 m (the same clamp as `parseCode`).
- **Must be a real lap:** the server re-runs everything, so an impossible time can't be posted. The plan *is* the proof.
- **Rate limits:** 30 submissions an hour, 200 a day per client.
  - The client key is `HMAC-SHA256(DAILY_SALT, ip)`, where `DAILY_SALT = HMAC(SECRET, utc_date)`. A new salt each day means yesterday's keys can't be linked to today's.
  - Raw IPs are never stored. Rate rows older than 2 days are deleted.
- **Board size:** one best row per `(day, car, player)`. A new submission replaces it only if it's faster.
- **Names:**
  - At most 18 characters, the same as challenge codes. Trimmed to letters, digits, spaces and `-_.`.
  - If free-text names are chosen, they pass a small built-in word filter, and Colton gets a delete-by-id admin endpoint behind its own token.
- **What this doesn't stop:** someone with an optimiser posting a near-perfect line. It's still a legal plan, so it's a fair score in a planning game.

## Privacy statement (for the game's help page)

> The daily leaderboard stores the name you enter, your plan, your time and a random ID made by your browser. It doesn't store your IP address or any account. A one-day scrambled key is kept for up to two days to stop spam. Boards are kept for 90 days, then deleted.

## Data retention

- `runs` older than 90 days are deleted by a daily cron trigger, or by the batch job in design B.
- `rate` rows older than 2 days are deleted.
- At about 300 bytes a row, even 10,000 runs a day for 90 days is about 270 MB. That's within D1's 500 MB per database. Fewer days can be kept if needed.

## D1 schema

See `worker/schema.sql`. The board query reads the index directly:

```sql
SELECT name, time, splits, aero FROM runs
WHERE day = ? AND car = ? AND status IN ('ok','mismatch')
ORDER BY time_ms, time, created_at LIMIT ?;      -- index: runs_board(day, car, status, time_ms, time, created_at)
```

## Deploy (GitHub Actions)

- A new `leaderboard.yml` workflow runs on push to main when `worker/**` or `src/core.js` changes, and also by hand.
- It uses `cloudflare/wrangler-action` with these repo secrets:
  - `CLOUDFLARE_API_TOKEN`
  - `CLOUDFLARE_ACCOUNT_ID`
  - `RLL_SECRET`, the HMAC salt seed
  - `VERIFY_TOKEN`, design B only
  - `ADMIN_TOKEN`, only if free-text names are chosen
- The workflow pushes the last three to the Worker with `wrangler secret put`.
- D1 migrations run with `wrangler d1 migrations apply --remote`.
- Nothing is deployed from dev-vm, and no token ever reaches it ([GitHub Actions guide](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/), [wrangler-action](https://github.com/cloudflare/wrangler-action)).

### API token scopes

Create a **custom** token. Don't use a global API key. Scope it to Colton's own account only:

| Scope | Permission | Why |
|---|---|---|
| Account | **Workers Scripts: Edit** | upload and deploy the Worker, and set its secrets |
| Account | **D1: Edit** | create the database and apply migrations |
| Account | **Account Settings: Read** | lets wrangler look up the account |

- **No zone permissions:** nothing on citadel-forge.com is touched, because the `workers.dev` route needs none.
- **IP filter:** leave it empty, because GitHub runners use changing IPs.
- **TTL:** optional. A 1-year expiry is a good reminder to rotate.
- Cloudflare's "Edit Cloudflare Workers" template is broader than needed (it includes KV, routes and more). The three rows above are the minimum reported to work for `deploy` plus `d1 migrations` ([example](https://github.com/saxeum/zero/issues/19)). Confirm on the first deploy, and add only what an error names.

## What Colton has to do

1. **Make a Cloudflare account.** The free plan is enough for design B. For design A, add **Workers Paid ($5/month)** under Workers & Pages → Plans.
2. **Choose the `workers.dev` subdomain.** Workers & Pages → Overview (for example `cgelet.workers.dev`).
3. **Create the token.** My Profile → API Tokens → Create Token → Custom token, with the three permissions above, for this account only. Copy it once.
4. **Copy the Account ID.** Workers & Pages → right sidebar.
5. **Add the GitHub secrets.** racing-line-lab → Settings → Secrets and variables → Actions → New repository secret:
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
   - `RLL_SECRET`, a random string, for example from `openssl rand -hex 32` run on his own machine
6. **Tell Claude it's done.** Claude then opens the PR that adds the workflow and the Worker, and the first deploy runs from Actions.

## Open questions for Colton

0. **Domain name** for the public game, and when to make the repo private and move it to Cloudflare Pages (it can happen before or with the leaderboard).

1. **Design A or B?** A costs $5/month and verifies instantly. B is free, with verification up to ~30 minutes late.
2. **Names:** a free-text nickname (with a filter and an admin delete), or generated names like "Driver 4821" with nothing to moderate?
3. **Boards:** one per day per car (GT3, Formula, Hot hatch; matches how bests are kept now), or one per day with every car mixed? Recommendation: per car, with downforce left free.
4. **Scope:** daily only (recommended: a fresh track every day keeps it fair, and old boards can expire), or the built-in tracks too, as all-time boards?
5. **Submissions:** automatic for every finished daily lap, or a "Post to leaderboard" button (recommended: explicit, and nothing leaves the device unless the player chooses)?
6. **Retention:** is 90 days right?
7. **Mismatch alerts:** where should they go? A GitHub issue opened by the batch job or a cron, or just a counter shown on an admin endpoint?
