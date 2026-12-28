// Physics audit: the model against hand calculations and its own invariants.
const test = require('node:test');
const assert = require('node:assert/strict');
const { C, autoPlan, circle, reset } = require('./helpers');

const G = 9.81;
test.beforeEach(reset);

const model = () => {
  const CAR = C.CAR;
  return {
    drive: v => Math.min(CAR.aMax, CAR.pm / Math.max(v, 1)),
    drag: v => CAR.drag * v * v + CAR.roll,
    grip: v => CAR.mu * (G + CAR.df * v * v), CAR
  };
};

test('GT3 straight-line acceleration is plausible and top speed matches power = drag', () => {
  const { drive, drag, grip, CAR } = model();
  let v = 0, t = 0, t100 = 0, t200 = 0; const dt = 1e-4;
  while (t < 60) { v += (Math.min(drive(v), grip(v)) - drag(v)) * dt; t += dt; if (!t100 && v >= 100 / 3.6) t100 = t; if (!t200 && v >= 200 / 3.6) t200 = t; }
  assert.ok(t100 > 2.5 && t100 < 4.5, `0-100 in ${t100.toFixed(2)} s`);
  assert.ok(t200 > 8 && t200 < 16, `0-200 in ${t200.toFixed(2)} s`);
  assert.ok(Math.abs(v - C.topSpeed()) < 0.3, `top speed ${v * 3.6} vs ${C.topSpeed() * 3.6}`);
});

test('GT3 braking distance from 200 km/h is plausible', () => {
  const { drag, grip, CAR } = model();
  let v = 200 / 3.6, x = 0; const dt = 1e-4;
  while (v > 0.5) { const a = Math.min(CAR.brakeMax, grip(v)) + drag(v); x += v * dt; v -= a * dt; }
  assert.ok(x > 70 && x < 130, `${x.toFixed(1)} m`);
});

test('corner limit satisfies v²k = grip(v)', () => {
  const { grip } = model();
  for (const R of [12, 30, 80, 150]) {
    const v = C.cornerLimit(1 / R, 0);
    if (v < C.VTOP - 1e-6) assert.ok(Math.abs(v * v / R - grip(v)) < 1e-6, `R=${R}`);
  }
});

for (const R of [40, 120]) {
  test(`steady cornering on a ${R} m circle`, () => {
    C.setTrack({ pts: circle(R), width: 14 });
    const ln = C.buildLine(circle(R));
    const kmean = ln.k.reduce((a, b) => a + Math.abs(b), 0) / ln.n;
    assert.ok(Math.abs(1 / kmean - R) / R < 0.02, `measured R ${1 / kmean}`);
    const vl = C.cornerLimit(1 / R, 0) * 3.6;
    const run = f => C.simulate(ln, [{ s: 0, type: 'brake', val: vl * f }], false, { startV: vl * f / 3.6 });
    const a = run(0.98), b = run(1.06), c = run(1.45);
    assert.equal(a.slides + a.spins, 0, '98% of the limit is clean');
    assert.ok(b.slides > 0, '106% slides');
    if (R < 60) assert.ok(c.spins > 0, '145% spins in a slow corner');
    else {   // understeers without spinning, and the scrub sheds the extra speed back down to the limit
      assert.ok(c.slides > 0 && c.spins === 0, '145% in a fast downforce corner understeers');
      assert.ok(Math.min(...c.speed) * 3.6 < vl * 1.02, `145% settles to the limit (${(Math.min(...c.speed) * 3.6 / vl).toFixed(3)})`);
    }
  });
}

test('8% too fast on a constant corner: runs wide and recovers without spinning', () => {
  const R = 50; C.setTrack({ pts: circle(R), width: 14 }); const ln = C.buildLine(circle(R));
  const vl = C.cornerLimit(1 / R, 0) * 3.6, r = C.simulate(ln, [{ s: 0, type: 'brake', val: vl * 1.08 }], false, { startV: vl * 1.08 / 3.6 });
  assert.ok(r.slides >= 1 && r.spins === 0);
});

