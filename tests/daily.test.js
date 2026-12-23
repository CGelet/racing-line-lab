// Daily tracks: generated from the day number alone, so they must be deterministic and always valid,
// and the precomputed pro lines in src/daily-pro.js must match the tracks the generator makes.
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core.js');
const D = require('../src/daily-pro.js');

test('a day always gives the same track, with or without the stored hint', () => {
  for (const n of [1, 2, 37, 365, 1000]) {
    const a = C.dailyTrack(n), b = C.dailyTrack(n), c = C.dailyTrack(n, a.try);
    assert.deepStrictEqual(a.pts, b.pts); assert.deepStrictEqual(a.pts, c.pts);
    assert.notDeepStrictEqual(a.pts, C.dailyTrack(n + 1).pts);
  }
});

test('generated tracks are drivable circuits with a start straight', () => {
  for (let n = 1; n <= 60; n++) {
    const t = C.dailyTrack(n);
    assert.ok(t, `day ${n} found no valid track`);
    assert.ok(t.pts.every(p => p.every(Number.isInteger)), 'handles are whole metres');
    t.pts.forEach((p, i) => { const q = t.pts[(i + 1) % t.pts.length]; assert.ok(Math.hypot(q[0] - p[0], q[1] - p[1]) >= 15, `day ${n}: handles ${i} and ${i + 1} bunched`); });
    C.setTrack(t);
    const c = C.center;
    assert.ok(c.L > 1250 && c.L < 2150, `day ${n} length ${c.L}`);
    assert.ok(C.turns.length >= 6 && C.turns.length <= 12, `day ${n} turns ${C.turns.length}`);
    for (let i = 0; i < 70; i++) assert.ok(Math.abs(c.k[i]) < 1 / 300, `day ${n}: start straight bends`);
    let kmax = 0; for (let i = 0; i < c.n; i++) kmax = Math.max(kmax, Math.abs(c.k[i]));
    assert.ok(kmax <= 1 / 14 + 1e-9, `day ${n} has a corner tighter than 14 m`);
  }
});

test('stored pro lines match their tracks and stay on the track', () => {
  C.setCar('gt'); C.setAero('medium');
  for (let i = 0; i < D.days.length; i += 9) {
    const n = D.first + i, s = D.days[i]; if (!s) continue;
    const t = C.dailyTrack(n, C.dailyHint(s)), line = C.dailyDecode(t, s);
    assert.ok(line, `day ${n}: stored line was made for a different track or format (rerun tools/daily-lines.js)`);
    t.line = line; C.setTrack(t);
    assert.ok(C.pro.some(q => q[1]), `day ${n}: stored line was made for different handles (rerun tools/daily-lines.js)`);
    const ln = C.planLine(C.pro);
    assert.ok(ln.offCount <= 3, `day ${n}: pro line leaves the track for ${ln.offCount} m`);
    assert.ok(C.ideal(ln).time < C.ideal(C.planLine(C.defaultPlan())).time, `day ${n}: pro line is no faster than the centre line`);
  }
});

test('pro-line encoding round-trips exactly on its grid, and rejects other tracks and the old format', () => {
  const t = C.dailyTrack(9); C.setTrack(t);
  const plan = C.clampPlan(C.defaultPlan().map((q, j) => [j ? q[0] + ((j % 5) - 2) * 1.5 : 0, ((j % 7) - 3) * 1.25]));
  const back = C.dailyDecode(t, C.dailyEncode(t, plan));
  assert.deepStrictEqual(C.linePlan(back), plan);
  assert.strictEqual(C.dailyDecode(C.dailyTrack(10), C.dailyEncode(t, plan)), null, 'data for another track is rejected');
  assert.strictEqual(C.dailyDecode(t, 'BBQAFzYIPvTaCyTZBSXm_OnrAeX9GQ8C8wb45BoKFQsW9v_36QzgDSvOFSfpCdnMZw8'), null, 'old-format data is rejected');
});

test('precomputed pro lines cover the next 30 days (extend with tools/daily-lines.js)', () => {
  const d = new Date(), today = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(2026, 11, 23)) / 864e5) + 1;
  for (let n = Math.max(today, D.first); n <= today + 30; n++)
    assert.ok(D.days[n - D.first], `no stored pro line for Daily #${n} (today is #${today}). Run tools/daily-lines.js for the next days and merge.`);
});
