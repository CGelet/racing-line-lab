# Internal changelog

Every release of Racing Line Lab, newest first, with the technical detail and how to undo it. This file is the source: `docs/changelog.html` is generated from it by `tools/changelog.js` (a test fails if they drift apart). The player-facing log is `docs/updates.md`, published on the site as `/updates.html` and summarised in the in-game "What's new" dialog; it says what changed for players but not how the physics works.

Releases are dated by when they reached `main` (Eastern time). PR numbers are on `CGelet/racing-line-lab`; #10 and #11 were never merged.

## Physics versions

`PHYS` in `src/app.html` goes up when lap times stop being comparable; each bump drops local best times and, from physics 6, resets the boards. Times are when the PR merged to `main` (Eastern); the site (and, from Dec 23, the Supabase functions) picked it up a minute or two later. The core hash is the first 12 hex digits of the SHA-256 of `src/core.js` at that merge; the server has refused runs from a different core since the leaderboard opened on Dec 23. Daily #N opens at midnight Eastern on Dec 22+N.

| Version | Released (ET) | PR, merge | Core hash | Daily when it landed | What was new |
|---|---|---|---|---|---|
| 1–2 | before Dec 21 | none | none | none | Before the repo existed. The import carried a save migration from version 2, nothing else is recorded. |
| 3 | Dec 21, 11:45 pm | #1, `e8cf21d` | `f8d4cffb01dd` | none (no dailies yet) | The imported friction-circle model: Catmull-Rom line, curvature from 3-point circles averaged over 7 m, over-limit cars kept their speed. |
| 4 | Dec 22, 7:47 pm | #2, `c097f33` | `d71b2e68a873` | none | Exact curvature: C2 spline, curvature from derivatives, drift capped at 0.35·v. Laps 1–2.4 s slower (apexes were too fast). |
| 5 | Dec 25, 12:38 am | #27, `aea7a86` | `e2190af00ede` | 38 minutes into Daily #3 | **First slide cost:** over-limit cornering scrubbed speed (`8·ex`, uncapped). It overshot: the further over the limit, the harder it slowed (up to 16 g), so a slide became a magic brake. The car stayed on its line: on Daily #6 even 6–9 s of sliding never took it more than 1.4 m wide. |
| 6 | Dec 27, 1:06 am | #39, `3c843a0` (docs: #40, `d9ee7ed`, 1:21 am) | `a6e6bd400f4a` | 66 minutes into Daily #5 (its board was reset) | **First real slide penalty, and the first running wide:** slide decel capped at half the sliding grip, sliding grip falls to 80%, regrip hysteresis, drift cap 0.35·v → 0.7·v and slower drift decay (a slide now carries the car wide, up to the 14 m limit and onto the grass), spins keep travelling, grip-limited brakes (Formula 60, GT3 26 m/s²). Running wide still paid: the drift faded and the car was nudged back to the line for free. |
| 7 | Dec 28, 12:01 am | #41, `255e0dc` | `75a3d869c7b1` | with Daily #6 | **The return costs grip:** steering back to the line uses spare grip (no free nudge), run-off up to 30 m with grass damping, per-car slide character (`slip`/`smu`), potential with per-car slide bands, spins slide straight on, heading follows travel, light-blue rejoin colour. |