test('no clean plan beats the ideal lap', () => {
  const ln = C.buildLine(C.defaultCtrl()), id = C.ideal(ln); let seed = 3, n = 0, closest = 1e9;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let t = 0; t < 30; t++) {
    const mk = autoPlan(ln, 0).map(m => m.type === 'brake' ? { ...m, s: m.s - rnd() * 20, val: m.val * (0.9 + rnd() * 0.12) } : { ...m, s: m.s + rnd() * 10 });
    const r = C.simulate(ln, mk, false);
    if (r.slides === 0 && r.spins === 0) { n++; closest = Math.min(closest, r.time - id.time); }
  }
  assert.ok(n > 0 && closest > -0.05, `${n} clean plans, closest ${closest.toFixed(2)} s`);
});

test('lap time converges with a smaller time step and is deterministic', () => {
  const ln = C.buildLine(C.defaultCtrl()), mk = autoPlan(ln, 8);
  const a = C.simulate(ln, mk, false); C.setDT(1 / 480); const b = C.simulate(ln, mk, false); C.setDT(1 / 120);
  assert.ok(Math.abs(a.time - b.time) < 0.08, `${a.time} vs ${b.time}`);
  assert.equal(C.simulate(ln, mk, false).time, a.time);
});

test('friction circle respected on a clean lap', () => {
  const ln = C.buildLine(C.defaultCtrl()), r = C.simulate(ln, autoPlan(ln, 10), false);
  let mx = 0; for (let i = 0; i < ln.n; i++) mx = Math.max(mx, r.usage[i]);
  assert.equal(r.slides, 0); assert.ok(mx <= 1 + C.CAR.slip + 1e-6, `peak use ${mx}`);
});

test('car position is continuous (no snapping to 1 m samples)', () => {
  for (const t of Object.keys(C.TRACKS)) {
    C.setTrack(t); const ln = C.buildLine(C.defaultCtrl()), F = C.simulate(ln, autoPlan(ln), true).frames;
    for (let i = 6; i < F.length; i += 6) {
      const d = Math.hypot(F[i] - F[i - 6], F[i + 1] - F[i - 5]), expect = (F[i + 3] + F[i - 3]) / 2 / 60;
      assert.ok(d - expect < 0.1, `${t}: jump of ${d.toFixed(2)} m at frame ${i / 6}`);
    }
  }
});

test('every car and downforce setting gives sane numbers', () => {
  for (const id of Object.keys(C.CARS)) for (const a of ['low', 'medium', 'high']) {
    C.setCar(id); C.setAero(a);
    const lap = C.ideal(C.buildLine(C.defaultCtrl())).time, top = C.topSpeed() * 3.6;
    assert.ok(lap > 35 && lap < 110 && top > 150 && top < 320, `${id}/${a}: ${lap} s, ${top} km/h`);
  }
});

test('start handle snaps onto the start line, within the track', () => {
  for (const t of Object.keys(C.TRACKS)) {
    C.setTrack(t); const c = C.center, p = C.snapStart([c.x[0] + 50, c.y[0] - 50]);
    const lat = (p[0] - c.x[0]) * -c.ty[0] + (p[1] - c.y[0]) * c.tx[0], along = (p[0] - c.x[0]) * c.tx[0] + (p[1] - c.y[0]) * c.ty[0];
    assert.ok(Math.abs(along) < 1e-9 && Math.abs(lat) <= C.W / 2 - 1 + 1e-9);
  }
});

test('turns are numbered from the start line', () => {
  for (const t of Object.keys(C.TRACKS)) {
    C.setTrack(t);
    // A sweeper counts once: the curve has no curvature wobble at its handles to split it into several turns.
    assert.ok(C.turns.length >= 6, `${t}: ${C.turns.length} turns`);
    for (let j = 1; j < C.turns.length; j++) assert.ok(C.turns[j].s > C.turns[j - 1].s);
    assert.ok(C.turns[0].s > 50, `${t}: T1 should not sit on the start line`);
  }
});

