// Line geometry audit: the curve the player draws, the curvature the physics sees, and the artifacts
// (kinks, curvature spikes, fold-backs, jumps) that must never reach the simulation.
const test = require('node:test');
const assert = require('node:assert/strict');
const { C, autoPlan, circle, reset } = require('./helpers');

test.beforeEach(reset);

const withOff = ln => { ln.off = new Uint8Array(ln.n); return ln; };
// curvature measured from the samples' own positions (turning angle per metre), independent of the analytic value
function measuredK(ln, i, w) {
  const n = ln.n, a = (i - w + n) % n, c = (i + w) % n;
  let d = Math.atan2(ln.y[c] - ln.y[i], ln.x[c] - ln.x[i]) - Math.atan2(ln.y[i] - ln.y[a], ln.x[i] - ln.x[a]);
  while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
  return d / (w * ln.ds);
}
let seed = 99; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function edited(amp) {
  const p = C.defaultCtrl().map(q => [q[0] + (rnd() - 0.5) * 2 * amp, q[1] + (rnd() - 0.5) * 2 * amp]);
  p[0] = C.snapStart(p[0]); return p;
}

test('handles on a circle give that circle: radius within 3%, even with few handles', () => {
  for (const [R, n] of [[10, 12], [25, 16], [40, 24], [150, 40]]) {
    const ln = C.sampleClosed(circle(R, n), 0.25);
    for (let i = 0; i < ln.n; i++) assert.ok(Math.abs(1 / Math.abs(ln.k[i]) - R) / R < 0.03, `R${R} n${n}: radius ${(1 / Math.abs(ln.k[i])).toFixed(2)} at ${i}`);
  }
});

test('the curvature the physics uses is the real curvature of the drawn line', () => {
  for (const t of Object.keys(C.TRACKS)) {
    C.setTrack(t);
    for (const ctrl of [C.defaultCtrl(), C.pro, edited(6)]) {
      const ln = C.sampleClosed(ctrl, 0.05);
      for (let i = 0; i < ln.n; i++) {
        const e = Math.abs(measuredK(ln, i, 5) - ln.k[i]);
        assert.ok(e < 1.5e-3, `${t}: |k error| ${e.toExponential(1)} at ${(i * ln.ds).toFixed(1)} m`);
      }
    }
  }
});

test('curvature is continuous along the line: no spikes or jumps at handles', () => {
  for (const t of Object.keys(C.TRACKS)) {
    C.setTrack(t);
    for (const ctrl of [C.defaultCtrl(), C.pro, edited(4)]) {
      const ln = C.sampleClosed(ctrl, 0.1);
      for (let i = 0; i < ln.n; i++) {
        const j = (i + 1) % ln.n, dk = Math.abs(ln.k[j] - ln.k[i]);
        assert.ok(dk < 0.004, `${t}: curvature jumps by ${dk.toFixed(4)} 1/m in 10 cm at ${(i * ln.ds).toFixed(1)} m`);
      }
    }
  }
});

test('the lap time does not depend on the sample spacing', () => {
  for (const t of Object.keys(C.TRACKS)) {
    C.setTrack(t);
    const a = C.ideal(withOff(C.sampleClosed(C.pro, 1))).time, b = C.ideal(withOff(C.sampleClosed(C.pro, 0.25))).time;
    assert.ok(Math.abs(a - b) < 0.15, `${t}: ${a.toFixed(3)} s at 1 m vs ${b.toFixed(3)} s at 0.25 m`);
  }
});

test('stacked or near-stacked handles do not put a kink in the line', () => {
  for (const t of Object.keys(C.TRACKS)) {
    C.setTrack(t);
    const base = C.defaultCtrl(), m = base.length;
    const cases = [
      p => { p[5] = p[4].slice(); },
      p => { p[6] = p[4].slice(); p[5] = p[4].slice(); },
      p => { p[5] = [p[4][0] + 0.01, p[4][1]]; },
      p => { p[1] = p[0].slice(); },
      p => { p[m - 1] = p[0].slice(); }
    ];
    for (const f of cases) {
      const p = base.map(q => q.slice()); f(p);
      const ln = C.buildLine(p);
      for (let i = 0; i < ln.n; i++) {
        const j = (i + 1) % ln.n, turn = Math.acos(Math.max(-1, Math.min(1, ln.tx[i] * ln.tx[j] + ln.ty[i] * ln.ty[j])));
        assert.ok(turn < 0.26, `${t}: heading turns ${(turn * 57.3).toFixed(0)}° in one metre`);
      }
    }
  }
});

