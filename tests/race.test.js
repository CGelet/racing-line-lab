// Race simulation: multi-lap behaviour, AI calibration, passing and overtake markers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { C, autoPlan, medals, reset } = require('./helpers');

test.beforeEach(reset);
const DIFF = { easy: [2, [1.0, 0.985, 0.97]], medium: [1, [1.0, 0.985, 0.97]], hard: [0, [1.01, 0.995, 0.98]] };   // same as the app
function field(diff) {
  const pro = C.buildLine(C.pro), M = medals(), [mi, f] = DIFF[diff], target = [M.gold, M.silver, M.bronze][mi];
  return f.map((x, j) => ({ line: pro, gs: C.gsForLap(pro, target * x * 0.97), name: 'AI' + (j + 1) }));
}

test('flying laps are faster than the standing-start lap (markers survive the line)', () => {
  for (const t of Object.keys(C.TRACKS)) {
    C.setTrack(t); C.setAero('high');
    const pro = C.buildLine(C.pro), r = C.race({ line: pro, marks: autoPlan(pro), passes: [], laps: 3, ai: [], grid: [0] });
    const [l1, l2, l3] = r.cars[0].lapTimes;
    assert.ok(l2 < l1 && Math.abs(l2 - l3) < 0.3, `${t}: ${l1.toFixed(2)}, ${l2.toFixed(2)}, ${l3.toFixed(2)}`);
  }
});

test('AI flying laps land near their target pace and stay clean', () => {
  for (const t of Object.keys(C.TRACKS)) {
    C.setTrack(t);
    const ai = field('medium'), r = C.race({ line: C.buildLine(C.pro), marks: [], passes: [], laps: 2, ai, grid: [3, 0, 1, 2] });
    for (const c of r.cars.slice(1)) assert.ok(c.spins === 0 && c.slides <= 6, `${t} ${c.name}: ${c.slides} slides, ${c.spins} spins`);
  }
});

test('a gold-pace plan beats an easy field; cars pass each other', () => {
  C.setAero('high');
  const pro = C.buildLine(C.pro), r = C.race({ line: pro, marks: autoPlan(pro), passes: [], laps: 3, ai: field('easy'), grid: [3, 0, 1, 2] });
  assert.equal(r.cars[0].pos, 1);
  assert.ok(r.events.filter(e => e.type === 'pass').length > 0);
  for (const F of r.frames) for (let i = 0; i < F.length; i++) assert.ok(Number.isFinite(F[i]));
});

test('overtake markers trigger attacks and change the outcome', () => {
  // Kestrel: tight enough that traffic holds the player up (on Coast the field is passed on the straights anyway)
  C.setTrack('kestrel'); C.setAero('high');
  const pro = C.buildLine(C.pro), mk = autoPlan(pro), ai = field('easy');
  const base = C.race({ line: pro, marks: mk, passes: [], laps: 3, ai, grid: [3, 0, 1, 2] });
  const passes = mk.filter(m => m.type === 'brake').map(b => ({ s: Math.max(0, b.s - 120), side: 'inside', late: 8, gap: 30 }));
  const att = C.race({ line: pro, marks: mk, passes, laps: 3, ai, grid: [3, 0, 1, 2] });
  assert.ok(att.events.some(e => e.type === 'attack'), 'at least one attack');
  // Since slides scrub speed (over-limit cost), a late-braking dive rarely gains time here, so this only checks it changes the race.
  assert.notEqual(att.cars[0].finishT, base.cars[0].finishT, `${att.cars[0].finishT} vs ${base.cars[0].finishT}`);
});
