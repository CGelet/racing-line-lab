# CLAUDE.md

Guidance for working on Racing Line Lab. Read `README.md` for the overview and `docs/design.md` for the physics.

## Commands

- `npm run build` writes `dist/index.html` (the shipped artifact). Rebuild after every change to `src/`.
- `npm test` runs the Node suites (physics + race). Must pass before any commit.
- `npm run test:e2e` builds and runs Playwright on desktop and phone viewports. Set `CHROME_PATH` to use a local Chrome instead of `npx playwright install chromium`.
- Determinism: `e2e/determinism.spec.js` runs the battery in `tests/fingerprint.js` in a browser (`RLL_BROWSER=chromium|firefox|webkit`) and requires every lap, race and daily result to match Node bit for bit; `tools/safari-fingerprint.js` does the same in real Safari on macOS. `tools/deno-fingerprint.js` + `tools/fingerprint-compare.js` do it in Deno, the leaderboard server's runtime. `.github/workflows/determinism.yml` runs all engines when the physics or fingerprint files change, and every Monday. Raw `Math.cos`/`atan2`/`pow` probes are allowed to differ in the last bit (Node and Chrome already do); they are printed to help trace a game-result mismatch.
- Plans and codes: `CORE.encodePlan`/`decodePlan`/`canonPlan`/`scorePlan` are the one implementation of challenge codes and time-trial scoring, used by the game and (later) the leaderboard server. The game drives `canonPlan(track, plan)` (the plan its code gives back), so a watched lap, its code and a server check agree exactly. Don't score a raw plan anywhere.
- Server dailies: `CORE.dailyTrack(n, hint, seed)` takes an optional 32-bit seed; `tools/daily-seed.js` derives it per day from `RLL_DAILY_SECRET` (environment only) and prints the `days` row for the leaderboard. Without a seed the public built-in daily is unchanged.
- Leaderboard backend (Supabase, see docs/leaderboard.md): `supabase/` holds the schema and the submit/feedback Edge Functions; `.github/workflows/supabase.yml` deploys them with `scripts/build-functions.js` (the functions run this commit's `src/core.js`, and refuse plans from a different core hash, so any core change redeploys them). `tools/publish-days.js` stores the server dailies (also run at midnight by nightly.yml). The game shows the leaderboard only when the build gets `RLL_SUPABASE_URL` + `RLL_SUPABASE_ANON` (Cloudflare Pages variables); `RLL_LB_MOCK=1` builds a preview with made-up drivers. With the backend on, the daily is global (midnight New York) and comes from the server.
- CI only runs the jobs whose inputs changed: `tools/ci-changes.js` maps files to the unit, browser and determinism jobs (a docs-only PR runs none; workflow or package changes run all). If you add a test that reads a new file, add that file to its group there; `tests/ci-changes.test.js` checks the unit group covers every `require`. Branch pushes are tested through their PR, not on push.
- Releases: `.github/workflows/nightly.yml` runs every night at 00:00 Eastern (it starts ~23:30 and waits). It merges each open PR labelled `release-at-midnight` whose checks all passed, then redeploys Pages; PRs that aren't ready get a comment and are retried the next night. Label a PR to schedule it; merge normally to ship at once. It also opens an `automation/daily-lines-*` PR with 60 more days of pro lines when fewer than 45 are stored ahead (needs "Allow GitHub Actions to create and approve pull requests" in the repo's Actions settings). Run it from the Actions tab with dry_run to see what it would merge.
- `npm run calibrate` prints medal targets and AI balance for every track and car. Run it after physics, track, car or AI changes and check gold stays reachable (a careful plan on the pro line with the best downforce should land near gold, a little above is fine).
- `npm run optimize-lines -- --write` recomputes each track's pro line (AI line and medal reference) after track or physics changes (~20 s).
- `node tools/daily-lines.js --from A --to B --out part.json`, then `--merge part.json`, precomputes daily pro lines into `src/daily-pro.js` (~16 s a day; run two ranges in parallel). Redo all stored days after changing the daily generator or the physics. `tests/daily.test.js` fails when fewer than 30 days ahead are stored, as a reminder to extend it.

## Architecture

