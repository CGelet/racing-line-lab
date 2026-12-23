// Corner handles: every corner has a turn-in, apex and exit handle, and a plan ([s, lat] per handle) builds a
// line that follows the track: the default plan is the centreline itself, curvature is real and continuous,
// and the offset curve doesn't swing past its handles.
const test = require('node:test');
const assert = require('node:assert');
const { C, reset } = require('./helpers');

const tracks = () => [...Object.keys(C.TRACKS).map(id => [id, id]), ...[1, 2, 7, 21, 37, 100, 250, 380].map(n => ['daily ' + n, C.dailyTrack(n)])];

test('every corner gets a turn-in, apex and exit handle, in order around the lap', () => {
  for (let n = 1; n <= 200; n++) {
    C.setTrack(C.dailyTrack(n));
    const H = C.handles;
    assert.strictEqual(H[0].kind, 'start'); assert.strictEqual(H[0].s, 0);
    for (let j = 1; j < H.length; j++) assert.ok(H[j].s - H[j - 1].s >= 10 - 1e-9 && H[j].s < C.center.L, `day ${n}: handles ${j - 1}, ${j} too close or out of order`);
    for (const t of C.turns) {
      const k = H.filter(h => h.turn === t.n).map(h => h.kind).join(',');
      assert.ok(['in,apex,out', 'apex,out,in', 'out,in,apex'].includes(k), `day ${n} T${t.n}: handles ${k}`);
    }
  }
  for (const id of Object.keys(C.TRACKS)) { C.setTrack(id); assert.strictEqual(C.handles.filter(h => h.turn).length, 3 * C.turns.length, id); }
});

test('the default plan is exactly the centreline', () => {
  for (const [name, t] of tracks()) {
    C.setTrack(t);
    const a = C.planLine(C.defaultPlan()), b = C.buildLine(C.defaultCtrl());
    assert.ok(Math.abs(a.L - b.L) < 1e-6, name);
    for (let i = 0; i < a.n; i++) assert.ok(Math.abs(a.lat[i]) < 1e-9 && Math.abs(a.k[i] - C.center.k[a.ci[i]]) < 2e-3, `${name} at ${i}`);
    assert.ok(Math.abs(C.ideal(a).time - C.ideal(b).time) < 0.02, `${name}: ${C.ideal(a).time} vs ${C.ideal(b).time}`);
  }
});

// curvature from three neighbouring points
const k3 = (ln, i) => {
  const a = (i - 1 + ln.n) % ln.n, c = (i + 1) % ln.n, ax = ln.x[a], ay = ln.y[a], bx = ln.x[i], by = ln.y[i], cx = ln.x[c], cy = ln.y[c];
  const cr = (bx - ax) * (cy - by) - (by - ay) * (cx - bx), l = Math.sqrt(((bx - ax) ** 2 + (by - ay) ** 2) * ((cx - bx) ** 2 + (cy - by) ** 2) * ((cx - ax) ** 2 + (cy - ay) ** 2));
  return 2 * cr / l;
};
const bumped = () => C.clampPlan(C.defaultPlan().map((q, j) => { const h = C.handles[j], t = h.kind === 'apex' && C.turns.find(t => t.n === h.turn); return [q[0], t ? 3 * t.sign : 0]; }));   // every apex 3 m to the inside

test('plan lines: the curvature the physics uses is the drawn line\'s, and it has no jumps', () => {
  for (const [name, t] of tracks()) {
    C.setTrack(t);
    for (const plan of [C.pro, bumped()]) {
      const ln = C.planLine(plan);
      for (let i = 0; i < ln.n; i++) {
        const k = ln.k[i], e = Math.abs(k3(ln, i) - k), dk = Math.abs(ln.k[(i + 1) % ln.n] - k);
        assert.ok(e < 3e-3 + Math.abs(k) * 0.05, `${name}: |k error| ${e.toExponential(1)} at ${i} m (k ${k.toFixed(4)})`);
        let near = 0; for (let j = -3; j <= 4; j++) near = Math.max(near, Math.abs(ln.k[(i + j + ln.n) % ln.n]));   // a tight wiggle may change fast; a spike at a handle stands out from its neighbours
        assert.ok(dk < 0.025 + 0.3 * near, `${name}: curvature jumps by ${dk.toFixed(4)} 1/m at ${i} m (k ${k.toFixed(4)})`);
      }
    }
  }
});

test('moving one handle bends the line locally and never past the handle', () => {
  C.setTrack('coast');
  for (const j of [3, 8, 14]) for (const v of [5, -5]) {
    const p = C.defaultPlan(); p[j][1] = v;
    const ln = C.planLine(p); let lo = 0, hi = 0;
    for (let i = 0; i < ln.n; i++) { lo = Math.min(lo, ln.lat[i]); hi = Math.max(hi, ln.lat[i]); }
    assert.ok(Math.max(hi, -lo) <= 5.05 && Math.min(hi, -lo) < 0.9, `handle ${j} at ${v}: line spans ${lo.toFixed(2)}..${hi.toFixed(2)}`);
  }
});

test('dragging: handles stay between their neighbours, the start handle only moves across', () => {
  C.setTrack('ardena');
  const p = C.defaultPlan(), P = C.planXY(p);
  const s0 = C.planDrag(p, 0, P[3][0], P[3][1]);
  assert.strictEqual(s0[0], 0); assert.ok(Math.abs(s0[1]) <= C.W / 2 - 1);
  const q = C.planDrag(p, 4, P[9][0], P[9][1]);
  assert.ok(q[0] > p[3][0] && q[0] < p[5][0], 'stays before the next handle');
  const r = C.planDrag(p, 4, P[4][0] + 3 * -C.center.ty[Math.round(p[4][0])], P[4][1] + 3 * C.center.tx[Math.round(p[4][0])]);
  assert.ok(Math.abs(r[0] - p[4][0]) < 1.5 && Math.abs(r[1] - 3) < 0.6, `moved across: ${r}`);
});

test('an old point-based line converts to a plan that follows it', () => {
  for (const id of Object.keys(C.TRACKS)) {
    C.setTrack(id);
    // an old-style line: the track's own handles, each moved up to 4 m across the track
    const c = C.center, pts = C.defaultCtrl().map((p, i) => { if (!i) return C.snapStart(p); const r = C.lateral(p[0], p[1], -1), o = ((i * 37) % 9 - 4);
      return [p[0] - c.ty[r.i] * o, p[1] + c.tx[r.i] * o]; });
    const old = C.buildLine(pts), plan = C.planFromPoints(pts), ln = C.planLine(plan);
    assert.ok(C.okPlan(plan));
    for (let j = 1; j < plan.length; j++) {   // at each handle the plan sits where the old line was
      const i = Math.round(plan[j][0] / c.ds) % c.n; let best = 1e9, lat = 0;
      for (let q = 0; q < old.n; q++) { const d = Math.abs(old.ci[q] - i); if (d < best) { best = d; lat = old.lat[q]; } }
      assert.ok(Math.abs(plan[j][1] - lat) < 0.3, `${id} handle ${j}: ${plan[j][1]} vs old ${lat.toFixed(2)}`);
    }
    const a = C.ideal(old).time, b = C.ideal(ln).time;
    assert.ok(Math.abs(b - a) / a < 0.08, `${id}: ${a.toFixed(2)} -> ${b.toFixed(2)}`);
  }
  reset();
});