test('a line that folds back on itself is seen as a near-zero radius, not a gentle bend', () => {
  // the handle after T1's entry dragged back past the one before it: the curve reverses there
  const p = C.defaultCtrl(); p[5] = [p[3][0] * 1.2 - p[4][0] * 0.2, p[3][1] * 1.2 - p[4][1] * 0.2];
  const ln = C.buildLine(p), id = C.ideal(ln);
  let worst = 0, at = 0;
  for (let i = 0; i < ln.n; i++) { const j = (i + 1) % ln.n, turn = Math.acos(Math.max(-1, Math.min(1, ln.tx[i] * ln.tx[j] + ln.ty[i] * ln.ty[j]))); if (turn > worst) { worst = turn; at = i; } }
  let kmax = 0; for (let o = -2; o <= 2; o++) kmax = Math.max(kmax, Math.abs(ln.k[(at + o + ln.n) % ln.n]));
  if (worst > 0.5) {   // the curve really turns sharply here, so the physics must too
    assert.ok(kmax > 0.2, `sharp turn of ${(worst * 57.3).toFixed(0)}° but radius ${(1 / kmax).toFixed(1)} m`);
    assert.ok(id.v[at] < 12, `driven at ${(id.v[at] * 3.6).toFixed(0)} km/h through a ${(1 / kmax).toFixed(1)} m radius`);
  }
});

test('random edits: everything stays finite and the car never jumps', () => {
  for (const t of Object.keys(C.TRACKS)) {
    C.setTrack(t);
    for (let k = 0; k < 40; k++) {
      const p = edited([2, 6, 12][k % 3]);
      if (k % 5 === 0) { const i = 1 + Math.floor(rnd() * (p.length - 2)); p[i] = p[i + 1].slice(); }
      const ln = C.buildLine(p);
      for (const f of ['x', 'y', 'k', 'tx', 'ty']) assert.ok(ln[f].every(Number.isFinite), `${t} #${k}: ${f} not finite`);
      const r = C.simulate(ln, autoPlan(ln), true, { maxT: 300 }), F = r.frames;
      assert.ok(Number.isFinite(r.time) && F.every(Number.isFinite), `${t} #${k}: run not finite`);
      for (let i = 6; i < F.length; i += 6) {
        const d = Math.hypot(F[i] - F[i - 6], F[i + 1] - F[i - 5]), expect = (F[i + 3] + F[i - 3]) / 2 / 60;
        assert.ok(d < expect * 1.4 + 0.15, `${t} #${k}: car moves ${d.toFixed(2)} m in a frame at ${(expect * 216).toFixed(0)} km/h`);
      }
    }
  }
});

test('a car pushed wide never drifts sideways faster than a ~20° slip angle allows', () => {
  C.setTrack({ pts: circle(30), width: 14 });
  const ln = C.buildLine(circle(30)), vl = C.cornerLimit(1 / 30, 0) * 3.6;
  const r = C.simulate(ln, [{ s: 0, type: 'brake', val: vl * 1.5 }], true, { startV: vl * 1.5 / 3.6 }), F = r.frames;
  assert.ok(r.slides > 0);
  for (let i = 6; i < F.length; i += 6) {
    const d = Math.hypot(F[i] - F[i - 6], F[i + 1] - F[i - 5]), v = (F[i + 3] + F[i - 3]) / 2 / 60;
    assert.ok(d < v * 1.07 + 0.05, `moved ${d.toFixed(3)} m in a frame at ${(v * 216).toFixed(0)} km/h`);
  }
});