- `src/core.js` is pure simulation (no DOM). It exposes one global `CORE` (and `module.exports` in Node). Keep it deterministic: the same plan must always give the same lap time, because challenge codes rely on recomputing a friend's time from their plan.
- `src/app.html` is the whole UI in one file: CSS, markup, then one script block in `{ }`. Keep the single-file output; it has to run from `file://`, any static host, and as a Claude artifact.
- Global state `S` holds settings, per-track plans (`S.plans[track] = { ctrl, marks }`), bests and race results. It's saved to `localStorage` key `racing-line-lab-v1`. Bump `PHYS` in `app.html` when the physics changes enough that old best times aren't comparable (it keeps plans and drops times).
- Daily track: `C.dailyTrack(n)` builds Daily #n from n alone (seeded generator plus validity checks), so every player gets the same one; Daily #1 is 23 Dec 2026 (`DAILY_EPOCH`) and the number changes at local midnight. The app registers it as `C.TRACKS.daily` at boot. Anything stored per track must use `tKey()` (`'daily' + DAY` for the daily) so each day has its own plan and times; old days' results are dropped on load. Never change the generator casually: it changes every past and future day and invalidates `src/daily-pro.js`.
- Rendering: `drawWorld` draws the scenery in metres under a world transform; overlays (markers, tags, labels) use screen pixels via `wx`/`wy`. The camera is `cam = { cx, cy, z }`; always go through `clampCam()`.
- During runs the camera can rotate (`cam.rot`, Chase mode). `wx`/`wy` assume an unrotated view and are only for planning; anything drawn in screen space during a run must use `w2s(x, y)`, and screen-to-world goes through `sx2w`. Cars are drawn with `poseAt` (interpolated between frames), and camera smoothing runs on elapsed time in `updateCam`.
- The intro (`#intro`) opens on the first visit except in automated browsers (`navigator.webdriver`), so e2e tests aren't blocked by it; its SVG animations are SMIL and are paused with reduced motion. In-game sector colours (`secPB`) compare with your best sectors (`S.sec`); the share card's squares (`secTier`) compare with `medals().sec`.
- Runs (time trial and race) are fully precomputed, then replayed from frames at 60 fps (`frameAt`). Time trial frames have 6 numbers per frame; race frames have 9 (adds centerline progress, position, finished).

## Invariants and gotchas (each one was a real bug)

- The line is a C2 spline with exact curvature (`sampleClosed`); don't reintroduce curvature averaging, it hides real corner peaks and makes lap times depend on the sample spacing. `tests/geometry.test.js` guards this.
- Compare cars across the track in the follower's own line frame (`rel` in `race`), not by centerline `lat`: a racing line sweeps edge to edge, so centerline offsets of two cars on the same line differ by metres. Using `lat` deadlocked passes.
- Car position must be interpolated between the 1 m line samples (`onLine` in core). Snapping made the car jump 1 m at a time at the start line.
- Markers in the last metre of a lap must still fire. Race laps flush remaining markers when crossing the line.
- The replay clock must never go negative (`requestAnimationFrame` time can precede the run start). A negative frame index made the camera NaN and shrank the map. `clampCam` resets a non-finite camera.
- Don't resize the canvas inside a `ResizeObserver` callback; defer to the next frame.
- A map tap that opens the phone editor sheet is followed by a ghost click on the sheet; clicks within 450 ms of a canvas tap are ignored.
- Phone marker editing: the sheet is compact (speed graph opt-in, `S.graph`), and while it's open `clampCam` lets the map scroll past its bottom edge so `keepVisible` can lift a marker above it; otherwise markers on the bottom straight sat under the sheet's Delete button and a second tap deleted them. Delete needs two taps on touch screens and shows an Undo toast. A marker or line handle only moves once the finger travels 10 px (3 px with a mouse); touch hit radius is 40 px.
- Touch editing is pick-then-drag: the first tap picks a marker (`sel`) or line handle (`hsel`, yellow ring), and only a picked item drags; dragging anything else pans. Hit zones are fixed screen pixels, so zoomed out (handles a finger-width apart) most pans used to grab a handle (62 of 72 in a test). Mouse still drags directly. A dragged marker slides along its own 60 m of line (`slideOnLine`) and keeps its grab offset.
- Full screen (phones, `setFS`): the stage goes `position:fixed`, and the existing `.ctl` block and `#trace` canvas are moved into it (and back on exit) so their listeners keep working. `resize()` uses the stage height while `FS` is set. The trace panel's visibility is `S.fsGraph`.
- A global `[hidden]{display:none!important}` is needed because `button{display:inline-flex}` otherwise beats the `hidden` attribute.
- The first line handle is constrained to the start line (`CORE.snapStart`); saved and shared plans are re-snapped on load.
- Values from challenge codes (names) are untrusted: set them with `textContent` or `esc()`, never as markup.
- The core must stay bit-identical in every browser: use `DM.hypot/sin/cos/tan/atan2/acos/exp/cbrt` and `sq(x)`, never `Math.hypot`, trig, `exp`, `pow`, `cbrt` or the power operator in `src/core.js` (engines round those differently in the last bit; `tests/determinism.test.js` fails on them). `+ - * /`, `Math.sqrt`, `round/floor/abs/min/max` are exact everywhere. The app's drawing and touch code may use Math freely, as long as nothing it computes feeds the simulation.
- Challenge code format `RLL1-` + base64url JSON (see `docs/design.md`). Keep old codes loading; add a new prefix for breaking changes.

## Claude artifact integration (optional, inert elsewhere)

`<claude-share>` in the header and `window.claude?.hot` (state survives a republish) only do anything when the page runs as a Claude artifact with the `ui` capability. Elsewhere they're ignored. `window.RLL_TEST` exposes read-only hooks for the browser tests.

## Ideas not built yet

- Shared leaderboard. Options considered: GitHub Pages + a small serverless API (Cloudflare Worker), a GitHub Actions flow that verifies submitted challenge codes by re-simulating them, or a homelab API. Any backend should re-run the plan with `core.js` rather than trust a submitted time.
- On phones, AI name labels overlap when cars are bunched up and you're zoomed in.
- More tracks: add points to `TRACKS` in `core.js`, keep non-adjacent parts of the track at least ~50 m apart, then run `npm run optimize-lines -- --write`.
