# Internal changelog

Every release, with the technical detail and how to undo it. The same content, laid out for reading, is in `docs/changelog.html`. The short, player-facing version is the "What's new" dialog in `src/app.html` (footer link), which says what changed for players but not how the physics works. Releases before Dec 27 2026 will be added later from the git history.

## Dec 27 2026: physics version 6, realistic slides

**At a glance**

- **Shipped:** PR #39 (`claude/realistic-slides`, merge `3c843a0`), released straight away rather than at midnight.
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