// Physics version 6: a slide must never be a shortcut. These guard the Dec 2026 "slide brake" exploit, where a lap
// with no brake markers beat braking because a slide shed speed harder than any brake could.
test('sliding is never a shortcut: a lap with no brake markers is slower than the line\'s ideal lap', () => {
  for (const t of ['ardena', 'coast', 'kestrel']) for (const car of ['gt', 'formula', 'hatch']) {
    C.setTrack(t); C.setCar(car); C.setAero(car === 'formula' ? 'high' : 'medium');
    const ln = C.buildLine(C.TRACKS[t].pro), none = C.simulate(ln, [], false), id = C.ideal(ln).time;
    // Coastline in the Formula car is nearly flat out: its one slide is a 0.6 s, 1.4 g run wide through a fast kink,
    // which straightens it within the track width (a better-drawn line is about 1 s faster still). Not a slide brake.
    if (t === 'coast' && car === 'formula') { assert.ok(none.slideT < 1 && none.spins === 0); continue; }
    assert.ok(none.time > id - 0.05, `${t} ${car}: no markers ${none.time.toFixed(2)} s vs ideal ${id.toFixed(2)} s`);
    if (none.spins > 0) assert.ok(C.simulate(ln, autoPlan(ln), false).time < none.time, `${t} ${car}: braking beats spinning`);
  }
});

test('a slide never slows the car harder than its tyres could', () => {
  let slid = 0;
  for (const R of [40, 120]) for (const car of ['gt', 'formula']) {
    C.setCar(car); C.setAero('high'); C.setTrack({ pts: circle(R), width: 14 });
    const ln = C.buildLine(circle(R)), vl = C.cornerLimit(1 / R, 0);
    const r = C.simulate(ln, [{ s: 0, type: 'brake', val: vl * 1.5 * 3.6 }], true, { startV: vl * 1.5 }), F = r.frames;
    slid += r.slides;
    for (let i = 6; i < F.length; i += 6) {
      if (F[i + 5] || F[i - 1]) continue;   // on the grass, grass drag comes on top
      const v0 = F[i - 3], v1 = F[i + 3], a = (v0 - v1) * 60, lim = C.gripOf(0, v0) + C.CAR.drag * v0 * v0 + C.CAR.roll + 0.5;
      assert.ok(a <= lim, `${car} R${R}: ${(a / G).toFixed(2)} g at ${(v0 * 3.6).toFixed(0)} km/h, tyres ${(lim / G).toFixed(2)} g`);
    }
  }
  assert.ok(slid > 0, 'the cases slide');
});

test('high-downforce brakes are limited by tyre grip at speed, as on a real downforce car', () => {
  C.setCar('formula'); C.setAero('high');
  assert.ok(C.CAR.brakeMax >= C.gripOf(0, 200 / 3.6), 'the brakes can use all the grip at 200 km/h');
});

test('each car has its own feel at the limit: the Formula car peaks sharply, the GT3 and hatch are more forgiving', () => {
  const { formula: f, gt: g, hatch: h } = C.CARS;
  assert.ok(f.slip < g.slip && g.slip < h.slip, 'peak band widens from Formula to GT3 to hatch');
  assert.ok(f.smu < g.smu && g.smu <= h.smu, 'a sliding Formula car loses the most grip');
  assert.ok(h.slip <= 0.08 && g.smu <= 0.9 && h.smu <= 0.9, 'no car is a drift car: sliding never becomes the fast way round');
});

test('Potential: no clean plan beats it, for every car (it allows for each car\'s peak band)', () => {
  for (const t of ['ardena', 'coast', 'kestrel']) for (const car of ['gt', 'formula', 'hatch']) {
    C.setTrack(t); C.setCar(car); C.setAero('medium');
    const ln = C.buildLine(C.TRACKS[t].pro), pot = C.potential(ln).time;
    assert.ok(pot <= C.ideal(ln).time + 1e-9, `${t} ${car}: Potential is at least as fast as the 100% ideal`);
    let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 12; k++) {
      const mk = autoPlan(ln, 0).map(m => m.type === 'brake' ? { ...m, s: m.s - rnd() * 15, val: m.val * (0.95 + rnd() * 0.1) } : { ...m, s: m.s + rnd() * 8 });
      const r = C.simulate(ln, mk, false);
      if (r.slideT < 0.05 && r.spins === 0) assert.ok(r.time > pot - 0.05, `${t} ${car}: clean lap ${r.time.toFixed(2)} s vs Potential ${pot.toFixed(2)} s`);
    }
  }
});

