# Design notes

## Physics model (src/core.js)

Units are metres, seconds, m/s. Everything runs at a fixed step `DT = 1/120 s`.

**Tracks.** A track is a closed list of centerline points, turned into a closed C2 cubic spline through the points (centripetal knot spacing, so it stays close to the points when they bunch up) and resampled every 1 m. Position, heading and curvature are all continuous: there are no kinks or curvature spikes at its points. Curvature `k` (1/radius, signed: + turns left) is computed exactly from the spline's derivatives, with no averaging, so a corner's real tightness reaches the physics and lap times don't depend on the sample spacing.

**Lines (corner handles).** A racing line is a plan: one `[s, lat]` per handle, `s` the distance along the centreline and `lat` the offset across it (+ = left). The handles come from the track (`cornerHandles`): one on the start line, then for every corner (`findTurns`, tighter than 120 m radius) a turn-in, an apex and an exit, plus a guide handle on straights longer than 200 m. The apex is where half the corner's direction change is done; turn-in and exit sit about one corner radius (15 to 80 m) before and after the bend, which is where a racing line is at the edge. Each corner keeps 20 m clear of its neighbours, and handles never come closer than 10 m. The line is the centreline moved sideways by a smooth curve through the offsets (`planLine`), so the default plan (all 0) is the centreline itself and any plan follows the track's shape. The offset curve is C2: the slopes and second derivatives of a periodic cubic spline seed a quintic per span, with the slopes limited (flat at a peak or dip, at most three times either neighbouring chord), and hidden knots every 25 m on the straight between handles. A plain cubic spline was smoother still but swung 10 m for a 5 m handle move; this curve never passes its handles. The line's curvature is that of the offset curve, worked out exactly at every centreline metre (`r' = a t + b n`, `a = 1 - k lat`, `b = lat'`) and resampled evenly along the line.

