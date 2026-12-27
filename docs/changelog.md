# Internal changelog

Every change, with the technical detail and how to undo it. The short, player-facing version is the "What's new"
dialog in `src/app.html` (footer link), which deliberately says what changed for players but not how the physics
works. Earlier releases (before Dec 27 2026) will be written up here later from the git history.

## Dec 27 2026: physics version 6, realistic slides

**Why.** The Dec 25 slide model (PR #27) turned a slide into a magic brake: its deceleration grew without limit with
the overload (`aLong = −min(1,(ov−1)/0.25)·0.45·grip − 8·ex`), so a car arriving far too fast shed speed at up to
11–16 g, far harder than its brakes (3 g), and was back on the line at the corner's limit. On every track and car a
lap with no brake markers beat a braked one, and the fastest-lap search exploited it. Reported by a player
(their Daily #4 lap with no brake markers, 37.53 s, beat the Pro ghost's 39.16 s).

**How it was chosen.** A local-only physics lab (branch `claude/physics-lab`, never pushed) put each candidate fix
behind a switch and compared them on 4 tracks × 3 cars (132 cases; `lab/REPORT.md` on that branch). The shipped
stack is the lab's "3+4+5+6 + spins keep going" at 80% sliding grip. It matches the lab bit for bit, with the brake
change on top. Rejected: a plain deceleration cap (sliding still won on 8 of 12 boards) and a cap with a recovery
penalty (it fixed the result but with an arbitrary penalty, not physics).

**What changed in `src/core.js`** (see `docs/physics/sliding.html` for the full model):

- Two-level grip: a sliding tyre grips at `SLIDE_MU` = 80% of peak, fading in between 3% and 18% over the limit
  (`SLIDE_FADE`). Once sliding, the car regrips only when the bend asks for less than the sliding grip.
- Running wide: the cornering force the sliding tyres can't give pushes the car outward; drift cap 0.7·v (was 0.35·v);
  sideways momentum decays as `exp(−2·DT)` (was `exp(−5·DT)`); the free return to the line after a slide is slower
  at the limit (floor 0.06, was 0.15) and quick when off the track (0.6).
- Slide deceleration comes from the sliding grip, `gS·sinA` with the slip angle between 9° and 30°: never more than
  half the tyres' grip.
- Brake and throttle markers keep acting during a slide (they used to be ignored): braking slows harder but turns
  less, and throttle pushes the car wider.
- Spins: the car keeps travelling the way it was going (drifts outward at `v²k`) and slows at `SLIDE_MU·grip`. The
  old spin slowed at 1.4·grip while following the line.
- Sideways drift is part of the car's speed: progress along the line is `sqrt(v² − vd²)`, so running wide costs time.
- Brakes are limited by tyre grip at speed on the downforce cars: Formula `brakeMax` 30 → 60 m/s², GT3 18 → 26.
  Formula with high downforce now brakes at up to about 6 g at speed (it was capped at 3.06 g while cornering at 5.5 g).

**Effect** (lab report): braking beats a no-marker lap by 4–6 s on average; the hardest braking in the fastest laps
the search finds is about 4–6 g. Good laps barely move: the player's Daily #4 line is 37.60 s braked (37.53 s before)
and 39.50 s with no markers. The Pro ghost is a reference lap, not the best possible lap, and can be beaten.

**Also in this release**

- `PHYS` 5 → 6 in `src/app.html`: personal bests, last times, races, sector bests and the "already posted" times
  from the old physics are dropped on load.
- Migration `20261227000000_physics_v6.sql`: runs on today's daily (Daily #5) and later, and on every permanent
  track, are moved to `runs_physics5` (service role only), so those boards start fresh. Closed dailies keep their
  final boards. `tools/publish-days.js` redoes today's and later days' pro ghosts and medal times for the new core
  hash on deploy (it does this for any core change).
- New-player tip (`#hint`): the first time a player opens each track, one line about braking before tight corners.
  It goes once a brake marker is placed, a lap is run, or it's dismissed (`S.hinted`, per track).
- Intro and Physics card text updated for the new sliding.
- "What's new" dialog (`#wn`), opened from the footer.
- Tests: no-marker laps can't beat the line's ideal lap (Coastline Formula exempted: a 0.6 s, 1.4 g run wide through
  a fast kink), a slide never slows the car harder than its tyres could, Formula brakes reach full grip at
  200 km/h, plus e2e tests for the tip and What's new. Fixed a day-dependent e2e test (the full-screen corner test
  clicked a fixed control point, which Daily #5 puts under the toolbar).
- Docs: `docs/physics/sliding.html`, `limits.html`, `car.html`, `docs/design.md`, this changelog.

**Restore point.** Branch `claude/restore-physics-5` is the last commit on the old physics (`57d40ed`, PR #38).
To roll back:

1. Revert this release's merge commit on `main` (a PR from a `claude/` branch), which brings back the old core,
   `PHYS = 5` and the old docs. Cloudflare Pages and the Supabase workflow redeploy, and `publish-days.js` redoes
   today's ghosts and medals for the old core hash.
2. Put the old times back, in the Supabase SQL editor:
   `delete from runs where day is null or day >= 5; insert into runs overriding system value select * from runs_physics5;`
   (this drops any times set on the new physics).
3. Players' local bests on the old physics are already gone from browsers that loaded version 6. They can't be
   restored, but new runs set new ones.