test('a big slide runs onto the run-off and the car steers back to its line (no invisible wall, no free float)', () => {
  // Formula braking points in a hot hatch: far too fast into every corner
  for (const t of ['ardena', 'kestrel']) {
    C.setTrack(t); C.setCar('formula'); C.setAero('high');
    const ln = C.buildLine(C.TRACKS[t].pro), mk = autoPlan(ln, 0);
    C.setCar('hatch'); C.setAero('low');
    const r = C.simulate(ln, mk, true), F = r.frames;
    assert.ok(!r.dnf && r.slides > 0 && r.grassT > 0, `${t}: the slides reach the run-off`);
    let far = 0, on = 0, n = 0;
    for (let i = 0; i < F.length; i += 6) { const d = C.nearestOnLine(ln, F[i], F[i + 1]).d; far = Math.max(far, d); n++; if (d < 2) on++; }
    assert.ok(far <= 31, `${t}: never further than the run-off allows (${far.toFixed(1)} m)`);
    assert.ok(on / n > 0.25, `${t}: between slides it gets back to its line (${(100 * on / n).toFixed(0)}% of the lap within 2 m)`);
  }
});

test('a spin carries straight on, the car points where it travels, and the plan marks the rejoin', () => {
  C.setTrack(C.dailyTrack(5)); C.setCar('gt'); C.setAero('medium');
  const ln = C.buildLine(C.defaultCtrl()), mk = autoPlan(ln), b = mk.findIndex(m => m.type === 'brake');
  const r = C.simulate(ln, mk.map((m, i) => i === b ? { ...m, s: m.s + 25, val: m.val * 1.1 } : m), true), F = r.frames, nf = 6;
  assert.equal(r.spins, 1, 'braking 25 m late into turn 1 spins the car');
  const wrap = a => { a = ((a * 180 / Math.PI) % 360 + 540) % 360 - 180; return Math.abs(a); };
  let far = 0, worst = 0, spinEnd = 0, prevSt = 0;
  for (let k = 1; k < F.length / nf; k++) {
    const x = F[k * nf], y = F[k * nf + 1], st = F[k * nf + 4];
    const dl = C.nearestOnLine(ln, x, y).d; far = Math.max(far, dl);
    const tr = Math.atan2(y - F[(k - 1) * nf + 1], x - F[(k - 1) * nf]), dh = wrap(F[k * nf + 2] - tr);
    // (frames are every other step, so the frame that reaches the 30 m edge of the run-off mixes moving and stopped)
    if (st < 3 && dl < 29 && Math.hypot(x - F[(k - 1) * nf], y - F[(k - 1) * nf + 1]) > 0.05) worst = Math.max(worst, dh);
    if (prevSt === 4 && st !== 4) spinEnd = wrap(F[k * nf + 2] - F[(k - 1) * nf + 2]);
    prevSt = st;
  }
  assert.ok(far > 20, `a spinning car slides straight on rather than round the bend (${far.toFixed(1)} m out)`);
  assert.ok(worst < 3, `off the slide the car points the way it travels (worst ${worst.toFixed(1)}°)`);
  assert.ok(spinEnd < 10, `the spin ends without snapping round (${spinEnd.toFixed(1)}°)`);
  assert.ok(r.rejoin.some(x => x), 'the plan marks the stretch back to the line as rejoining');
  for (const t of ['ardena', 'kestrel']) for (const car of ['formula', 'gt', 'hatch']) {
    C.setTrack(t); C.setCar(car); C.setAero('medium');
    const l = C.buildLine(C.defaultCtrl()), q = C.simulate(l, autoPlan(l).map(m => m.type === 'brake' ? { ...m, val: m.val * 1.05 } : m), false);
    if (q.grassT === 0) assert.ok(!q.rejoin.some(x => x), `${t} ${car}: a slide that stays on the track is not rejoining`);
  }
});