Core changes without a version bump: bit-identical maths in every browser (PR #8, Dec 23, 8:32 pm, `d2c40f1bfaa2`; no lap changed), shared plan scoring (PR #14, 9:01 pm, `b03c13901435`; the game drives the rounded plan its code gives back), secret daily seeds (PR #15, 9:04 pm, `64f0abc57c25`) and track limits (PR #25, Dec 24, 12:31 am, `d1e1a671176a`; a lap planned across the grass doesn't count). Each changed the core hash, so the Supabase functions were redeployed and old pages had to reload before posting.

**Which version punished sliding?** Physics 5 was the first to make a slide cost speed, but its cost grew with the overload, so it rewarded overcooking corners. Physics 6 is the one that made sliding slower than braking. Physics 7 took away the free trip back to the line, which was what still made running wide pay for the GT3 and the hatch. On the Daily #6 fastest-lap search, a sliding lap beat the best slide-free one by 1.6 s (GT3) and 1.85 s (hatch) on physics 6 and by nothing on physics 7. The Formula car's 0.4 s from a brief overload in a kink was the same on both.

## Dec 28 2026: colour help on the speed trace

**At a glance**

- **Shipped:** PR #44 (`claude/colour-help`). No physics change: core hash and `PHYS` unchanged.
- **Why:** players asked what the light blue on the plan was. The colour was only named in the speed trace legend (plain text under the trace) and one line in How it works; nothing on the map said what it meant, and "Rejoining" is racing jargon.

### What changed in `src/app.html`

- **Legend as buttons:** each entry under the speed trace is a pill button (`data-cl`). The tip under it says to tap one.
- **Colour help dialog** (`#cl`, same modal pattern as What's new): a row of the same pills, an animated tile in the intro style and two sentences. Tiles are built in JS (`CLS`) from shared pieces: the corner from the update-log tiles with the colour being explained at full strength and the rest dimmed, a grip circle (dot = grip asked for, ring = grip available; inside for grip to spare, near the ring for near limit, on it for at limit, outside and the ring turns red for sliding), and a speed-trace panel for Corner limit (the speed meets the dashed limit at the apex) and Ideal (the gap between the grey ideal and your speed is shaded as time to find).
- **Readouts name the state:** `stateName(i)` adds "Spin", "Sliding" or "Back to line" to the trace readout (`#probeTxt`, mirrored in full screen) and the map probe pill.
- **One-time tip** (`#hintRj`): the first plan that shows light blue says what it is, with "Show me" (opens the dialog on Back to line) and ×. Stored as `S.hinted['~rejoin']`; it waits while the new-player braking tip is up and hides during runs.
- **Rename:** the legend, How it works and the Sliding doc say "Back to line" instead of "Rejoining". The Ideal swatch is a lighter grey (`#8a929c`) so it reads on the pill background; the trace line itself is unchanged.

### Tests

- New Playwright test: the light-blue tip follows the braking tip on the default plan, "Show me" opens the dialog on Back to line, Esc closes it, legend pills open the dialog, the pills inside switch the tile and mark the pressed one, and the tip stays dismissed after a reload.

## Dec 28 2026: physics version 7, steering back to the line

**At a glance**

- **Shipped:** PR #41 (`claude/physics-7`), released at midnight Eastern on Dec 28 after Colton's review, as Daily #6 opened. Daily #5 closed on physics 6 and keeps its final board.
- **Core hash:** `75a3d869c7b1` (was `a6e6bd400f4a`). `PHYS` 6 → 7.
- **Restore point:** branch `claude/restore-physics-6` at `d9ee7ed`; old board runs in table `runs_physics6`. See [rollback](#v7-rollback).
- **Effect:** in a search for the fastest lap on Daily #5, removing the slides from the fastest sliding lap now costs 0.01–0.2 s on every car and setting (it cost 0.9–1.6 s on physics 6, and in four of six setups the slides couldn't be removed at all). Clean Pro laps are 0.1–0.6 s slower, braked laps about 0.3 s. A spin now carries the car straight on and costs about 2.5 s more than before, so laps that spin (most no-marker laps) are much slower.

### Why: the trip back to the line was free

Physics 6 stopped slides from braking the car, but running wide still paid. After a slide two things happened at no cost:

```
vd *= exp(−2·DT)                                      // the outward drift faded by itself (85% gone in a second)
rec = min(|d|, 9·DT·max(off ? 0.6 : 0.06, 1 − use))   // and the position was nudged back to the line,
d  −= sign(d)·rec                                     // up to 9 m/s, with no momentum and no grip used
```

The inward nudge didn't come out of the car's speed either (drift does, since PR #39). So a car could slide onto a wider, faster arc, have the drift vanish, and float back onto its line while accelerating at full strength. On Daily #5 the player's 34.502 s lap (Formula, high downforce) gained 0.34 s at T4 by barely braking and sliding, and a fastest-lap search found laps sliding for 1–9 s that it couldn't make slide-free without losing about a second. The low-grip cars depended on it most: even the Pro ghost slid for 4.6 s (GT3) and 6.3 s (hatch) per lap on Daily #5, against 1.6 s for the Formula car.

A second flaw showed in the diagnostics dashboard: drift was clamped at 14 m from the line and set to zero there. On a hairpin where the line hugs the inside, 14 m is the outer kerb, so a car arriving at 45 km/h sideways stopped dead (its path turned with a 0.7 m radius), as if it hit an invisible wall.

![](img/v7-return.svg "After a slide that stays on the track. Physics 6 (orange) let the drift fade and nudged the car back at no cost; physics 7 (blue) keeps the sideways speed, so the car runs wider and steers back with the grip it has spare.")

### How it was chosen: physics lab 2

A second local-only branch, `claude/physics-lab-2` (worktree `.worktrees/physics-lab2`, never pushed), built on physics 6 with each candidate behind a switch in a `PO` options object (all off = physics 6, bit for bit; a guard test checked it). It added a per-step trace and an internal diagnostics dashboard (`lab/diag.src.html`: map with replay, grip wheel, traces of speed, offset, sideways speed and grip use, per-turn tables), kept as a private artifact.

Tests per option: `lab/test.js` (5 tracks × 3 cars, no markers vs the best auto-braked plan; a T4 grid on the player's lap; all the player's codes; a fastest-lap search), `lab/matrix.js` (every car × downforce), and `lab/fair.js`, which settled the key question: search for the fastest lap with slides allowed, then start from that exact lap and search, with sliding penalised at 10 s per second, for the nearest slide-free lap. The gap is what sliding is really worth. Searches from the Pro lap overstated it, because the slide-free search got stuck on a different, slower line. Pro laps were rebuilt for each physics before testing (a Pro lap tuned for physics 6 ran onto the grass on the new physics, which first looked like a problem with the GT3 and hatch).

| Option | Result | Kept? |
|---|---|---|
| Flat rejoin penalty (15/30/50% of grip while off the line) | T4 slide gain 0.34 → 0.08–0.14 s; sliding still paid in search | No: a fudge, not physics |
| Gradual regrip after a slide | No effect at all (the sticky regrip rule already covers it) | No |
| Physical return, fixed share of spare grip (30–100%) | 30–80% gave the same lap times within 0.06 s; 100% up to 1.3 s slower (nothing left to accelerate) | Replaced by smart return |
| Smart return with a "back before the next corner" deadline | Up to 1 s slower on the player's runs: mid-corner the next corner is the one it's in, so it fought the slide at the limit | Deadline dropped |
| **Smart return: free grip only** | Same as the best fixed share, with no number to tune | **Yes** |
| **Run-off soaks up drift, limit 30 m** | No-snap path (tightest turn 5.7 m, was 0.7 m); softer settings let cars run 20–30 m out and cost new players up to 19 s | **Yes, `RUNOFF` = 10/s** |
| **Sliding friction against the drift** | Stopped small slides piling up into grass trips in the GT3 and hatch | **Yes** |
| **Peak band per car** (Formula 3%, GT3 5%, hatch 7%) | Helps the GT3 and hatch on medium and high downforce | **Yes** |
| **Sliding grip per car** (GT3 85%, hatch 85% or 90%) | Hatch low: sliding worth 0.24 s at 80%, −0.01 s at 85%, 0.42 s at 90% (3 seeds) | **Yes, 85% for both** |

What sliding is worth on Daily #5 (fastest sliding lap minus its nearest slide-free version; noise about ±0.2 s):

| Setup | Physics 6 | Physics 7 |
|---|---:|---:|
| Formula high | slides not removable | 0.01 s |
| Formula medium | slides not removable | 0.13 s |
| Formula low | – | 0.08 s |
| GT3 high | 0.88 s | 0.15 s |
| GT3 medium | slides not removable | 0.09 s |
| GT3 low | – | 0.18 s |
| Hatch high | 1.61 s | about 0 (−0.22 s, search noise) |
| Hatch medium | slides not removable | 0.14 s |
| Hatch low | – | −0.01 s |

Rejected on design grounds: making the hatch or GT3 a car that rewards drifting. On tarmac, visible sliding is slower in every class; what differs is how forgiving the car is, which the band and sliding grip model.

![](img/v7-grip.svg "Each car's peak band and sliding grip. Within the band the tyres only scrub; past it grip falls over the next 15% to the car's sliding level.")

### What changed in `src/core.js`

```
// per-car slide character, in CARS
gt:      slip 0.05, smu 0.85
formula: slip 0.03, smu 0.80
hatch:   slip 0.07, smu 0.85
// SLIP_OK (0.03) and SLIDE_MU (0.8) stay exported as the defaults; stepCar uses CAR.slip and CAR.smu

// new constants
RUNOFF    = 10      // 1/s: grass and gravel soak up outward drift
DRIFT_MAX = 30      // m: furthest from the line (was 14)

// slide branch: sliding friction points against the whole slip, sideways drift included
out = vd·keff < 0 ? |vd| : 0                     // moving outward
fr  = −aS;  fl = out / hypot(sinA·v, out)
ex −= fr·fl;   aS = −fr·sqrt(1 − fl²) + (aS + fr)   // part of the scrub holds the car in

// normal branch: back to the line is real motion (replaces the free decay and the position nudge)
free = max(0, sqrt(g² − cmd²) − dem)             // grip left after cornering and the engine's demand
cap  = max(off ? 0.3g : 0.1g, min(free, g − dem))
vt   = −sign(d)·sqrt(2·cap·|d|)                  // bang-bang: arrive on the line with no sideways speed
aLat = clamp((vt − vd)/DT, −cap, cap);  vd += aLat·DT
avail = sqrt(g² − min(g, dem + |aLat|)²)         // the return shares the friction circle
use is unchanged: the return isn't counted (see the rejoin colour section below)
passing (dTarget) keeps its old rules: vd decays, d moves at latRate

// after the d update
d = clamp(d + vd·DT, ±DRIFT_MAX)
if (off && d·vd > 0) vd *= exp(−RUNOFF·DT)
if (|d| ≥ DRIFT_MAX && d·vd > 0) vd = 0

// Potential
ideal(ln, { band })   // corner up to band over the limit, paying the band's scrub; band 0 = unchanged
potential(ln)         // best of ideal at 0, ¼, ½, ¾ and all of CAR.slip
```

The core matched the lab's chosen stack bit for bit (72 cases: 4 tracks × 3 cars × 2 downforce settings × 3 plans) before the spin and drawing changes below, which came out of the test build.

### Spins, the car's drawn heading and the rejoin colour (from the test build)

Colton tested a build with a GT3 spin at T1 of Daily #5 and spotted three things:

![](img/v7-spin-path.svg "The same spin on both physics versions (the car is drawn from the replay frames). Physics 6 stopped at the 14 m limit and floated back; physics 7 carries straight on and steers back. (The first physics 7 build, not shown, stopped about 11 m out and slid round the bend.)")

- **The spinning car followed the bend.** It drifted out to about 11 m, then the run-off damping stopped its outward motion while its forward motion carried on, so it slid round the corner parallel to the line. Now the run-off damping doesn't apply during a spin, and the spin's scrub slows the whole motion, sideways part included, so the car carries straight on. In the test spin it ends about 30 m out (the run-off limit) instead of 11 m, and the spin costs 5.8 s instead of 3.1 s.
- **The car looked like it crabbed sideways back to the line.** The drawn heading was the line's direction minus a slide yaw based on `|vd|`, signed by the bend, not by which way the car was moving. Coming back it pointed up to 43° away from where it was going. It now points along its actual travel (sideways movement included); a sliding car points into the bend by its slip angle; a spinning car turns round. At the end of a spin the heading snapped from about 145° to straight; the spin now does two turns that slow to a stop, ending pointing forward. Drawing only: `c.h` feeds nothing else.
- **The return was orange for a long way.** That was accurate (the return uses all the grip left, so usage is about 1 until the car is back on its line), but the legend says orange is "the fastest way through". After a spin or a trip past the kerb, the plan now shows the stretch back to the line in light blue ("rejoining"). A slide that stays on the track isn't marked: in 183 overcooked-braking slides across 3 tracks and all cars, the median went 0.5 m wide and was back within 0.03 s.

```
// spin: drawn yaw, two turns slowing to a stop (was spinYaw += 7·DT, reset to 0 at the end)
f = max(0, spin)/2.2;  spinYaw = 4π·(1 − f²)
// spin: the car slides straight on
if (off && d·vd > 0 && !spun) vd *= exp(−RUNOFF·DT)   // run-off damping only when not spinning
if (spun && v > 0.3) vd *= v_new / v                   // the scrub slows the sideways motion too
// drawn heading (was atan2(ty, tx) − sign(k)·(spinYaw + min(0.9, 0.08|vd|)·(sliding ? 1 : 0.4)))
vdMove = (d_after − d_before)/DT
h = atan2(ty, tx) + atan2(vdMove, sqrt(v² − vdMove²)) + (spun ? −sign(k)·spinYaw : sliding ? sign(k)·slipA : 0)
// rejoin flag (plan colour only): set by a spin or leaving the track, cleared back within 0.3 m of the line
if (off || spin > 0) rejoin = true; else if (rejoin && !sliding && |d| < 0.3) rejoin = false
simulate() returns rejoin[i] = rejoin && state < 3
```

The rejoin flag is a separate array rather than a new state number: many places read `state >= 3` as "sliding" (smoke, corner messages), and braking lights read state 1.

After the first PR build Colton noticed a stretch that was green on physics 6 turning orange on physics 7 while he was accelerating on his line. A small slide just before had left the car 0.2–1.2 m wide; the return filled whatever grip the engine left, so engine plus return always came to 100% and the trace showed orange for 15–50 m (about 92% of each return, in a test on Daily #6 with braking 8% too late). The return is now left out of `use`. Lap times are identical (the return's physics is unchanged); a gentler return for small offsets, which would fix the cause, is in the physics backlog.

### Measured effect

Versus physics 6, Pro laps rebuilt for each physics, Daily #5:

| Setup | Pro lap | Braked laps (5 tracks) | No-marker laps (5 tracks) |
|---|---:|---:|---:|
| Formula low / medium / high | +0.5 / +0.2 / +0.1 s | +0.3 s | +0.0 / +0.8 / +0.4 s |
| GT3 low / medium / high | +0.5 / +0.4 / +0.2 s | +0.3 s | +1.0 / +0.5 / +2.1 s |
| Hatch low / medium / high | +0.6 / +0.6 / +0.4 s | +0.3–0.4 s | +2.0 / +2.0 / +1.9 s |

- The no-marker column was measured before the straight-on spin change. With it, no-marker laps that spin lose a further 2–18 s (Ardena, Coastline and Kestrel, every car and setting; Coastline least, Kestrel most); laps without spins are unchanged.
- Braking still beats no markers everywhere it did (Coastline in the Formula car is still the exception).
- The player's Daily #5 laps: the two clean ones are unchanged (35.832, 35.512 s); the sliding ones are 0.13–0.44 s slower (latest 34.502 → 34.947 s, about 0.2 s of it at T6).
- A plan driven in the wrong car (Formula braking points in the hatch) can be about 0.5 s *faster* than on physics 6: slides end sooner at 85% grip, so a lap that is already about 10 s off its Potential loses less. It isn't a way to be fast.

### Site, server and data

- **`PHYS` 6 → 7** (`src/app.html`): local bests, last times, races, sector bests and posted times from physics 6 are dropped on load; line-history times are marked "older physics".
- **Board reset**, migration `20261228000000_physics_v7.sql`: moves permanent-track runs and today's daily into `runs_physics6` (service role only). It uses `day >= greatest(6, current day)`, so even a run that started a few seconds before midnight can't touch Daily #5's board.
- **Potential** in the game is now `C.potential(line)`. The speed trace's "Ideal" curve and everything else that uses `ideal()` (AI drivers, the line optimiser, the Pro line tools) are unchanged.
- **Pro ghosts and medals:** `tools/publish-days.js` redoes ghosts and medal times for days stored with a different core hash, as for physics 6. Daily pro lines (`src/daily-pro.js`) are kept.
- **Submissions:** pages still on the old core get a 409 ("The game was updated. Reload the page and run your lap again.").
- **Rejoin colour:** `useColor` takes `plan.rejoin[i]` and draws light blue (`#38c9e8`) there; the How it works legend mentions it.
- **Text:** the Physics card's "Slides and spins" now says the car has to steer back to the line and that the hatch and GT3 are more forgiving. "What's new" has a Dec 28 entry.
- **Update logs:** `docs/updates.md` is the full player-facing log, built into `src/updates.html` and served at `/updates.html` (linked from "What's new"). This changelog was backfilled with every release since Dec 21. Both HTML files are generated by `tools/changelog.js`.

### Release

Released at midnight Eastern. After Colton reviewed the PR (including the late spin, drawing and colour fixes) it got the `release-at-midnight` label. The scheduled `nightly.yml` run hadn't started by midnight, so the dev session checked that all 10 checks had passed and merged it at 00:01:25 ET. The migration only touches day 6 onward, so Daily #5 was safe either way. The nightly's first run that night started at 07:03 ET; it was the summer-time trigger, which skips in winter, so it did nothing. The push to `main` triggers Cloudflare Pages and `supabase.yml` (migration, functions, ghosts and medals). For future midnight releases, GitHub's scheduled runs have started hours late (on Dec 24–25 the run hadn't begun by 00:37).

### Tests

- "each car has its own feel at the limit": the band widens Formula → GT3 → hatch, the Formula car loses the most grip in a slide, and no car is a drift car (band ≤ 8%, sliding grip ≤ 90%).
- "Potential: no clean plan beats it, for every car": 3 tracks × 3 cars, 12 varied auto-braked plans each; Potential is never slower than the 100% ideal.
- "a big slide runs onto the run-off and the car steers back to its line": Formula braking points in the hatch on Ardena and Kestrel; the lap finishes, reaches the grass, never goes past 31 m from the line, and spends at least a quarter of the lap within 2 m of it.
- "a spin carries straight on, the car points where it travels, and the plan marks the rejoin": a GT3 spin at T1 of Daily #5 ends more than 20 m out, the drawn heading is within 3° of the direction of travel outside slides, the spin ends without snapping round, and the plan marks the rejoin; overcooked laps on Ardena and Kestrel that stay on the track mark none.
- "friction circle respected on a clean lap" now allows the car's own band (`CAR.slip`).
- `tests/changelog.test.js`: both generated HTML files match their Markdown, and the newest "What's new" entry appears in `docs/updates.md`.

### Files

`src/core.js`, `src/app.html`, `src/updates.html` (new, generated), `scripts/build.js` (copies it to `dist/`), `supabase/migrations/20261228000000_physics_v7.sql`, `tests/physics.test.js`, `tests/changelog.test.js` (new), `tools/changelog.js` (new), `docs/physics/sliding.html`, `limits.html`, `car.html`, `docs/design.md`, `docs/updates.md` (new), and this changelog.

### Rollback

1. Revert the PR #41 merge on `main` through a PR from a `claude/` branch. Cloudflare Pages and `supabase.yml` redeploy, and `publish-days.js` redoes today's ghosts and medals for the old core hash.
2. Put the old times back, in the Supabase SQL editor (this drops times set on physics 7):
   ```
   delete from runs where day is null or day >= 6;
   insert into runs overriding system value select * from runs_physics6;
   ```
3. Players' local bests from physics 6 are gone from any browser that loaded physics 7 and can't be restored.

Branch `claude/restore-physics-6` marks the last physics 6 commit.

## Dec 27 2026: physics version 6, realistic slides

**At a glance**

- **Shipped:** PR #39 (`claude/realistic-slides`, merge `3c843a0`), released straight away rather than at midnight. Followed by PR #40 (`claude/changelog-html`, merge `d9ee7ed`): this changelog as HTML too, linked from the physics docs.
- **Core hash:** `a6e6bd400f4a` (was the PR #38 core). `PHYS` 5 → 6.
- **Restore point:** branch `claude/restore-physics-5` at `57d40ed`; old board runs in table `runs_physics5`. See [rollback](#v6-rollback).
- **Effect:** braking beats a no-marker lap by 4–6 s on average; the hardest braking in the fastest laps found is about 4–6 g (was up to 16 g of slide "braking").

### Why: a slide was a magic brake

The Dec 25 slide model (PR #27) added an uncapped excess term to the slide deceleration:

```
aLong = −min(1, (ov − 1) / 0.25) · 0.45 · grip  −  8 · ex        // ex = dem − grip, uncapped
```

The further over the limit, the harder the car slowed: at 145% over, about 4 × grip. A car arriving far too fast shed speed at 11–16 g, far harder than its brakes (Formula 3.06 g), and was back on the line at the corner's limit a few steps later. Recovery onto the line was nearly free (`9·DT·max(0.15, 1 − use)`) and the drift cap of 0.35·v kept it on the tarmac. So braking late was always faster: on every track and car (12 of 12 boards) a lap with no brake markers beat a braked one, and the fastest-lap search exploited it.

Reported by a player: their Daily #4 lap with no brake markers (Formula, high downforce, 37.53 s) beat the Pro ghost's 39.16 s. Its one slide, at 595 m, went from 220 to 114 km/h in 0.43 s, a peak of 11.6 g.

### How it was chosen: the physics lab

A local-only branch, `claude/physics-lab` (worktree `.worktrees/physics-lab`, never pushed, because a pushed branch gets a Cloudflare preview wired to the real leaderboard), put each candidate behind a switch in a `PO` options object, off by default, with a lab panel in the page and a ghost on today's physics. `lab/report.js` ran every stack on 4 tracks (Ardena, Coastline, Kestrel and the real Daily #4) × 3 cars (GT3 medium, Formula high, hatch medium): 132 cases, with a 30 s fastest-lap search in each. The full table is `lab/REPORT.md` on that branch.

| Stack | Braking beats no markers | No markers vs braked (avg) | Peak decel in search | Player's Daily #4 line, no markers |
|---|---|---|---|---|
| Old physics | 0/12 | sliding 0.79 s faster | 16.4 g | 37.53 s |
| A: decel cap | 4/12 | sliding 0.16 s faster | 6.1 g | 37.26 s |
| B: cap + recovery penalty | 12/12 | braking 3.34 s faster | 5.2 g | 41.08 s |
| 3: two-level grip (80%) | 12/12 | braking 5.65 s faster | 3.7 g | 40.58 s |
| 3+4: run wide | 12/12 | braking 4.14 s faster | 3.7 g | 39.64 s |
| 3+4+5: smooth fade (80%) | 11/12 | braking 4.37 s faster | 3.7 g | 39.17 s |
| 3+4+5+6: markers act in a slide | 11/12 | braking 5.66 s faster | 4.4 g | 39.28 s |
| **3+4+5+6 + spins keep going (shipped)** | 11/12 | braking 5.97 s faster | 4.4 g | 39.28 s |

*The 11/12 exception is Coastline in the Formula car, which is nearly flat out: its single slide is a 0.6 s, 1.4 g run wide through a fast kink. Sliding grip at 75%, 80% and 85% made almost no difference to fairness, so 80% was picked by feel.*

Rejected: **A**, because sliding still won on 8 of 12 boards, and **B**, because it fixed the result with an arbitrary penalty rather than physics. Grip-limited brakes were added after the lab, without a lab pass, with Colton's OK. The shipped core matches the lab stack bit for bit (checked across all tracks and cars, with the lab given the same brake limits), apart from the later `ds` change below.

### What changed in `src/core.js`

New constants: `SLIDE_MU = 0.8` and `SLIDE_FADE = 0.15`, both exported. The full model is in [Sliding](physics/sliding.html).

```
// sliding grip: peak at 3% over, 80% of peak by 18% over
gS     = g · (1 − (1 − SLIDE_MU) · clamp((ov − 1 − SLIP_OK) / SLIDE_FADE, 0, 1))
sticky = sliding && !spinning && dem > gS          // once sliding, regrip only below gS

// slide branch: ov > 1 + SLIP_OK, or sticky
sinA  = clamp(0.15 + (ov − 1), 0.15, 0.5)            // slip angle about 9° to 30°
latG  = gS · sqrt(1 − sinA²);  aS = −gS · sinA       // decel never more than half the sliding grip
brake marker (st 1):  latG = 0.6·gS;  aS = −min(brakeMax, 0.8·gS);  st → 2 once v ≤ target
throttle (thr > 0.3): latG ×= 1 − 0.3·thr;  aS += min(drive·thr, 0.3·gS)
ex  = max(0, dem − latG);  vd += −sign(keff)·ex·DT;  vd = clamp(vd, ±0.7·v)

// spin (2.2 s): carries on along its direction of travel
aLong = −SLIDE_MU · g;  vd += −sign(keff)·dem·DT;  vd = clamp(vd, ±v)

// recovery after a slide
vd *= exp(−2·DT)                                     // was exp(−5·DT)
rec = min(|d|, 9·DT·max(off ? 0.6 : 0.06, 1 − use))  // was max(0.15, 1 − use)

// progress along the line: sideways drift comes out of the car's speed
ds = sqrt(max(0, vm² − vd²)) · DT / denom            // was vm · DT / denom
```

| Value | Before | After | Why |
|---|---|---|---|
| Slide decel | 0.45·grip·min(1,(ov−1)/0.25) + 8·ex, uncapped | gS·sinA, ≤ 0.5·gS | A slide can't out-brake the tyres |
| Sliding grip | peak | 80% of peak, faded in | Kinetic friction is lower than static |
| Regrip | ov ≤ 1.03 | dem ≤ gS (hysteresis) | Slides on past the turn point |
| Drift cap | 0.35·v | 0.7·v (spin: v) | Room to actually run wide |
| Drift decay | exp(−5·DT) | exp(−2·DT) | Sideways momentum carries |
| Rejoin floor | 0.15 | 0.06 on track, 0.6 off | No free snap back to the line; never stuck on grass |
| Markers in a slide | ignored | brake and throttle act | A player's brake marker shouldn't vanish |
| Spin | −1.4·grip, follows the line | −0.8·grip, keeps travelling | No grip to turn with |
| Formula `brakeMax` | 30 m/s² (3.06 g) | 60 m/s² | Grip-limited at speed, about 6 g with high downforce |
| GT3 `brakeMax` | 18 m/s² | 26 m/s² | Same, for its lower downforce |

> Why the brakes: with high downforce the Formula car grips 5.5 g at 200 km/h and 6.5 g at top speed, but its brakes were capped at 3.06 g. It cornered like an F1 car and braked like a junior formula car, and that gap is part of why a slide (which used corner grip) could out-brake the brakes. Real high-downforce cars brake at about the same g they corner. The hatch is unchanged (10.5 m/s²): its brakes were already above its grip.

The `ds` change came out of a test: with the wider drift, a sliding car could cover ground faster than its own speed. The existing test "a car pushed wide never drifts sideways faster than a ~20° slip angle allows" failed until progress along the line used `sqrt(v² − vd²)`.

### Measured effect

- Player's Daily #4 line: braked 37.60 s (was 37.53 s), no markers 39.50 s. Braking 1.89 s faster; it used to be slower.
- Player's Daily #5 lap (Formula high, 2 brake markers): 35.83 s with no slides, 0.11 s off the line's ideal (35.72 s). The same line with no markers is 40.41 s (it was 35.03 s on the old physics, faster than braking).
- Fastest laps found by the search barely move between stacks. The Pro ghost is a reference lap, not the best possible lap, and can be beaten.

### Site, server and data

- **`PHYS` 5 → 6** (`src/app.html`): on load, personal bests, last times, races and sector bests from the old physics are dropped (as before), and now so are the "already posted" times (`S.posted`), which used to load whatever the version.
- **Board reset**, migration `20261227000000_physics_v6.sql`:
   ```
   create table runs_physics5 as
     select * from runs where day is null or day >= (select max(day) from days where opens_at <= now());
   alter table runs_physics5 enable row level security;
   revoke all on runs_physics5 from public, anon, authenticated;
   grant select, insert, delete on runs_physics5 to service_role;
   delete from runs where id in (select id from runs_physics5);
   ```
   Daily #5 and every permanent-track board start fresh. Closed dailies keep their final boards (judged on the physics of their day). There's a window of about a minute between `db push` and the function deploy in which an old-core submission could still land.
- **Pro ghosts and medals:** `tools/publish-days.js` (last step of `supabase.yml`) redoes ghosts and medal times for today's and later days stored with a different core hash. Verified after release: Daily #5 reports core `a6e6bd400f4a`, with Formula gold reference 36.96 s, GT3 45.47 s, hatch 59.67 s. Stored daily pro lines (`src/daily-pro.js`) are kept; they're still near-optimal lines, and the Pro ghost re-drives them on the new core.
- **Submissions:** the submit function refuses any lap whose core hash isn't the server's (409, "The game was updated"), so open tabs on the old page must reload.
- **New-player tip** (`#hint`): the first time on each track (`hintKey()`: `daily`, `random` or the track id), one line about braking before tight corners. It goes once a brake or corner marker exists, a lap is run (`hintSeen()` in `finish()`) or it's dismissed. It is stored in `S.hinted`, hidden while a lap runs, and suppressed under `navigator.webdriver` so it doesn't cover e2e clicks.
- **Text:** the intro's "+ Corner" tile adds "Too fast and the car slides wide or spins"; the Physics card's "Slides and spins" is rewritten. Both describe behaviour, not maths.
- **"What's new"** (`#wn`): a modal opened from the footer, with the same close, Esc and backdrop handling as the other dialogs, and counted in the full-screen Esc guard.

### Tests

- New in `tests/physics.test.js` (all three fail on the old core): "sliding is never a shortcut": a no-marker lap is slower than the line's ideal on 3 tracks × 3 cars, and if it spins, the auto-braked plan beats it. Coastline Formula is exempted (slide under 1 s, no spins).
- "a slide never slows the car harder than its tyres could": on 40 m and 120 m circles at 150%, GT3 and Formula, decel ≤ grip + drag on tarmac frames.
- "high-downforce brakes are limited by tyre grip at speed": Formula high `brakeMax` ≥ grip at 200 km/h.
- New e2e tests: "What's new" opens and closes with Esc with no page errors; the tip shows on a fresh track, can be dismissed and stays dismissed after a reload.
- Fixed a day-dependent e2e test: the full-screen corner test clicked control point 4, which Daily #5 puts under the toolbar. It now picks a point where `elementFromPoint` is the map canvas.
- Totals at release: 64 unit tests and 40 e2e tests passed (10 skipped by design); CI green on PR #39.

### Files

`src/core.js`, `src/app.html`, `supabase/migrations/20261227000000_physics_v6.sql`, `tests/physics.test.js`, `e2e/app.spec.js`, `docs/physics/sliding.html` (rewritten for the new model, with a history entry), `docs/physics/limits.html` and `car.html` (brake values), `docs/design.md`, and this changelog.

### Rollback

1. Revert merge `3c843a0` on `main` through a PR from a `claude/` branch. That brings back the old core, `PHYS = 5` and the old docs. Cloudflare Pages and `supabase.yml` redeploy, and `publish-days.js` redoes today's ghosts and medals for the old core hash. The migration file goes away, but its effect stays.
2. Put the old times back, in the Supabase SQL editor (this drops any times set on the new physics):
   ```
   delete from runs where day is null or day >= 5;
   insert into runs overriding system value select * from runs_physics5;
   ```
3. Players' local bests from the old physics are already gone from any browser that loaded version 6, and can't be restored. Bumping `PHYS` back to 5 doesn't revive them.

Branch `claude/restore-physics-5` marks the last old-physics commit for reference and diffs.

## Dec 26 2026: line history, fullscreen fixes and a mobile tidy-up

**At a glance**

- **Shipped:** PR #38 (`claude/line-history`, merge `57d40ed`). No core change.

- **Line history:** every lap run is saved in the browser with its time, car and downforce. Lines can be named and starred, loaded back (undoable), sorted and filtered. Up to 50 per track; starred lines and the fastest per car are kept. Entries carry `ver: PHYS`, and a time from older physics shows as "older physics" and is replaced on the next run.
- **Full screen:** History and Leaderboard moved into a menu on the top bar; dialogs open above the full-screen map; Esc closes a dialog without leaving full screen.
- **Header fix:** the Best time showed as a solid purple box because the PRO badge shared its class. Renamed; Best is purple text, grey before a first lap.
- **Tools row:** Undo, History and a menu (clear markers, reset line, speed labels). Map buttons stack on the right on phones too.

## Dec 25 2026: replays, link previews, medals kept secret, physics docs, security

**At a glance**

- **Shipped:** PRs #27–#37. Physics changed once (PR #27, `PHYS` 4 → 5).

### Slides cost speed (PR #27, `5b3f4b5`, physics version 5)

A car over the grip limit used to keep most of its speed and follow its line, so the fastest searched laps cornered at up to 3.4 × grip. The cornering force the tyres couldn't give (`ex = demand − grip`) now scrubbed 8 × that in speed:

```
aLong = −min(1, (ov − 1) / 0.25) · 0.45 · grip  −  8 · ex
```

- Pro ghosts slowed by 0–0.45 s and slid about half as long; careful-plan times, medals and pro lines were unchanged (the line optimiser uses the ideal lap, which doesn't slide).
- `publish-days.js` started redoing the pro ghosts of today's and later days stored by an older core.
- `PHYS` 5 dropped local best times; Help explained where slides come from.
- Tests: the 145% fast-corner case checks it settles to the limit; the race overtake test checks attacks change the result (late dives no longer gained on Kestrel).
- This term became the "magic brake" fixed by physics 6 (see above).

### Security hardening (PRs #28, #29, #30)

- **Supply chain:** every workflow action pinned to an exact commit (version in a comment); Supabase CLI pinned to 3.8.0; read-only default token permissions for CI, Determinism and Supabase; Dependabot keeps the pins current (PR #29 bumped `supabase/setup-cli` 1.7.3 → 3.2.0).
- **Headers:** the build writes `dist/_headers` for Cloudflare Pages: a strict Content-Security-Policy (the page's two inline scripts by hash, own fonts, `data:` icons, connections only to the Supabase project), no framing, nosniff, HSTS, Permissions-Policy, COOP. Sent as a header rather than a meta tag so the page still runs where a host adds scripts. `tests/build.test.js` checks it. PR #30 allowed Cloudflare Web Analytics' beacon, which the first policy blocked; Cloudflare's bot-detection inline snippet stays blocked.
- **Privacy:** Inter and Titillium Web are served from the site (`src/fonts`, OFL), so browsers no longer contact Google Fonts.
- **Leaderboard:** names with slurs, hate terms or explicit sexual words are refused (folded matching catches look-alike spellings; whole-word matching spares names like Scunthorpe); the player id must be a UUID; rate limit 60/hour per network plus 20/hour per player.
- Removed `deploy/homelab` (hosting is fully external).

### Link previews (PR #31, `ada9bb6`)

Open Graph and Twitter card tags, with a 1200 × 630 image (`src/og.png`, drawn from Ardena's Pro line by `tools/og-image.js`). The build copies it to `dist/og.png`; a build test checks the tags and the image size.

### Open on today's daily (PR #32, `3e0c81d`)

Every visit starts on the daily (it used to open on the last track played). Saved lines, bests and the random seed for other tracks are kept. A live-reload snapshot keeps its own track.

### Full-screen map on desktop (PR #33, `773625c`)

The full-screen button shows on desktop too, using the browser's real full screen. The corner editor floats bottom-left; F toggles full screen and Esc leaves it (not while typing or with a dialog open). Leaving and quickly re-entering no longer drops out. New desktop browser test.

### How it works tidy-up and Physics card (PR #34, `eef6503`)

Six matching cards in a 3 × 2 grid (two columns on tablets, a collapsed list on phones), each with three short items. A new Physics card explains the grip budget, the limit colours and slides in plain words. Race-mode help stays in the page, hidden.

### Physics documentation (PR #35, `72386ca`)

`docs/physics/`: eight HTML pages on the whole simulation (overview, track and line, grip and speed, car simulation, sliding, daily generator, Pro line and medals, determinism and scoring), with shared styles using the game's fonts so they work offline. Every formula and constant is cited to `src/core.js`.

### Medal times instead of the pro line (PR #36, `b3797b8`)

The server stores per-car medal reference times for each daily (`tools/medal-refs.js`, run by `publish-days.js`), and `today_track` sends those instead of the pro line until the day closes, so the optimal line can't be read from the page during the day. The page uses them for medal targets and sector colours; an e2e test checks the page and the server tool give identical times. A day without medals keeps sending its pro line, so either deploy order is safe. Migration `20261226000000_medal_refs.sql`. Also fixed `docs/leaderboard.md` (it described a time floor the submit function doesn't have) and the generator pass rate in `design.md`.

### Nicer replays (PR #37, `3056123`)

Leaderboard replays default to a follow camera that zooms in on the car sprite (brake lights when braking), with a fading trail coloured by what the car is doing and a small whole-track map. A button switches to the whole-track view with the plan's markers. Both draw track edges, a chequered start line, the planned line, a speed and status readout, the lap clock and progress. Pause and 1×/2×/4× speed; only the newest replay animates; a negative first frame no longer breaks the camera.

## Dec 24 2026: track limits and random tracks

**At a glance**

- **Shipped:** PR #25 (track limits, a core change) and PR #26 (random track, no core change).

### Track limits (PR #25, `fc0930c`)

A search for the physically fastest lap found 3.5 s on Ardena by planning the line across the grass, where the game only lowered grip. The core now flags `limits` (the planned line goes past the kerbs: `buildLine` counts `offCount`) and:

- the game shows "Track limits" instead of a time, with no best, medal, sectors or Post button; the Plan box says "Off track" and the map warning says laps won't count until the line is back on;
- the lap checker refuses such laps;
- pro ghosts must be within limits (all 383 stored pro lines were).

A car that only slides wide onto the grass during a lap is still fine: the lost grip already costs time. The core change redeployed the Supabase functions, and older pages had to reload before posting.

### Random track (PR #26, `bec9cff`)

A Random row in the setup panel with the track's seed and a "New track" button. The track comes from `C.dailyTrack` with a random 32-bit seed; its pro line (medal targets) is worked out once per seed on the device and cached. The seed goes into challenge codes (`rs`), so a friend loading the code gets the same circuit. Random tracks have no leaderboard.

## Dec 23 2026: daily tracks, leaderboards, determinism and the midnight release

**At a glance**

- **Shipped:** PRs #4–#9 and #12–#24, the biggest day: the daily track, cross-browser determinism, the leaderboard backend and screens, Pro ghosts, and the midnight release workflow.

### Daily track, sectors and the intro (PR #4, `b2cf9a6`; PR #5, `a722154`)

- **Daily #n** (Daily #1 = Dec 23 2026) is generated from n alone: a seeded star polygon with arc-rounded corners, rejected and retried unless it is 1.25–2.15 km, no corner under 14 m, 55 m clear of itself, with 70 m of straight either side of the start and 6–12 turns, at least two of them slow. Plans, times and race results are kept per day; codes carry the day.
- **Pro lines** for days 1–380 precomputed by `tools/daily-lines.js` into `src/daily-pro.js` (62 characters a day, checksummed against the track); later days fall back to a short on-device search.
- **Sectors:** three per lap, boundaries on straight ground near the thirds, interpolated split times from `simulate({ splits })`, a live sector flash, sector cards on the result, personal-best sectors saved, and a Share button (emoji per sector; share sheet on phones, clipboard elsewhere). PR #5: sector colours follow your own bests (green beats your best, yellow doesn't, purple is a new best at gold pace, grey on the first lap); the share card keeps pace against the medal reference so friends' cards compare.
- **Animated intro:** a grid of every action, on the first visit and from the ? button; respects reduced motion.

### Phone editing and full screen (PR #6; PR #7, `1686289`)

- **Marker editing** (`77dd875`): a marker near the bottom of the map opened the editor over itself, leaving Delete where the marker was. The map can now scroll past its edge while the sheet is open; the sheet is compact (305 → 213 px tall on a 390 px phone); Delete moved beside the title, needs a second tap within 3 s on touch screens, and every delete has an Undo toast. Handles and markers only move after 10 px of travel; 40 px touch hit radius.
- **Phone full-screen map** (`efd9b47`): a top bar with exit, track/car, last/best/plan, undo and a speed-trace toggle; tools and Run lap float at the bottom. Existing controls are moved, not duplicated.
- **Pick, then drag** (`d8012e8`): zoomed out, handles sat a finger-width apart and most pans grabbed one (62 of 72 in a test, 0 after). On touch screens the first tap picks a marker or handle and only a picked item drags. Hit zones are fixed screen pixels; a dragged marker slides along its own 60 m of line.
- **Safari bars** (PR #7): iPhone Safari tinted its bars from the green full-screen background and kept them green after exiting. The stage is now dark, the page declares `theme-color`, and exiting nudges the scroll by 1 px so Safari re-reads it.

### Bit-identical physics in every browser (PR #8, `1cfe491`, `d8b9df5`)

Safari, Firefox and WebKit round `Math.hypot`, trig, `cbrt` and `pow` differently in the last bit, so the same plan gave slightly different numbers (up to 5e-10 s) than Chrome, and a plan on a spin threshold could spin on one device and not another. The core now uses `CORE.DM`, built only from operations JavaScript requires to round identically, and `sq()` instead of `**`; a unit test bans the engine-dependent functions in `src/core.js`. All 1000 daily tracks and 380 stored pro lines were unchanged. `tests/fingerprint.js` runs 887 values (laps on every track, car and setting, a race, 40 dailies, raw maths probes); a Playwright spec and a safaridriver script compare browsers against Node.

### Midnight release and CI (PR #9, `8e8751c`; PR #12, `b02dec1`)

- `nightly.yml` merges PRs labelled `release-at-midnight` whose checks passed, then redeploys Pages (merges by the workflow token don't trigger push workflows). It starts at 23:30 Eastern via two crons, one per daylight-saving offset, and waits for midnight. It also tops up the daily pro lines with a PR when fewer than 45 days are stored ahead.
- `tools/ci-changes.js` maps changed files to the unit, browser and determinism jobs; skipped jobs count as passed, so a docs-only PR still merges at midnight. The macOS determinism job also runs weekly to catch browser updates.

### How it works, tab icon, footer (PR #13, `b9ccf07`)

How it works became a full-width grid of four cards under the game (folded on phones). A tab icon (the logo simplified for 16 px, plus PNGs for older browsers and iOS home screens) and a footer with a copyright line and an honesty note.

### Shared plan scoring; Deno in the determinism check (PR #14, `c9fbd37`)

Code encoding and decoding, marker cleaning and time-trial scoring moved from the page into the core (`encodePlan`, `decodePlan`, `canonPlan`, `scorePlan`) so the game and the leaderboard server share one implementation. Codes stay byte-identical. The game now drives the plan its code gives back (handles to 0.5 m, markers rounded); before, a 2 cm brake-point rounding could change a near-the-limit lap by over a second. A Deno job (the Supabase Edge runtime) must match Node bit for bit.

### Secret daily seeds (PR #15, `ecbb8f4`)

`dailyTrack` takes an optional 32-bit seed. `tools/daily-seed.js` derives each day's seed as HMAC-SHA256(`RLL_DAILY_SECRET`, day), so a seed brute-forced from a published track reveals nothing about tomorrow's, and prints the `days` row: track, pro line, opening time at 00:00 New York (EST/EDT aware) and the core hash.

### Leaderboard screens and backend (PRs #16–#21)

- **Screens** (PR #16, `92817aa`): boards picked by map, car and downforce; today's board is LIVE with a countdown to midnight in New York, closed dailies are FINAL and their top 20 can be watched, re-simulated from the posted plan. Post to leaderboard when a lap beats your posted best; a feedback form (bug, idea, other; optional plan; honeypot). The build injects the backend from `RLL_SUPABASE_URL` and `RLL_SUPABASE_ANON` (public values) or `RLL_LB_MOCK=1` for a preview, plus the core hash. Without them everything stays hidden.
- **Backend** (PR #17, `81e0515`): `supabase.yml` deploys the schema, the submit and feedback Edge Functions (with the core, generated by `scripts/build-functions.js`) and their secrets, then stores today's and tomorrow's server dailies with `tools/publish-days.js`. The schema grants the service role exactly what's used. With the backend on, the game takes today's daily from the server (one global track from midnight New York).
- **Deploy fixes** (PRs #18–#21): `db push --linked`; the IPv4 Supavisor pooler in session mode (GitHub runners have no IPv6 and the database host is IPv6-only); `--yes` for the schema push, secrets and function deploys, which can't prompt without a terminal.

### Separate daily saves; race mode hidden (PR #22, `d636756`)

The server's daily and the built-in offline daily are different circuits with the same number, so their plans, bests, sectors and ghosts live under separate keys (`dailys7` and `daily7`). Race mode is hidden, not removed, behind `RACE_ON = false`; a saved race mode loads as time trial.

### Start screen and UI cleanup (PR #23, `2fe1301`)

A 2 × 4 start screen that never scrolls inside itself (a Leaderboard tile replaces the hidden + Pass tile). "Line potential" became "Potential"; buttons read as buttons; trace labels no longer overlap on narrow screens.

### Pro ghosts (PR #24, `b84957b`)

`tools/pro-ghost.js` turns a daily's pro line into a drivable plan for each car and downforce (corner markers at the braking zones, backed off until clean, then each corner raised while it gets faster). `publish-days.js` stores them in `days.ghosts`. The `pro_board` view shows a Pro row's time while the daily is open and its code only after it closes. Migration `20261224010000_pro_ghosts.sql`. Re-encoding an already decoded plan rounded the start handle twice (0.00004 s); a new test caught it.

## Dec 22 2026: exact curvature and a visual refresh

**At a glance**

- **Shipped:** PR #2 (`143ffc0`, physics version 4) and PR #3 (`2f619c2`).

### Exact curvature (PR #2)

Audit findings: Catmull-Rom is only C1, so curvature jumped at every handle (a straight into a 30 m corner swung between 20 and 95 m radius). The 3-point circle and 7 m average hid the spikes but flattened real corner peaks (apexes up to about 40 km/h too fast, laps 1–2.4 s optimistic), made lap time depend on sample spacing (0.5–0.9 s between 1 m and 0.25 m), and read a line folding back on itself as a 50 m bend. A handle dropped on its neighbour kinked the line in about 45% of cases. Sliding cars could drift sideways at twice their speed and cross the centre of a tight bend. Races compared cars by centreline offset, so a pass could deadlock for a whole race.

- Line and track: closed C2 cubic spline with centripetal knots; curvature exact from derivatives; close handles merged; |k| capped at 1/m.
- Drift capped at 0.35 × speed; inside offset kept at k·d ≤ 0.65.
- Races: the car ahead is measured across the follower's own line; passes aim beside it and switch sides when one closes.
- Pro lines re-optimised; `PHYS` 4 (plans kept, old bests dropped). New `tests/geometry.test.js`.

### Visual refresh (PR #3)

Follow, Chase and Whole-track cameras for runs (Chase falls back to Follow with reduced motion); rotation-aware transforms and cars drawn between recorded frames so they glide when zoomed; a minimap; a live gap to your best or a friend's ghost; a fading trail; modernised styling (glass HUD, segmented controls, gradient Run button). New e2e test for the camera modes.

## Dec 21 2026: initial import

**At a glance**

- **Shipped:** PR #1 (`417d3d8`): the project as uploaded. Physics core, single-file app, Node and Playwright tests, tools, docs, homelab deploy files (removed Dec 25), and the CI and GitHub Pages workflows. On import: 17/17 unit tests and 10 Playwright tests passed (2 skipped by design on the phone viewport).
