// Sectors: boundaries sit on straight-ish ground near a third and two thirds of the lap,
// and the simulation reports exact (interpolated) crossing times.
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core.js');

const tracks = () => [...Object.keys(C.TRACKS).map(id => [id, id]), ...[1, 2, 3].map(n => ['daily ' + n, C.dailyTrack(n)])];

test('every track has two sector boundaries in order, near the thirds of the lap', () => {
  for (const [name, t] of tracks()) {
    C.setTrack(t); const n = C.center.n, [a, b] = C.sectors;
    assert.ok(a > n * 0.24 && a < n * 0.42 && b > n * 0.58 && b < n * 0.76, `${name}: boundaries ${a}, ${b} of ${n}`);
  }
});

test('lines cross the boundaries in order, wherever they sit across the track', () => {
  for (const [name, t] of tracks()) {
    C.setTrack(t);
    for (const ctrl of [C.defaultCtrl(), C.pro]) {
      const ln = C.buildLine(ctrl), [s1, s2] = C.sectorS(ln);
      assert.ok(s1 > 0 && s1 < s2 && s2 < ln.L, `${name}: ${s1}, ${s2} of ${ln.L}`);
    }
  }
});

test('split times are ordered, inside the lap and deterministic', () => {
  C.setCar('gt'); C.setAero('medium');
  for (const id of Object.keys(C.TRACKS)) {
    C.setTrack(id); const ln = C.buildLine(C.pro), ss = C.sectorS(ln);
    const r = C.simulate(ln, [], false, { splits: ss }), r2 = C.simulate(ln, [], false, { splits: ss });
    assert.strictEqual(r.splits.length, 2);
    assert.ok(r.splits[0] > 0 && r.splits[0] < r.splits[1] && r.splits[1] < r.time, `${id}: ${r.splits} / ${r.time}`);
    assert.deepStrictEqual(r.splits, r2.splits);
    // coasting flat out is slower than ideal, but each sector time is still a sensible share of the lap
    const sd = [r.splits[0], r.splits[1] - r.splits[0], r.time - r.splits[1]];
    for (const d of sd) assert.ok(d > r.time * 0.12 && d < r.time * 0.6, `${id}: sector ${d} of ${r.time}`);
  }
});

test('a split is interpolated inside the step, not rounded to it', () => {
  C.setTrack('coast'); C.setCar('gt'); C.setAero('medium');
  const ln = C.buildLine(C.pro), a = C.simulate(ln, [], false, { splits: [400] }).splits[0], b = C.simulate(ln, [], false, { splits: [400.1] }).splits[0];
  assert.ok(b > a && b - a < 1 / 120, `0.1 m further on should be a fraction of a step later (${a} -> ${b})`);
});

test('no splits are reported unless asked for', () => {
  C.setTrack('ardena'); const ln = C.buildLine(C.pro);
  assert.deepStrictEqual(C.simulate(ln, [], false).splits, []);
});
