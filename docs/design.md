# Design notes

## Physics model (src/core.js)

Units are metres, seconds, m/s. Everything runs at a fixed step `DT = 1/120 s`.

**Tracks and lines.** A track is a closed list of centerline points; a racing line is the player's list of handles (one per track point). Both are turned into a closed C2 cubic spline through the points (centripetal knot spacing, so it stays close to the handles when they bunch up) and resampled every 1 m. Position, heading and curvature are all continuous: there are no kinks or curvature spikes at handles. Curvature `k` (1/radius, signed: + turns left) is computed exactly from the spline's derivatives, with no averaging, so a corner's real tightness reaches the physics and lap times don't depend on the sample spacing. Handles closer than 0.5 m to the previous one are merged. `|k|` is capped at 1 (1 m radius): a line that folds back on itself has to be driven at walking pace. Line points more than `width/2 + 1.5 m` from the centerline are on the grass.

Why not Catmull-Rom (used up to PHYS 3): it's only C1, so curvature jumps at every handle (a straight into a 30 m corner swung between 20 m and 95 m radius), and the 3-point-circle measure that smoothed it over flattened real corner peaks (short corners up to ~40 km/h too fast) and read a line folding back on itself as a gentle ~50 m bend.

**Grip and downforce.** One grip budget shared by braking, accelerating and cornering (friction circle):

    grip(v) = mu * (g + df * v²)          (× 0.55 on grass)

**Corner limit.** Solving `v² k = grip(v)`:

    v_max = sqrt(mu g / (|k| - mu df))    (flat out if |k| <= mu df)

**Longitudinal.** Drive is power-limited: `min(aMax, pm / v)`. Drag is `drag v² + roll`. Brakes up to `brakeMax`, limited by the grip left after cornering: `sqrt(grip² - (v² k)²)`. Part throttle `t` gives `t × drive − (1 − t) × engBrake × min(1, v/25)` (engine braking grows with revs).

**Over the limit** (ratio = demand / grip):
- up to the car's peak band (Formula 1.03, GT3 1.05, hot hatch 1.07): tyres scrub a little, no slide. Slicks with downforce peak sharply, road tyres gently;
- above: a slide. A sliding tyre grips less (fading over the next 15% from peak to the car's sliding grip: Formula 80%, GT3 and hatch 85%), and whatever cornering force it can't give pushes the car outward, so it runs wide past its turn point. It only regrips once the bend asks for less than the sliding grip. The slide slows the car out of that reduced grip (never more than the tyres give), brake and throttle markers still act (braking slows harder but turns less; throttle pushes wider), and sideways drift comes out of the car's speed. The sliding tyres' friction also pushes against an outward drift, holding the car in;
- above 1.7 (not on grass): spin for 2.2 s; the car keeps going the way it was travelling, usually off the outside of the corner. It slides straight on (the grass slows the whole motion, not just the outward part) until it stops spinning, then steers back; the plan shows that stretch as rejoining (light blue).

**Back to the line.** After running wide the car's sideways speed is real momentum. The tyres stop the outward drift and steer it back, arriving on the line with no overshoot, using only the grip that cornering and the engine leave unused (at least 0.1 g, 0.3 g on grass). Nothing floats it back for free, so a wide arc costs grip and time. A slide can carry up to 30 m from the line; grass and gravel soak up the outward drift, so the car slows its sideways run instead of meeting a wall.

**Brakes** on the downforce cars are strong enough that braking at speed is limited by tyre grip, as in real high-downforce cars (Formula up to about 6 g with high downforce).

**Offset paths.** A car at offset `d` from its line follows curvature `k / (1 − k d)` and covers `(1 − k d)` metres of path per metre of line. This is what makes running wide self-correcting and the inside line tighter but shorter. On the inside of a bend `k d` is held at or below 0.65, so a car never crosses the bend's centre (the offset path would fold and the car would jump).

**Ideal lap.** A forward pass (accelerate as hard as grip allows) and a backward pass (brake as late as grip allows), capped by the corner limit at each metre. The game's Potential also tries cornering into the car's peak band (paying the scrub) and keeps the fastest; no clean plan beats Potential (a test checks this).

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
4. The candidate is rejected if it is shorter than 1.25 km or longer than 2.15 km, has a corner tighter than 14 m, comes within 55 m of itself between parts 150 m apart, lacks 70 m of straight either side of the start line, has fewer than 6 or more than 12 turns or fewer than 2 slow corners (under 38 m), or is too long and thin. The next seed is tried; about 1 in 21 pass (measured over Daily #1 to #380).

The pro line (AI line and medal reference) comes from `optimizeLine` (sideways search per handle, then 4000 random-search steps, GT3 medium downforce), precomputed by `tools/daily-lines.js` and stored in `src/daily-pro.js` as base64url: the passing candidate's index, a checksum of the track's handles, then each handle's offset in 0.25 m steps. Data whose checksum doesn't match is ignored. For a day past the stored range the game runs a shorter search once on the device and caches it.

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

`RLL1-` followed by base64url of JSON:

    { n: name, tr: track, dn: daily number (daily only), c: car, a: aero,
      d: [[dx,dy]...],      // handle offsets from the track's points, rounded to 0.5 m
      m: [['c', u, v, len] | ['t', u, val] | ['p', u, outside?1:0, late, gap]] }

The receiver rebuilds the line, re-simulates the lap with the sender's car and downforce, and shows the recomputed time; every value is clamped and validated on load.