Before corner handles (up to the RLL1 format), a line was a spline through one point per track handle, so corners had 1 to 3 handles depending on how the track was drawn. Old saved lines and RLL1 codes are converted (`planFromPoints`: the old line's offset where each new handle sits).

Why not Catmull-Rom (used up to PHYS 3): it's only C1, so curvature jumps at every handle (a straight into a 30 m corner swung between 20 m and 95 m radius), and the 3-point-circle measure that smoothed it over flattened real corner peaks (short corners up to ~40 km/h too fast) and read a line folding back on itself as a gentle ~50 m bend.

**Grip and downforce.** One grip budget shared by braking, accelerating and cornering (friction circle):

    grip(v) = mu * (g + df * v²)          (× 0.55 on grass)

**Corner limit.** Solving `v² k = grip(v)`:

    v_max = sqrt(mu g / (|k| - mu df))    (flat out if |k| <= mu df)

**Longitudinal.** Drive is power-limited: `min(aMax, pm / v)`. Drag is `drag v² + roll`. Brakes up to `brakeMax`, limited by the grip left after cornering: `sqrt(grip² - (v² k)²)`. Part throttle `t` gives `t × drive − (1 − t) × engBrake × min(1, v/25)` (engine braking grows with revs).

**Over the limit** (ratio = demand / grip):
- up to 1.03: tyres scrub a little, no slide;
- above: understeer. The car drifts outward (offset `d` grows, at most 0.35 × speed sideways, a ~20° slip angle), which opens the radius (`k / (1 − k d)`), and the scrubbing tyres slow it by up to 0.45 g, so mild overspeed settles back to the limit;
- above 1.7 (not on grass): spin, the car loops round for 2.2 s, losing most of its speed.

**Offset paths.** A car at offset `d` from its line follows curvature `k / (1 − k d)` and covers `(1 − k d)` metres of path per metre of line. This is what makes running wide self-correcting and the inside line tighter but shorter. On the inside of a bend `k d` is held at or below 0.65, so a car never crosses the bend's centre (the offset path would fold and the car would jump).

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
- **Relative position:** the car ahead is placed across the following car's own line at the point where it is (not by centerline offsets, which differ by metres between two cars on the same sweeping line). Overlap, slipstream, dirty air and passing all use this.
- **Passing:** a faster or held-up car moves beside the car ahead on straights (or in fast bends after being held up for 0.8 s) when there's room, keeps aiming beside it as it moves (switching sides if that side closes), and returns to its line once clear.
- **AI beside another car** caps its speed to the corner limit of the offset path it's actually on.
- **AI:** drives a rolling-lap ideal speed profile on the track's pro line with grip scaled so its flying lap hits a target: Easy ≈ bronze pace, Medium ≈ silver, Hard ≈ gold (`gsForLap`). It looks ahead 0.35 s so it brakes on time.
- **Grid:** two-wide, 9 m apart, behind the line; the player starts last.

## Medals

From the fastest ideal lap on the pro line across all downforce settings for that track and car (`best`): gold `best × 1.04`, silver `× 1.10`, bronze `× 1.18`. Pro lines are found by `tools/optimize-prolines.js` and stored in `TRACKS[id].pro`.

## Daily tracks

Daily #n (#1 = 23 Dec 2026, changing at local midnight) is generated from n alone by `dailyTrack` in `core.js`:

1. A seeded random number generator picks 9–14 corner points around a circle at random distances from the middle (about a third are pulled deep inward, which makes hairpins and esses). Points ordered by angle never make the polygon cross itself.
2. Each corner is rounded with an arc of random radius (usually tight), and handles go at the arc ends, along the arc and every ~100 m on straights. Handles closer than 20 m are merged.
3. The start line goes 35% along the longest straight, and the map is turned so that straight runs left to right along the bottom. Handles are rounded to whole metres, so tiny floating-point differences between browsers can't change the track.
4. The candidate is rejected if it is shorter than 1.25 km or longer than 2.15 km, has a corner tighter than 14 m, comes within 55 m of itself between parts 150 m apart, lacks 70 m of straight either side of the start line, has fewer than 6 or more than 12 turns or fewer than 2 slow corners (under 38 m), or is too long and thin. The next seed is tried; about 1 in 16 pass.

The pro line (AI line and medal reference) comes from `optimizeLine` (sideways search per handle, then random search moving handles across and along the track, GT3 medium downforce), precomputed by `tools/daily-lines.js` and stored in `src/daily-pro.js` as `2` + base64url: the passing candidate's index, a checksum of the track's handles, the number of line handles, then per line handle its distance along the track from its default spot (0.5 m steps) and its offset across (0.25 m steps). The optimiser works on that grid, so the stored line is exactly the optimised one. Data in the older format, or whose checksum or handle count doesn't match, is ignored. For a day past the stored range the game runs a shorter search once on the device and caches it.

Plans, bests and race results for the daily are stored under `daily<n>`; challenge codes made on a daily carry `dn: n` and only load on that day.

## Sectors

Each track has two sector boundaries (`C.sectors`, centreline indices): near a third and two thirds of the lap, moved to the straightest point within 8% of the lap either side. `sectorS(line)` gives the distance along a line where it crosses each one, and `simulate(..., { splits })` returns the interpolated crossing times. In the game a sector's colour compares it with your best for that sector: green when it beats it, yellow when it doesn't (a tie counts as not beating it), purple for a new best at gold pace, grey on the first lap. The share card instead shows pace, comparing each sector with the same sector of the medal reference lap (the ideal lap on the pro line with the best downforce): within 4% 🟩, 10% 🟨, 18% 🟧, slower 🟥, with a legend line, so friends' cards are comparable. Personal best sectors are kept per track and car (`sec`), each the best of that sector across laps.

## Save format (localStorage `racing-line-lab-v1`)

    { ver, track, car, aero, gm: 'tt'|'race', diff, laps, name,
      plans: { [track]: { ctrl: [[x,y]...], marks: [...] } },
      best: { 'track|car': seconds }, last: {...}, races: { 'track|car|diff': { pos, time } },
      sec: { 'track|car': [s1, s2, s3] }, intro: 1 once the intro has been seen }

For the daily, `track` in these keys is `daily<n>`.

Markers: `{ id, type: 'corner'|'thr'|'pass', u (0..1 along the line), v, len, val, side, late, gap }`.

## Challenge code format

`RLL2-` followed by base64url of JSON:

    { n: name, tr: track, dn: daily number (daily only), c: car, a: aero,
      d: [[along, across]...],   // per corner handle: m along the track from its default spot (0.5 m steps), offset across (0.25 m)
      m: [['c', u, v, len] | ['t', u, val] | ['p', u, outside?1:0, late, gap]] }

`RLL1-` codes (before corner handles) have `d: [[dx,dy]...]`, offsets from the track's points rounded to 0.5 m; they still load and are converted to the nearest plan, so their recomputed time can differ slightly from the sender's.

The receiver rebuilds the line, re-simulates the lap with the sender's car and downforce, and shows the recomputed time; every value is clamped and validated on load.
