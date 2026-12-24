// Shared plan helpers (CORE.encodePlan / decodePlan / canonPlan / scorePlan): the game and the leaderboard server
// must decode and score a plan identically, and existing RLL1 challenge codes must keep giving the same plan.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core.js');
const D = require('../src/daily-pro.js');

// a deterministic messy plan: handles moved off the pro line by odd amounts, markers with fractional values
function messyPlan(t, seed = 7) {
  let a = seed; const r = () => (a = (a * 16807) % 2147483647) / 2147483647;
  C.setTrack(t);
  const ctrl = C.pro.map(p => [p[0] + (r() - 0.5) * 3.3, p[1] + (r() - 0.5) * 3.3]);
  ctrl[0] = C.snapStart(ctrl[0]);
  const marks = [];
  for (let i = 0; i < 6; i++) marks.push({ id: 'm' + i, type: 'corner', u: (i + r() * 0.5) / 6, v: 60 + r() * 90, len: 20 + r() * 60 });
  marks.push({ id: 't', type: 'thr', u: 0.93 + r() * 0.01, val: 55.4 });
  marks.push({ id: 'p', type: 'pass', u: 0.4, side: 'outside', late: 7.6, gap: 22.2 });
  return { ctrl, marks };
}

// the game's parseCode/makeCode logic before it moved into the core (src/app.html, December 2026)
function oldEncode(base, p) {
  const d = p.ctrl.map((q, i) => [Math.round((q[0] - base[i][0]) * 2) / 2, Math.round((q[1] - base[i][1]) * 2) / 2]);
  const m = p.marks.map(k => k.type === 'corner' ? ['c', +k.u.toFixed(5), Math.round(k.v), Math.round(k.len)] : k.type === 'thr' ? ['t', +k.u.toFixed(5), Math.round(k.val)] : ['p', +k.u.toFixed(5), k.side === 'outside' ? 1 : 0, Math.round(k.late), Math.round(k.gap)]);
  return { d, m };
}

test('codes are byte-identical to the old format', () => {
  for (const t of ['ardena', 'coast', 'kestrel']) {
    const p = messyPlan(t);
    assert.deepStrictEqual(C.encodePlan(t, p), oldEncode(C.TRACKS[t].pts, p), t);
  }
});

test('canonPlan is what a code gives back, and is stable', () => {
  for (const t of ['ardena', 'coast', 'kestrel']) {
    const p = messyPlan(t, 99), c1 = C.canonPlan(t, p), c2 = C.canonPlan(t, c1);
    const strip = q => ({ ctrl: q.ctrl, marks: q.marks.map(({ id, ...m }) => m) });
    assert.deepStrictEqual(strip(c2), strip(c1), t);
    const { d, m } = C.encodePlan(t, p);
    assert.deepStrictEqual(strip(C.decodePlan(t, JSON.parse(JSON.stringify(d)), JSON.parse(JSON.stringify(m)))), strip(c1));
    assert.ok(c1.marks.every(k => Number.isInteger(k.v) && Number.isInteger(k.len)));
  }
});

test('decodePlan clamps like the game always has', () => {
  const t = 'ardena', n = C.TRACKS[t].pts.length;
  assert.strictEqual(C.decodePlan(t, [[0, 0]], []), null, 'wrong handle count');
  assert.strictEqual(C.decodePlan(t, Array(n).fill([0, NaN]), []), null, 'not numbers');
  const far = C.decodePlan(t, Array(n).fill([999, -999]), []);
  assert.deepStrictEqual(far.ctrl[3], [C.TRACKS[t].pts[3][0] + 150, C.TRACKS[t].pts[3][1] - 150]);
  const many = C.decodePlan(t, Array(n).fill([0, 0]), Array(200).fill(['c', 0.5, 999, -5]));
  assert.strictEqual(many.marks.length, 80);
  assert.deepStrictEqual([many.marks[0].v, many.marks[0].len], [300, 0]);
  // out-of-range positions and non-arrays are dropped; an unknown letter has always decoded as a pass marker
  assert.deepStrictEqual(C.decodePlan(t, Array(n).fill([0, 0]), [['c', 1.5, 80, 40], ['x', 0.2], 'junk']).marks.map(k => k.type), ['pass']);
});

test('scorePlan gives the Run lap result and leaves the game state alone', () => {
  C.setTrack('coast'); C.setCar('hatch'); C.setAero('low');
  const p = C.canonPlan('kestrel', messyPlan('kestrel'));
  C.setTrack('coast'); C.setCar('hatch'); C.setAero('low');
  const r = C.scorePlan('kestrel', 'formula', 'high', p);
  assert.deepStrictEqual([C.trackId, C.CAR.id, C.CAR.aero], ['coast', 'hatch', 'low'], 'state restored');
  C.setTrack('kestrel'); C.setCar('formula'); C.setAero('high');
  const ln = C.buildLine(p.ctrl), g = C.simulate(ln, C.expand(p.marks, ln.L), true, { splits: C.sectorS(ln) });
  assert.deepStrictEqual(r, { time: g.time, splits: g.splits, spins: g.spins, dnf: g.dnf, limits: g.limits });
  assert.strictEqual(r.splits.length, 2);
});

test('a daily scores the same from its stored object as from the game track', () => {
  const n = D.first, code = D.days[0], t = C.dailyTrack(n, C.dailyHint(code));
  t.pro = C.dailyDecode(t, code);
  // the server rebuilds the track from JSON (the days table); the game keeps the generated object
  const fromJson = JSON.parse(JSON.stringify(t));
  C.TRACKS.daily = t;
  try {
    C.setTrack('daily');
    const p = C.canonPlan('daily', { ctrl: t.pro.map(q => q.slice()), marks: [{ type: 'corner', u: 0.3, v: 90, len: 40 }] });
    const a = C.scorePlan('daily', 'gt', 'medium', p), b = C.scorePlan(fromJson, 'gt', 'medium', C.canonPlan(fromJson, p));
    assert.deepStrictEqual(b, a);
  } finally { delete C.TRACKS.daily; C.setTrack('ardena'); }
});

test('track limits: a line that leaves the track is flagged, the pro line is not', () => {
  const ok = C.scorePlan('ardena', 'gt', 'medium', { ctrl: C.TRACKS.ardena.pro.map(q => q.slice()), marks: [] });
  assert.strictEqual(ok.limits, false);
  const cut = C.TRACKS.ardena.pro.map(q => q.slice()); cut[12][0] += 40; cut[12][1] += 40;   // drag one handle far off
  const r = C.scorePlan('ardena', 'gt', 'medium', C.canonPlan('ardena', { ctrl: cut, marks: [] }));
  assert.strictEqual(r.limits, true);
});
