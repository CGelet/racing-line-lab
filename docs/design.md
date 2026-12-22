# Design notes

## Physics model (src/core.js)

Units are metres, seconds, m/s. Everything runs at a fixed step `DT = 1/120 s`.

**Tracks and lines.** A track is a closed list of centerline points; a racing line is the player's list of handles (one per track point). Both are turned into a closed centripetal Catmull-Rom curve (no overshoot when handles bunch up) and resampled every 1 m. Curvature `k` (1/radius, signed: + turns left) is measured from the resampled path with a 3-point circle over ±3 m, then averaged over 7 m. Line points more than `width/2 + 1.5 m` from the centerline are on the grass.

**Grip and downforce.** One grip budget shared by braking, accelerating and cornering (friction circle):

    grip(v) = mu * (g + df * v²)          (× 0.55 on grass)

**Corner limit.** Solving `v² k = grip(v)`:

    v_max = sqrt(mu g / (|k| - mu df))    (flat out if |k| <= mu df)

**Longitudinal.** Drive is power-limited: `min(aMax, pm / v)`. Drag is `drag v² + roll`. Brakes up to `brakeMax`, limited by the grip left after cornering: `sqrt(grip² - (v² k)²)`. Part throttle `t` gives `t × drive − (1 − t) × engBrake × min(1, v/25)` (engine braking grows with revs).

**Over the limit** (ratio = demand / grip):
- up to 1.03: tyres scrub a little, no slide;
- above: understeer. The car drifts outward (offset `d` grows), which opens the radius (`k / (1 − k d)`), and the scrubbing tyres slow it by up to 0.45 g, so mild overspeed settles back to the limit;
- above 1.7 (not on grass): spin, the car loops round for 2.2 s, losing most of its speed.

**Offset paths.** A car at offset `d` from its line follows curvature `k / (1 − k d)` and covers `(1 − k d)` metres of path per metre of line. This is what makes running wide self-correcting and the inside line tighter but shorter.

**Ideal lap.** A forward pass (accelerate as hard as grip allows) and a backward pass (brake as late as grip allows), capped by the corner limit at each metre. No plan that stays within the grip limits beats it (a test checks this).

**Cars** (`CARS` in core.js): GT3, Formula and Hot hatch differ in mu, power, drag, brakes and downforce. Downforce settings multiply df and drag: Low (×0.5, ×0.82), Medium (×1, ×1), High (×1.7, ×1.25).

## Plans and markers

- **Corner:** brake (at up to brakeMax) to a target speed, hold it, back to full throttle `len` metres after the marker.
- **Throttle:** caps throttle at a percentage until the next corner marker.
- **Pass (races only):** if a car is within `gap` metres ahead, move `±3.2 m` beside it toward the inside (or outside) of the next corner and delay the next brake point by `late` metres.

## Races

All cars step together. Positions are compared by progress along the centerline (interpolated within each 1 m segment).
- **Slipstream:** car ahead 3–35 m, laterally within 2.4 m: drag × `1 − 0.38 (1 − gap/35)`.
- **Dirty air:** within 20 m behind in a corner: grip × 0.93.
- **Blocking:** overlapping car ahead within 14 m caps your speed, hard below a car length.
- **Passing:** a faster or held-up car moves beside the car ahead on straights (or in fast bends after being held up for 0.8 s) when there's room, and returns to its line once clear.
- **AI:** drives a rolling-lap ideal speed profile on the track's pro line with grip scaled so its flying lap hits a target: Easy ≈ bronze pace, Medium ≈ silver, Hard ≈ gold (`gsForLap`). It looks ahead 0.35 s so it brakes on time.
- **Grid:** two-wide, 9 m apart, behind the line; the player starts last.

## Medals

From the fastest ideal lap on the pro line across all downforce settings for that track and car (`best`): gold `best × 1.04`, silver `× 1.10`, bronze `× 1.18`. Pro lines are found by `tools/optimize-prolines.js` and stored in `TRACKS[id].pro`.

## Save format (localStorage `racing-line-lab-v1`)

    { ver, track, car, aero, gm: 'tt'|'race', diff, laps, name,
      plans: { [track]: { ctrl: [[x,y]...], marks: [...] } },
      best: { 'track|car': seconds }, last: {...}, races: { 'track|car|diff': { pos, time } } }

Markers: `{ id, type: 'corner'|'thr'|'pass', u (0..1 along the line), v, len, val, side, late, gap }`.

## Challenge code format

`RLL1-` followed by base64url of JSON:

    { n: name, tr: track, c: car, a: aero,
      d: [[dx,dy]...],      // handle offsets from the track's points, rounded to 0.5 m
      m: [['c', u, v, len] | ['t', u, val] | ['p', u, outside?1:0, late, gap]] }

The receiver rebuilds the line, re-simulates the lap with the sender's car and downforce, and shows the recomputed time; every value is clamped and validated on load.
