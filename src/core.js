// Racing Line Lab physics core: tracks, cars, splines, friction-circle model, time trial and race simulation.
const CORE = (() => {
  const G = 9.81;
  const SLIP_OK = 0.03;    // up to 3% over the limit = tyres at peak slip, not a slide
  const SPIN_AT = 1.7;     // asking for 70% more grip than exists spins the car
  const GRASS = { grip: 0.55, decel: 4, drag: 0.008 };
  const KERB = 1.5;        // kerb/run-off before grass, m
  const DS = 1;            // sample spacing, m
  let DT = 1 / 120;        // sim step, s
  const VTOP = 100;        // m/s cap for "flat out"

  // ---------- deterministic maths ----------
  // JavaScript only promises + - * / and Math.sqrt round identically everywhere; Math.hypot, sin, cos, tan, atan2,
  // acos, cbrt and exp may differ in the last bit between engines (Safari, Firefox, even Node vs Chrome). Those tiny
  // gaps spread through the physics, and a plan sitting on a spin threshold could spin on one device and not another.
  // So the core uses these instead: built only from exact operations, they give bit-identical results everywhere.
  // Accuracy is within a few units in the last place of Math. Never call those Math functions in this file
  // (tests/determinism.test.js checks).
  const DM = (() => {
    const PI = 3.141592653589793, PIO2 = 1.5707963267948966;
    const P1 = 1.57079632673412561417, P2 = 6.07710050630396597660e-11, P3 = 2.02226624871116645580e-21;   // pi/2 split
    const sinK = (r, z) => r + r * z * (-1.66666666666666324348e-01 + z * (8.33333333332248946124e-03 + z * (-1.98412698298579493134e-04
      + z * (2.75573137070700676789e-06 + z * (-2.50507602534068634195e-08 + z * 1.58969099521155010221e-10)))));
    const cosK = z => 1 - 0.5 * z + z * z * (4.16666666666666019037e-02 + z * (-1.38888888888741095749e-03 + z * (2.48015872894767294178e-05
      + z * (-2.75573143513906633035e-07 + z * (2.08757232129817482790e-09 + z * -1.13596475577881948265e-11)))));
    // x = k * pi/2 + r with |r| <= pi/4; returns [sin, cos] of x.
    function sincos(x) {
      const k = Math.round(x / PIO2), r = ((x - k * P1) - k * P2) - k * P3, z = r * r;
      const s = sinK(r, z), c = cosK(z), q = ((k % 4) + 4) % 4;
      return q === 0 ? [s, c] : q === 1 ? [c, -s] : q === 2 ? [-s, -c] : [-c, s];
    }
    // atan for |t| <= 1: halve the angle twice (atan t = 2 atan(t / (1 + sqrt(1 + t^2)))), then a series.
    function atan01(t) {
      for (let h = 0; h < 2; h++) t = t / (1 + Math.sqrt(1 + t * t));
      const z = t * t; let p = 0;
      for (let n = 23; n >= 1; n -= 2) p = 1 / n - z * p;      // 1 - z/3 + z^2/5 - ...
      return 4 * t * p;
    }
    const atan = t => (t > 1 ? PIO2 - atan01(1 / t) : t < -1 ? -PIO2 - atan01(1 / t) : atan01(t));
    function atan2(y, x) {
      if (x === 0 && y === 0) return 0;
      if (x === 0) return y > 0 ? PIO2 : -PIO2;
      if (Math.abs(y) > Math.abs(x)) return (y > 0 ? PIO2 : -PIO2) - atan(x / y);
      const a = atan(y / x);
      return x > 0 ? a : y >= 0 ? a + PI : a - PI;
    }
    const LN2H = 6.93147180369123816490e-01, LN2L = 1.90821492927058770002e-10;
    function exp(x) {
      if (x > 709) return Infinity; if (x < -745) return 0;
      const k = Math.round(x / 0.6931471805599453), r = (x - k * LN2H) - k * LN2L;   // |r| <= ln2 / 2
      let p = 1; for (let n = 18; n >= 1; n--) p = 1 + r * p / n;
      let s = 1; const b = k > 0 ? 2 : 0.5; for (let i = Math.abs(k); i > 0; i--) s *= b;   // exact powers of two
      return p * s;
    }
    function cbrt(x) {
      if (x === 0 || !Number.isFinite(x)) return x;
      const a = Math.abs(x); let y = a > 1 ? a / 3 + 0.7 : 1;
      for (let i = 0; i < 200; i++) { const n = y - (y * y * y - a) / (3 * y * y); if (n === y) break; y = n; }
      return x < 0 ? -y : y;
    }
    return {
      PI, hypot: (x, y) => Math.sqrt(x * x + y * y), sin: x => sincos(x)[0], cos: x => sincos(x)[1], sincos,
      sq: v => v * v, tan: x => { const v = sincos(x); return v[0] / v[1]; }, atan2, atan,
      acos: x => atan2(Math.sqrt((1 - x) * (1 + x)), x), exp, cbrt
    };
  })();
  const sq = DM.sq;                  // square: use instead of the power operator, which is engine-dependent

  // ---------- cars ----------
  // grip = mu * (g + df * v²) (downforce); drive = min(aMax, pm / v) (power-limited); drag = drag * v² + roll.
  const CARS = {
    gt:      { name: 'GT3',       mu: 1.25, pm: 260, aMax: 9.5,  drag: 0.0011,  roll: 0.15, brakeMax: 18,  engBrake: 1.5, df: 0.00245, color: '#ffd400', len: 4.7, wid: 1.95 },
    formula: { name: 'Formula',   mu: 1.45, pm: 400, aMax: 11.5, drag: 0.0013,  roll: 0.12, brakeMax: 30,  engBrake: 2.5, df: 0.0052,  color: '#ff5a1f', len: 4.9, wid: 1.85 },
    hatch:   { name: 'Hot hatch', mu: 1.0,  pm: 120, aMax: 6.5,  drag: 0.00085, roll: 0.2,  brakeMax: 10.5, engBrake: 1.2, df: 0.0003,  color: '#3aa0ff', len: 4.1, wid: 1.8 }
  };
  const AERO = { low: { df: 0.5, drag: 0.82 }, medium: { df: 1, drag: 1 }, high: { df: 1.7, drag: 1.25 } };
  const CAR = {};
  let carId = 'gt', aeroId = 'medium';
  function applyCar() { const b = CARS[carId], a = AERO[aeroId]; Object.assign(CAR, b, { df: b.df * a.df, drag: b.drag * a.drag, id: carId, aero: aeroId }); }
  function setCar(id) { carId = CARS[id] ? id : 'gt'; applyCar(); return carId; }
  function setAero(id) { aeroId = AERO[id] ? id : 'medium'; applyCar(); return aeroId; }
  applyCar();

  // ---------- tracks (metres, screen coords, y down) ----------
  const TRACKS = {
    ardena: { name: 'Ardena Circuit', blurb: 'Technical: hairpin, esses and a long back section', width: 14, line: [[0,0.5],[10,1.5],[61,6],[-21,4],[-3.5,-5.5],[-15,2.25],[10.5,-1.25],[18.5,-6],[23.5,0.5],[15,0.25],[-13.5,6],[14.5,1],[31.5,-5.5],[0,-6],[-8,-0.25],[16,2],[-9,-2.5],[8.5,-6],[9,-5.25],[6,-4],[-20.5,4.5],[-24,6],[29,-3],[7,-6]],
      pts: [
      [80, 362], [200, 368], [320, 362], [392, 340], [414, 282], [402, 210], [350, 176],
      [298, 196], [248, 236], [196, 226], [176, 170], [218, 120], [300, 104], [376, 84],
      [404, 42], [352, 16], [250, 20], [150, 28], [82, 40], [42, 88], [62, 150],
      [112, 192], [102, 252], [52, 290], [40, 336]] },
    coast: { name: 'Coastline GP', blurb: 'Fast: sweepers and long straights', width: 14, line: [[0,-2],[51,0],[63,-4],[-8,-2],[17.5,-1.25],[-10.5,-0.5],[13.5,-1.75],[1.5,-3.75],[-6,-5],[20,-6],[20,-4.75],[-17,4.5],[-17.5,5.25],[20.5,2.75],[-12,-2],[46,-5],[51,-5.5],[7.5,-5.25],[-1,-4.25],[-9,6],[2,1.75],[1,-2.75],[-23.5,-6]],
      pts: [
      [80, 330], [220, 338], [360, 332], [460, 312], [512, 252], [508, 180], [470, 128], [408, 106], [348, 120],
      [300, 156], [240, 166], [188, 144], [158, 100], [112, 62], [56, 74], [28, 134], [40, 204], [32, 268]] },
    kestrel: { name: 'Kestrel Street', blurb: 'Tight: 90-degree corners and a chicane', width: 13, line: [[0,1.25],[-15.5,5.5],[-6.5,2.5],[-3,-5.5],[6.5,2.25],[10,-0.75],[4.5,-5.5],[-3.5,-2.75],[-5.5,-1.5],[-1.5,5.5],[9.5,-0.75],[13.5,2],[0,5.5],[-7.5,-2.5],[-8,-5],[7.5,-5.5],[4,3.5],[-23,4],[-8.5,-4],[-16,0.5],[-5.5,3.5],[3.5,-4.25],[3,-1.5],[-0.5,3],[-16,5.5],[-3.5,3.75],[8,-2.5],[-4.5,-5.5]],
      pts: [
      [70, 300], [190, 304], [300, 300], [332, 286], [340, 250], [336, 212], [316, 196], [262, 194], [240, 178],
      [238, 120], [256, 98], [330, 94], [368, 80], [378, 44], [352, 22], [240, 22], [120, 24], [70, 34], [46, 64],
      [48, 128], [66, 150], [104, 160], [116, 190], [100, 222], [60, 238], [44, 272]] }
  };

  // Closed C2 cubic spline through the handles (centripetal knot spacing, so it stays close to the handles):
  // position, heading and curvature are all continuous, so a drawn line has no kinks or curvature spikes at its handles.
  // Curvature comes straight from the spline's derivatives (no averaging), so a corner's real
  // tightness reaches the physics and the result doesn't depend on the sample spacing.
  const K_MAX = 1;          // |k| cap (1 m radius): a line that folds back on itself must be driven at walking pace
  const MERGE = 0.5;        // handles closer than this to the previous one are merged (no zero-length spans)
  function splineClosed(raw) {
    const P = [];
    for (const q of raw) { const l = P[P.length - 1]; if (!l || DM.hypot(q[0] - l[0], q[1] - l[1]) >= MERGE) P.push([q[0], q[1]]); }
    while (P.length > 3 && DM.hypot(P[0][0] - P[P.length - 1][0], P[0][1] - P[P.length - 1][1]) < MERGE) P.pop();
    const m = P.length, h = new Float64Array(m);
    const chord = new Float64Array(m);
    for (let i = 0; i < m; i++) { const j = (i + 1) % m; chord[i] = DM.hypot(P[j][0] - P[i][0], P[j][1] - P[i][1]); h[i] = Math.sqrt(Math.max(MERGE, chord[i])); }
    // periodic system for second derivatives: h[i-1] M[i-1] + 2(h[i-1]+h[i]) M[i] + h[i] M[i+1] = 6 (slope[i] - slope[i-1])
    const solve = c => {
      const A = Array.from({ length: m }, () => new Float64Array(m + 1));
      for (let i = 0; i < m; i++) {
        const a = (i - 1 + m) % m, b = (i + 1) % m;
        A[i][a] += h[a]; A[i][i] += 2 * (h[a] + h[i]); A[i][b] += h[i];
        A[i][m] = 6 * ((P[b][c] - P[i][c]) / h[i] - (P[i][c] - P[a][c]) / h[a]);
      }
      for (let i = 0; i < m; i++) {        // diagonally dominant: no pivoting needed
        for (let r = i + 1; r < m; r++) { const f = A[r][i] / A[i][i]; if (f) for (let q = i; q <= m; q++) A[r][q] -= f * A[i][q]; }
      }
      const M = new Float64Array(m);
      for (let i = m - 1; i >= 0; i--) { let acc = A[i][m]; for (let q = i + 1; q < m; q++) acc -= A[i][q] * M[q]; M[i] = acc / A[i][i]; }
      return M;
    };
    const MX = solve(0), MY = solve(1);
    // value, first and second derivative on span i at parameter t in [0, h[i]]
    const ev = (i, t) => {
      const j = (i + 1) % m, H = h[i], u = H - t, o = new Float64Array(6);
      for (let c = 0; c < 2; c++) {
        const Mi = c ? MY[i] : MX[i], Mj = c ? MY[j] : MX[j], pi = P[i][c], pj = P[j][c];
        const A = pi / H - Mi * H / 6, B = pj / H - Mj * H / 6;
        o[c] = Mi * u * u * u / (6 * H) + Mj * t * t * t / (6 * H) + A * u + B * t;
        o[2 + c] = -Mi * u * u / (2 * H) + Mj * t * t / (2 * H) - A + B;
        o[4 + c] = Mi * u / H + Mj * t / H;
      }
      return o;
    };
    return { m, h, chord, ev };
  }
  function sampleClosed(pts, ds) {
    const sp = splineClosed(pts), { m, h, chord, ev } = sp;
    // arc-length table over fine parameter steps (~0.2 m)
    const seg = [], ts = [], cs = [0];
    for (let i = 0; i < m; i++) {
      const sub = Math.max(8, Math.ceil(chord[i] / 0.2));
      for (let j = 0; j < sub; j++) { seg.push(i); ts.push(h[i] * j / sub); }
    }
    const nf = seg.length;
    let prev = ev(seg[0], ts[0]);
    for (let q = 1; q <= nf; q++) {
      const cur = q < nf ? ev(seg[q], ts[q]) : ev(m - 1, h[m - 1]);
      // Simpson on |r'| for the arc length of this small step
      const a = q - 1, tm = (ts[a] + (q < nf && seg[q] === seg[a] ? ts[q] : h[seg[a]])) / 2, mid = ev(seg[a], tm);
      const sp0 = DM.hypot(prev[2], prev[3]), sp1 = DM.hypot(cur[2], cur[3]), spm = DM.hypot(mid[2], mid[3]);
      const dt = (q < nf && seg[q] === seg[a] ? ts[q] : h[seg[a]]) - ts[a];
      cs.push(cs[a] + dt * (sp0 + 4 * spm + sp1) / 6);
      prev = q < nf ? cur : prev;
    }
    const L = cs[nf], n = Math.max(8, Math.floor(L / ds)), step = L / n;
    const x = new Float64Array(n), y = new Float64Array(n), k = new Float64Array(n), tx = new Float64Array(n), ty = new Float64Array(n);
    let q = 0;
    for (let i = 0; i < n; i++) {
      const s = i * step;
      while (cs[q + 1] < s) q++;
      const f = (s - cs[q]) / ((cs[q + 1] - cs[q]) || 1e-12), t1 = q + 1 < nf && seg[q + 1] === seg[q] ? ts[q + 1] : h[seg[q]];
      const o = ev(seg[q], ts[q] + (t1 - ts[q]) * f), sp2 = o[2] * o[2] + o[3] * o[3], spd = Math.sqrt(sp2);
      x[i] = o[0]; y[i] = o[1];
      if (spd > 1e-9) { tx[i] = o[2] / spd; ty[i] = o[3] / spd; k[i] = Math.max(-K_MAX, Math.min(K_MAX, (o[2] * o[5] - o[3] * o[4]) / (sp2 * spd))); }
      else { tx[i] = i ? tx[i - 1] : 1; ty[i] = i ? ty[i - 1] : 0; k[i] = K_MAX; }
    }
    return { x, y, k, tx, ty, n, L, ds: step };
  }

  const api = { DM, G, SLIP_OK, SPIN_AT, KERB, GRASS, DS, VTOP, CARS, AERO, TRACKS, CAR };
  let center = null, W = 14, trackId = null, TRACK = null;

  // Distance from (px,py) to the centerline; local search near hint index.
  function trackDist(px, py, hint) {
    const n = center.n;
    let best = 1e18, bi = 0;
    if (hint < 0) {
      for (let i = 0; i < n; i++) { const d = sq(center.x[i] - px) + sq(center.y[i] - py); if (d < best) { best = d; bi = i; } }
    } else {
      for (let o = -60; o <= 60; o++) { const i = (hint + o + n) % n; const d = sq(center.x[i] - px) + sq(center.y[i] - py); if (d < best) { best = d; bi = i; } }
    }
    return { d: Math.sqrt(best), i: bi };
  }
  // Signed lateral offset of a point from the centerline (+ = left of travel) and its centerline index.
  function lateral(px, py, hint) {
    const r = trackDist(px, py, hint), i = r.i;
    return { i, lat: (px - center.x[i]) * -center.ty[i] + (py - center.y[i]) * center.tx[i], d: r.d };
  }
  // Number the corners: stretches where the centerline turns tighter than 120 m radius.
  function findTurns(c) {
    // start scanning on a straight so a corner that spans the start line isn't split in two
    let i0 = 0; while (i0 < c.n && Math.abs(c.k[i0]) > 1 / 120) i0++;
    const turns = []; let inT = false, best = 0, bi = 0;
    for (let j = 0; j <= c.n; j++) {
      const i = (i0 + j) % c.n, a = Math.abs(c.k[i]);
      if (a > 1 / 120 && j < c.n) { if (!inT) { inT = true; best = 0; } if (a > best) { best = a; bi = i; } }
      else if (inT) {
        inT = false;
        const prev = turns[turns.length - 1];
        const gapI = prev ? ((bi - prev.i) % c.n + c.n) % c.n : 1e9;
        if (prev && gapI < 60 && Math.sign(c.k[bi]) === prev.sign) { if (best > 1 / prev.r) { prev.i = bi; prev.r = 1 / best; } }
        else turns.push({ i: bi, r: 1 / best, sign: Math.sign(c.k[bi]) });
      }
    }
    // a gentle kink just after the line that belongs to the last corner
    if (turns.length > 2) {
      const f = turns[0], l = turns[turns.length - 1], gap = ((f.i - l.i) % c.n + c.n) % c.n;
      if (gap < 70 && f.sign === l.sign) { if (f.r < l.r) { l.i = f.i; l.r = f.r; } turns.shift(); }
    }
    turns.sort((p, q) => p.i - q.i);
    turns.forEach((t, j) => { t.n = j + 1; t.s = t.i * c.ds; });
    return turns;
  }
  // ---------- daily tracks ----------
  // Daily #n is generated from n alone, so every player gets the same track with no server:
  // a seeded star-shaped polygon (never crosses itself) has its corners rounded with arcs of random radius,
  // then handles go at the arc ends and along the straights. Candidates that are too tight, too close to
  // themselves, too long or short, or lack a start straight are rejected and the next seed is tried.
  // Handles are whole metres, so small floating-point differences between browsers can't change the track.
  function seeded(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function dailyCandidate(seed) {
    const r = seeded(seed), K = 9 + Math.floor(r() * 6), Lt = 1350 + r() * 650, stretch = 1 + r() * 0.6;
    const P = [];
    // some corners are pulled deep toward the middle: those make the hairpins and esses
    for (let i = 0; i < K; i++) { const a = (i + 0.15 + r() * 0.7) / K * 2 * DM.PI, rad = r() < 0.32 ? 0.22 + r() * 0.25 : 0.68 + r() * 0.32; P.push([DM.cos(a) * rad * stretch, DM.sin(a) * rad]); }
    const m = P.length, len = i => DM.hypot(P[(i + 1) % m][0] - P[i][0], P[(i + 1) % m][1] - P[i][1]);
    let per = 0; for (let i = 0; i < m; i++) per += len(i);
    for (const p of P) { p[0] *= Lt * 1.06 / per; p[1] *= Lt * 1.06 / per; }
    const E = P.map((_, i) => len(i));
    const fil = P.map((V, i) => {
      const ip = (i - 1 + m) % m, A = P[ip], B = P[(i + 1) % m];
      const a = [(V[0] - A[0]) / E[ip], (V[1] - A[1]) / E[ip]], b = [(B[0] - V[0]) / E[i], (B[1] - V[1]) / E[i]];
      const phi = DM.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]))), turn = a[0] * b[1] - a[1] * b[0] > 0 ? 1 : -1;
      const q = r(), R = Math.min(13 + q * q * 75, 0.45 * Math.min(E[ip], E[i]) / Math.max(1e-6, DM.tan(phi / 2)));
      return { V, a, b, phi, turn, R, t: R * DM.tan(phi / 2) };
    });
    const out = [], straights = [];
    fil.forEach((f, i) => {
      const { V, a, b, phi, turn, R, t } = f, T1 = [V[0] - a[0] * t, V[1] - a[1] * t];
      const O = [T1[0] - a[1] * turn * R, T1[1] + a[0] * turn * R], s0 = DM.atan2(T1[1] - O[1], T1[0] - O[0]), segs = Math.max(2, Math.ceil(phi / 0.9));
      for (let k = 0; k <= segs; k++) { const th = s0 + turn * phi * k / segs; out.push([O[0] + DM.cos(th) * R, O[1] + DM.sin(th) * R]); }
      const nx = fil[(i + 1) % m], A = [V[0] + b[0] * t, V[1] + b[1] * t], B = [nx.V[0] - nx.a[0] * nx.t, nx.V[1] - nx.a[1] * nx.t];
      const sl = DM.hypot(B[0] - A[0], B[1] - A[1]), pieces = Math.max(1, Math.round(sl / 100));
      straights.push({ A, B, sl, at: out.length });
      for (let k = 1; k < pieces; k++) out.push([A[0] + (B[0] - A[0]) * k / pieces, A[1] + (B[1] - A[1]) * k / pieces]);
    });
    // start line 35% along the longest straight; turn the map so it runs left to right along the bottom
    const st = straights.reduce((p, q) => q.sl > p.sl ? q : p), S0 = [st.A[0] + (st.B[0] - st.A[0]) * 0.35, st.A[1] + (st.B[1] - st.A[1]) * 0.35];
    const th = -DM.atan2(st.B[1] - st.A[1], st.B[0] - st.A[0]), co = DM.cos(th), si = DM.sin(th);
    let pts = out.map(p => [(p[0] - S0[0]) * co - (p[1] - S0[1]) * si, (p[0] - S0[0]) * si + (p[1] - S0[1]) * co]);
    let cy = 0; for (const p of pts) cy += p[1];
    if (cy > 0) pts = pts.map(p => [p[0], -p[1]]);
    // the start point is handle 0; handles on the start straight after it follow, then the rest in order
    let j = st.at; while (j < pts.length && j < st.at + 3 && pts[j][0] <= 0) j++;
    pts = [[0, 0], ...pts.slice(j), ...pts.slice(0, j)].filter((p, i) => i === 0 || DM.hypot(p[0], p[1]) > 25);
    const kept = [pts[0]];        // handles a few metres apart (nearly straight corners) are just clutter to drag
    for (const p of pts.slice(1)) { const l = kept[kept.length - 1]; if (DM.hypot(p[0] - l[0], p[1] - l[1]) >= 20) kept.push(p); }
    pts = kept;
    let x0 = 1e9, y0 = 1e9; for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); }
    return { pts: pts.map(p => [Math.round(p[0] - x0 + 40), Math.round(p[1] - y0 + 20)]), width: r() < 0.5 ? 13 : 14 };
  }
  function dailyCheck(t) {
    const c = sampleClosed(t.pts, DS), n = c.n;
    let kmax = 0, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < n; i++) { kmax = Math.max(kmax, Math.abs(c.k[i])); x0 = Math.min(x0, c.x[i]); x1 = Math.max(x1, c.x[i]); y0 = Math.min(y0, c.y[i]); y1 = Math.max(y1, c.y[i]); }
    if (c.L < 1250 || c.L > 2150 || kmax > 1 / 14) return null;
    const asp = (x1 - x0) / (y1 - y0); if (asp < 0.8 || asp > 2) return null;
    let a = 0; while (a < n && Math.abs(c.k[n - 1 - a]) < 1 / 300) a++;
    let b = 0; while (b < n && Math.abs(c.k[b]) < 1 / 300) b++;
    if (a * c.ds < 70 || b * c.ds < 70) return null;                    // room for the grid, pit lane and grandstand
    const sep = Math.round(150 / c.ds);                                  // parts of the track 150 m apart stay 55 m apart
    for (let i = 0; i < n; i += 3) for (let j = i + sep; j < n; j += 3) if (n - (j - i) >= sep && DM.hypot(c.x[i] - c.x[j], c.y[i] - c.y[j]) < 55) return null;
    const T = findTurns(c), slow = T.filter(t => t.r < 38).length;     // at least two proper slow corners
    return T.length >= 6 && T.length <= 12 && slow >= 2 ? { L: c.L, turns: T.length } : null;
  }
  // try: the candidate that passed (stored with the precomputed pro lines, so a known day needs no search)
  function dailyTrack(n, hint) {
    const seedOf = k => Math.imul(n, 0x9E3779B1) ^ Math.imul(k + 1, 0x85EBCA77);
    const tries = hint != null ? [hint] : [];
    for (let k = 0; k < 400; k++) tries.push(k);
    for (const k of tries) {
      const t = dailyCandidate(seedOf(k)), ok = dailyCheck(t);
      if (ok) return { name: `Daily #${n}`, blurb: `A new circuit every day at midnight. Today: ${ok.turns} turns`, width: t.width, pts: t.pts, day: n, try: k };
    }
    return null;
  }

  function setTrack(id) {
    const t = typeof id === 'object' ? id : TRACKS[id] || TRACKS.ardena;
    trackId = typeof id === 'object' ? 'custom' : (TRACKS[id] ? id : 'ardena');
    TRACK = t.pts; W = t.width || 14;
    center = sampleClosed(TRACK, DS);
    api.center = center; api.W = W; api.TRACK = TRACK; api.trackId = trackId; api.trackName = t.name || 'Custom';
    api.turns = findTurns(center);
    api.handles = cornerHandles(center, api.turns);
    // pro line (t.line): [along, across] per default handle: metres from the handle's own spot along the track,
    // and offset across it. Missing, or made for a different set of handles: the centreline.
    api.pro = linePlan(t.line);
    // three sectors: boundaries near a third and two thirds of the lap, moved to the straightest point nearby
    api.sectors = [1, 2].map(j => { const n = center.n, a = Math.round(n * j / 3), w = Math.round(n * 0.08); let bi = a, bk = 1e9;
      for (let o = -w; o <= w; o++) { const i = (a + o + n) % n, k = Math.abs(center.k[i]) + Math.abs(o) * 2e-6; if (k < bk) { bk = k; bi = i; } } return bi; });
    return trackId;
  }
  // distances along a line where it crosses the sector boundaries (the line can sit anywhere across the track)
  function sectorS(ln) {
    return api.sectors.map(b => { let bi = 0, bd = 1e9; const n = center.n;
      for (let i = 0; i < ln.n; i++) { let d = Math.abs(ln.ci[i] - b); d = Math.min(d, n - d); if (d < bd) { bd = d; bi = i; } } return bi * ln.ds; });
  }
  function defaultCtrl() { return TRACK.map(p => p.slice()); }
  // The first handle sits on the start/finish line: it may slide across the track, not along it.
  const START_ROOM = () => W / 2 - 1;
  function snapStart(p) {
    const c = center, nx = -c.ty[0], ny = c.tx[0];
    const lat = Math.max(-START_ROOM(), Math.min(START_ROOM(), (p[0] - c.x[0]) * nx + (p[1] - c.y[0]) * ny));
    return [c.x[0] + nx * lat, c.y[0] + ny * lat];
  }
  function turnAt(s, L) {   // nearest numbered corner to a centerline distance
    let best = null, bd = 1e9; const Lc = center.L;
    for (const t of api.turns) { let d = Math.abs(t.s - s); d = Math.min(d, Lc - d); if (d < bd) { bd = d; best = t; } }
    return bd < 120 ? best : null;
  }

  // ---------- line handles and plans ----------
  // A racing line is a plan: one [s, lat] per handle, s = distance along the centreline (m), lat = offset across
  // the track (m, + = left of travel). Every corner gets the same three handles: turn-in, apex and exit. The
  // start handle sits on the start line (s = 0), and guide handles split long gaps (over 100 m) between corners.
  // The line is the centreline moved sideways by a smooth (C2) curve through the offsets, so the default plan
  // (all 0) is exactly the centreline and any plan follows the track's shape, however few handles it has.
  const CORNER_K = 1 / 120, HANDLE_GAP = 10;
  const GUIDE_GAP = 200, APEX_GAP = 15, AUTO_KNOT = 25, CORNER_SEP = 20;   // m (samples are 1 m)
  function cornerHandles(c, turns) {
    const n = c.n, w = i => ((i % n) + n) % n, out = [], T = turns.length;
    turns.forEach((t, j) => {
      // a corner owns the ground up to halfway to its neighbours' tightest points
      const pi = T > 1 ? turns[(j - 1 + T) % T].i - (j === 0 ? n : 0) : t.i - n / 2, ni = T > 1 ? turns[(j + 1) % T].i + (j === T - 1 ? n : 0) : t.i + n / 2;
      const lo = Math.ceil((pi + t.i) / 2) + CORNER_SEP / 2, hi = Math.floor((t.i + ni) / 2) - CORNER_SEP / 2;
      const sg = t.sign, inC = i => sg * c.k[w(i)] > CORNER_K, rev = i => sg * c.k[w(i)] < -CORNER_K;
      // the bend: same-direction curvature around the tightest point, bridging gaps up to 30 m
      let a = t.i, gap = 0; for (let i = t.i - 1; i >= lo; i--) { if (inC(i)) { a = i; gap = 0; } else if (++gap > 30 || rev(i)) break; }
      let b = t.i; gap = 0; for (let i = t.i + 1; i <= hi; i++) { if (inC(i)) { b = i; gap = 0; } else if (++gap > 30 || rev(i)) break; }
      // apex: where half the bend's direction change is done
      let tot = 0; for (let i = a; i <= b; i++) tot += c.k[w(i)];
      let acc = 0, ap = t.i; for (let i = a; i <= b; i++) { acc += c.k[w(i)]; if (Math.abs(acc) >= Math.abs(tot) / 2) { ap = i; break; } }
      // a racing line turns in and tracks out about one corner radius before and after the bend itself
      const ext = Math.round(Math.max(APEX_GAP, Math.min(80, t.r)) / c.ds);
      let ai = Math.max(lo, Math.min(a - ext, ap - APEX_GAP)), bi = Math.min(hi, Math.max(b + ext, ap + APEX_GAP));
      if (ap - ai < HANDLE_GAP || bi - ap < HANDLE_GAP) ap = Math.round((ai + bi) / 2);
      out.push({ i: w(ai), kind: 'in', turn: t.n }, { i: w(ap), kind: 'apex', turn: t.n }, { i: w(bi), kind: 'out', turn: t.n });
    });
    // keep clear of the start handle, in order around the lap
    const room = Math.round(12 / c.ds);
    let hs = out.map(h => ({ ...h, i: h.i < room ? (h.i < n / 2 ? room : n - room) : h.i > n - room ? n - room : h.i })).sort((p, q) => p.i - q.i);
    hs = hs.filter((h, j) => j === 0 || h.i - hs[j - 1].i >= HANDLE_GAP);
    const all = [{ i: 0, kind: 'start' }];
    let prev = 0;
    for (const h of [...hs, { i: n }]) {
      const len = (h.i - prev) * c.ds, k = Math.floor(len / GUIDE_GAP);
      for (let q = 1; q <= k; q++) all.push({ i: Math.round(prev + (h.i - prev) * q / (k + 1)), kind: 'guide' });
      if (h.kind) all.push(h);
      prev = h.i;
    }
    return all.map(h => ({ s: h.i * c.ds, kind: h.kind, turn: h.turn || 0 }));
  }
  const LAT_MAX = () => W / 2 + KERB + 6;          // handles may go a little onto the grass
  function clampPlan(plan) {
    return plan.map((h, j) => [j ? h[0] : 0, Math.max(-(j ? LAT_MAX() : START_ROOM()), Math.min(j ? LAT_MAX() : START_ROOM(), h[1]))]);
  }
  function defaultPlan() { return api.handles.map(h => [h.s, 0]); }
  function linePlan(line) {
    const H = api.handles;
    if (!Array.isArray(line) || line.length !== H.length || !line.every(q => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite))) return defaultPlan();
    const p = clampPlan(H.map((h, j) => [j ? h.s + line[j][0] : 0, line[j][1]]));
    return okPlan(p) ? p : defaultPlan();
  }
  // a plan as a stored line: [along, across] relative to the default handles
  const planToLine = plan => plan.map((q, j) => [Math.round((q[0] - api.handles[j].s) * 2) / 2, Math.round(q[1] * 4) / 4]);
  // Offset curve through the handles (s_j, lat_j), periodic with period L. A C2 cubic spline is the smoothest
  // curve through them (it costs no lap time it doesn't have to) but it overshoots: moving one handle 5 m made
  // the line swing 10 m. So its slopes, limited, seed a C2 quintic per span (second derivatives from the limited
  // shape, so curvature doesn't spike at a handle), and autoKnots adds hidden knots every 25 m between handles.
  function latSpline(plan, L) {
    const m = plan.length, S = plan.map(p => p[0]), Y = plan.map(p => p[1]), h = new Float64Array(m);
    for (let j = 0; j < m; j++) h[j] = Math.max(1e-3, (j + 1 < m ? S[j + 1] : S[0] + L) - S[j]);
    const A = Array.from({ length: m }, () => new Float64Array(m + 1));
    for (let j = 0; j < m; j++) {
      const a = (j - 1 + m) % m, b = (j + 1) % m;
      A[j][a] += h[a]; A[j][j] += 2 * (h[a] + h[j]); A[j][b] += h[j];
      A[j][m] = 6 * ((Y[b] - Y[j]) / h[j] - (Y[j] - Y[a]) / h[a]);
    }
    for (let i = 0; i < m; i++) for (let r = i + 1; r < m; r++) { const f = A[r][i] / A[i][i]; if (f) for (let q = i; q <= m; q++) A[r][q] -= f * A[i][q]; }
    const M = new Float64Array(m);
    for (let i = m - 1; i >= 0; i--) { let acc = A[i][m]; for (let q = i + 1; q < m; q++) acc -= A[i][q] * M[q]; M[i] = acc / A[i][i]; }
    // The spline's slope at each handle, limited the PCHIP way (flat at a handle that's a peak or dip, and no
    // steeper than three times either neighbouring chord); each span is then the quintic with those values at its
    // ends. Still C2, but the line no longer swings past its handles.
    const d = new Float64Array(m), D = new Float64Array(m), M2 = new Float64Array(m);
    for (let j = 0; j < m; j++) d[j] = (Y[(j + 1) % m] - Y[j]) / h[j];
    for (let j = 0; j < m; j++) {
      const a = (j - 1 + m) % m, sl = (Y[(j + 1) % m] - Y[j]) / h[j] - h[j] * (2 * M[j] + M[(j + 1) % m]) / 6;
      if (d[a] * d[j] <= 0) { D[j] = 0; continue; }
      const cap = 3 * Math.min(Math.abs(d[a]), Math.abs(d[j]));
      D[j] = Math.sign(d[j]) * Math.min(cap, Math.max(0, Math.sign(d[j]) * sl));
    }
    // second derivative at each handle: the mean of what the cubic Hermite spans either side imply there, so the
    // quintic follows the shape the slopes describe instead of spiking at the handle
    for (let j = 0; j < m; j++) {
      const a = (j - 1 + m) % m, b = (j + 1) % m;
      const right = (6 * (Y[b] - Y[j]) / h[j] - 4 * D[j] - 2 * D[b]) / h[j], left = (-6 * (Y[j] - Y[a]) / h[a] + 2 * D[a] + 4 * D[j]) / h[a];
      M2[j] = (right + left) / 2;
    }
    return (s, j) => {
      const b = (j + 1) % m, H = h[j], t = (s - S[j]) / H, t2 = t * t, t3 = t2 * t, t4 = t3 * t, t5 = t4 * t, dy = Y[b] - Y[j], HH = H * H;
      const h5 = 10 * t3 - 15 * t4 + 6 * t5, h1 = t - 6 * t3 + 8 * t4 - 3 * t5, h4 = -4 * t3 + 7 * t4 - 3 * t5;
      const h5d = 30 * t2 - 60 * t3 + 30 * t4, h1d = 1 - 18 * t2 + 32 * t3 - 15 * t4, h4d = -12 * t2 + 28 * t3 - 15 * t4;
      const h5dd = 60 * t - 180 * t2 + 120 * t3, h1dd = -36 * t + 96 * t2 - 60 * t3, h4dd = -24 * t + 84 * t2 - 60 * t3;
      const g2 = (t2 - 3 * t3 + 3 * t4 - t5) / 2, g3 = (t3 - 2 * t4 + t5) / 2;
      const g2d = (2 * t - 9 * t2 + 12 * t3 - 5 * t4) / 2, g3d = (3 * t2 - 8 * t3 + 5 * t4) / 2;
      const g2dd = (2 - 18 * t + 36 * t2 - 20 * t3) / 2, g3dd = (6 * t - 24 * t2 + 20 * t3) / 2;
      return [Y[j] + dy * h5 + H * (D[j] * h1 + D[b] * h4) + HH * (M2[j] * g2 + M2[b] * g3),
        dy * h5d / H + D[j] * h1d + D[b] * h4d + H * (M2[j] * g2d + M2[b] * g3d),
        dy * h5dd / HH + (D[j] * h1dd + D[b] * h4dd) / H + M2[j] * g2dd + M2[b] * g3dd];
    };
  }
  function autoKnots(plan, L) {
    const out = [], m = plan.length;
    for (let j = 0; j < m; j++) {
      const a = plan[j], b = plan[(j + 1) % m], sb = j + 1 < m ? b[0] : b[0] + L, len = sb - a[0];
      out.push(a);
      const k = Math.floor(len / AUTO_KNOT) - 1;
      for (let q = 1; q <= k; q++) { const f = q / (k + 1); out.push([a[0] + len * f, a[1] + (b[1] - a[1]) * f]); }
    }
    return out;
  }
  // The racing line of a plan, in the same form as buildLine. Offset curve r = c + lat n of the centreline c:
  // r' = a t + b n with a = 1 - k lat, b = lat'; its curvature is (a (a k + lat'') - b (a' - b k)) / |r'|^3,
  // a' = -(k' lat + k lat'). Worked out at every centreline sample, then resampled evenly along the line.
  function planLine(plan) {
    const c = center, n = c.n, ds = c.ds;
    plan = autoKnots(plan, c.L);
    const ev = latSpline(plan, c.L), m = plan.length;
    const X = new Float64Array(n + 1), Y = new Float64Array(n + 1), K = new Float64Array(n + 1), RX = new Float64Array(n + 1), RY = new Float64Array(n + 1),
      LA = new Float64Array(n + 1), cum = new Float64Array(n + 1);
    let j = m - 1; while (j > 0 && plan[j][0] > 0) j--;
    let spPrev = 0;
    for (let i = 0; i <= n; i++) {
      const ii = i % n, s = i * ds;
      while (j + 1 < m && plan[j + 1][0] <= s) j++;
      const [l, l1, l2] = ev(s, j), k = c.k[ii], kp = (c.k[(ii + 1) % n] - c.k[(ii - 1 + n) % n]) / (2 * ds);
      const tx = c.tx[ii], ty = c.ty[ii], nx = -ty, ny = tx, a = 1 - k * l, b = l1, ap = -(kp * l + k * l1);
      const sp = Math.sqrt(a * a + b * b), cr = a * (a * k + l2) - b * (ap - b * k);
      X[i] = c.x[ii] + l * nx; Y[i] = c.y[ii] + l * ny; LA[i] = l;
      RX[i] = a * tx + b * nx; RY[i] = a * ty + b * ny;
      K[i] = sp > 1e-6 ? Math.max(-K_MAX, Math.min(K_MAX, cr / (sp * sp * sp))) : K_MAX;
      if (i) cum[i] = cum[i - 1] + (sp + spPrev) / 2 * ds;
      spPrev = sp;
    }
    const L = cum[n], N = Math.max(8, Math.floor(L / DS)), step = L / N;
    const ln = { x: new Float64Array(N), y: new Float64Array(N), k: new Float64Array(N), tx: new Float64Array(N), ty: new Float64Array(N), n: N, L, ds: step,
      off: new Uint8Array(N), cd: new Float64Array(N), lat: new Float64Array(N), ci: new Int32Array(N), offCount: 0 };
    let q = 0;
    for (let i = 0; i < N; i++) {
      const sg = i * step; while (q < n - 1 && cum[q + 1] < sg) q++;
      const f = (sg - cum[q]) / ((cum[q + 1] - cum[q]) || 1e-12), g = 1 - f;
      // cubic Hermite between centreline samples (positions and r' = derivatives per metre of centreline)
      const h00 = (1 + 2 * f) * g * g, h10 = f * g * g, h01 = f * f * (3 - 2 * f), h11 = -f * f * g;
      ln.x[i] = X[q] * h00 + RX[q] * ds * h10 + X[q + 1] * h01 + RX[q + 1] * ds * h11;
      ln.y[i] = Y[q] * h00 + RY[q] * ds * h10 + Y[q + 1] * h01 + RY[q + 1] * ds * h11; ln.k[i] = K[q] * g + K[q + 1] * f;
      const rx = RX[q] * g + RX[q + 1] * f, ry = RY[q] * g + RY[q + 1] * f, rl = Math.sqrt(rx * rx + ry * ry) || 1;
      ln.tx[i] = rx / rl; ln.ty[i] = ry / rl;
      const la = LA[q] * g + LA[q + 1] * f; ln.lat[i] = la; ln.cd[i] = Math.abs(la); ln.ci[i] = (f < 0.5 ? q : q + 1) % n;
      if (ln.cd[i] > W / 2 + KERB) { ln.off[i] = 1; ln.offCount++; }
    }
    return ln;
  }
  // Where each handle of a plan is drawn.
  function centerAt(s) {
    const c = center, u = ((s % c.L) + c.L) % c.L / c.ds, i = Math.floor(u) % c.n, j = (i + 1) % c.n, f = u - Math.floor(u);
    return { x: c.x[i] * (1 - f) + c.x[j] * f, y: c.y[i] * (1 - f) + c.y[j] * f, nx: -(c.ty[i] * (1 - f) + c.ty[j] * f), ny: c.tx[i] * (1 - f) + c.tx[j] * f };
  }
  function planXY(plan) { return plan.map(([s, l]) => { const p = centerAt(s); return [p.x + p.nx * l, p.y + p.ny * l]; }); }
  // A handle dragged to (px, py): slides along the track between its neighbours and across it. The start handle
  // only moves across.
  function planDrag(plan, k, px, py) {
    const c = center, m = plan.length, hint = Math.round(plan[k][0] / c.ds) % c.n, r = lateral(px, py, hint);
    if (k === 0) return [0, Math.max(-START_ROOM(), Math.min(START_ROOM(), lateral(px, py, 0).lat))];
    let s = r.i * c.ds; const lo = plan[k - 1][0] + HANDLE_GAP, hi = (k + 1 < m ? plan[k + 1][0] : c.L) - HANDLE_GAP;
    if (s < lo - c.L / 2) s += c.L; if (s > hi + c.L / 2) s -= c.L;
    s = Math.max(lo, Math.min(hi, s));
    return [Math.round(s * 2) / 2, Math.max(-LAT_MAX(), Math.min(LAT_MAX(), r.lat))];
  }
  // An old-style line (a spline through points, as saved before handles had kinds) as a plan on the default
  // handles: the old line's offset from the centreline where each handle sits.
  function planFromPoints(pts) {
    const ln = buildLine(pts), n = center.n, at = new Float64Array(n).fill(NaN);
    for (let i = 0; i < ln.n; i++) if (Number.isNaN(at[ln.ci[i]])) at[ln.ci[i]] = ln.lat[i];
    const latAt = i => { for (let d = 0; d < n / 2; d++) { const a = at[(i + d) % n], b = at[(i - d + n) % n]; if (!Number.isNaN(a)) return a; if (!Number.isNaN(b)) return b; } return 0; };
    return clampPlan(api.handles.map(h => [h.s, Math.round(latAt(Math.round(h.s / center.ds) % n) * 4) / 4]));
  }
  function okPlan(p) {
    if (!Array.isArray(p) || p.length !== api.handles.length) return false;
    for (let j = 0; j < p.length; j++) { const q = p[j]; if (!Array.isArray(q) || q.length !== 2 || !q.every(Number.isFinite)) return false; if (j && !(q[0] > p[j - 1][0] && q[0] < center.L)) return false; }
    return p[0][0] === 0;
  }
  const handleName = h => h.kind === 'start' ? 'Start line' : h.kind === 'guide' ? 'Straight' : `T${h.turn} ${h.kind === 'in' ? 'turn-in' : h.kind === 'apex' ? 'apex' : 'exit'}`;

  // Build a racing line with off-track info and its offset from the centerline.
  function buildLine(ctrl) {
    const ln = sampleClosed(ctrl, DS);
    ln.off = new Uint8Array(ln.n); ln.cd = new Float64Array(ln.n); ln.lat = new Float64Array(ln.n); ln.ci = new Int32Array(ln.n);
    let h = -1, offCount = 0;
    for (let i = 0; i < ln.n; i++) {
      const r = lateral(ln.x[i], ln.y[i], h);
      h = r.i; ln.cd[i] = r.d; ln.lat[i] = r.lat; ln.ci[i] = r.i;
      if (r.d > W / 2 + KERB) { ln.off[i] = 1; offCount++; }
    }
    ln.offCount = offCount;
    return ln;
  }

  const drive = v => Math.min(CAR.aMax, CAR.pm / Math.max(v, 1));
  const dragA = v => CAR.drag * v * v + CAR.roll;
  const gripOf = (off, v) => CAR.mu * (G + CAR.df * v * v) * (off ? GRASS.grip : 1);
  // Fastest speed a corner of curvature k allows: v² k = mu (g + df v²)  =>  v² = mu g / (k - mu df)
  function cornerLimit(k, off, gs = 1) {
    const f = (off ? GRASS.grip : 1) * gs, a = Math.abs(k) - CAR.mu * CAR.df * f;
    return a > 1e-9 ? Math.min(VTOP, Math.sqrt(CAR.mu * G * f / a)) : VTOP;
  }
  const extraA = (off, v) => off ? GRASS.decel + GRASS.drag * v * v : 0;
  function topSpeed() { let v = 40; for (let i = 0; i < 200; i++) v = DM.cbrt(Math.max(1, (CAR.pm - CAR.roll * v) / CAR.drag)); return v; }

  // Best possible speed along a line (friction circle, forward/backward pass). gs scales grip (AI skill).
  // startV: speed at s=0 (0 for a standing start). Returns speeds at every sample and the lap time.
  function ideal(ln, opt = {}) {
    const gs = opt.gs || 1, n = ln.n, ds = ln.ds, v = new Float64Array(n + 1), vmax = new Float64Array(n + 1);
    for (let i = 0; i <= n; i++) vmax[i] = cornerLimit(ln.k[i % n], ln.off[i % n], gs);
    v[0] = opt.startV != null ? Math.min(opt.startV, vmax[0]) : 0;
    for (let i = 0; i < n; i++) {
      const ii = i % n, g = gripOf(ln.off[ii], v[i]) * gs, lat = v[i] * v[i] * ln.k[ii];
      const avail = Math.sqrt(Math.max(0, g * g - lat * lat));
      const a = Math.min(drive(v[i]), avail) - dragA(v[i]) - extraA(ln.off[ii], v[i]);
      v[i + 1] = Math.min(vmax[i + 1], Math.sqrt(Math.max(0.25, v[i] * v[i] + 2 * a * ds)));
    }
    if (opt.loop) v[n] = Math.min(v[n], v[0] || v[n]);
    for (let i = n - 1; i >= 0; i--) {
      const ii = i % n, g = gripOf(ln.off[ii], v[i + 1]) * gs, lat = v[i + 1] * v[i + 1] * ln.k[ii];
      const avail = Math.sqrt(Math.max(0, g * g - lat * lat));
      const b = Math.min(CAR.brakeMax, avail) + dragA(v[i + 1]) + extraA(ln.off[ii], v[i + 1]);
      if (i > 0 || opt.loop) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * b * ds));
    }
    let t = 0;
    for (let i = 0; i < n; i++) t += 2 * ds / Math.max(0.5, v[i] + v[i + 1]);
    return { v, time: t };
  }
  // Rolling-lap speed profile (what a car can sustain lap after lap), used by AI drivers.
  function loopProfile(ln, gs) {
    let p = ideal(ln, { gs, startV: VTOP, loop: true });
    p = ideal(ln, { gs, startV: p.v[ln.n], loop: true });
    return p.v;
  }
  const profTime = (ln, v) => { let t = 0; for (let i = 0; i < ln.n; i++) t += 2 * ln.ds / Math.max(0.5, v[i] + v[i + 1]); return t; };
  // Grip scale that makes an AI driver lap this line in about `lap` seconds (flying lap).
  function gsForLap(ln, lap) {
    let lo = 0.35, hi = 1.0;
    if (profTime(ln, loopProfile(ln, hi)) >= lap) return hi;
    for (let k = 0; k < 22; k++) { const m = (lo + hi) / 2; if (profTime(ln, loopProfile(ln, m)) > lap) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }

  // Point on a line at distance s with offset d, interpolated between samples (no 1 m steps).
  function onLine(ln, s, d) {
    const n = ln.n, sl = ((s % ln.L) + ln.L) % ln.L, fi = sl / ln.ds, i = Math.min(n - 1, Math.floor(fi)), f = Math.min(1, fi - i), j = (i + 1) % n;
    let tx = ln.tx[i] + (ln.tx[j] - ln.tx[i]) * f, ty = ln.ty[i] + (ln.ty[j] - ln.ty[i]) * f; const l = DM.hypot(tx, ty) || 1; tx /= l; ty /= l;
    const bx = ln.x[i] + (ln.x[j] - ln.x[i]) * f, by = ln.y[i] + (ln.y[j] - ln.y[i]) * f;
    return { i, sl, tx, ty, k: ln.k[i] + (ln.k[j] - ln.k[i]) * f, x: bx - ty * d, y: by + tx * d };
  }
  // ---------- one car, one step ----------
  // st: 0 throttle, 1 braking, 2 holding, 3 sliding, 4 spun. Offset d from the line changes the path:
  // curvature k/(1 - k d) and distance (1 - k d) per metre of line.
  function newCar(ln, s0, d0) {
    return { ln, s: s0, v: 0, d: d0 || 0, vd: 0, st: 0, thr: 1, target: 0, spin: 0, spinYaw: 0, sliding: false, hint: -1,
      slides: 0, spins: 0, slideT: 0, grassT: 0, slideAt: [], spinAt: [], lastUse: 0, off: 0, px: 0, py: 0, h: 0, k: 0, i: 0,
      dTarget: null, latRate: 2.5, contact: 0 };
  }
  function stepCar(c, mods) {
    const ln = c.ln, P = onLine(ln, c.s, c.d), i = P.i, sl = P.sl;
    const k = P.k, denom = Math.max(0.35, 1 - k * c.d), keff = k / denom;
    c.px = P.x; c.py = P.y; c.i = i; c.k = keff;
    const r = trackDist(c.px, c.py, c.hint); c.hint = r.i;
    const off = r.d > W / 2 + KERB ? 1 : 0; c.off = off;
    const v = c.v, gF = mods ? mods.grip : 1, dF = mods ? mods.drag : 1;
    const g = gripOf(off, v) * gF, lat = v * v * keff, dem = Math.abs(lat), ov = dem / g;
    let aLong, use;
    if (c.spin > 0) {
      c.spin -= DT; c.spinYaw += DT * 7;
      aLong = -1.4 * g; use = 1.5; c.vd *= DM.exp(-3 * DT); c.sliding = true; c.slideT += DT;
      if (c.spin <= 0) { c.sliding = false; c.spinYaw = 0; }
    } else if (ov > 1 + SLIP_OK) {
      // Understeer: the car runs wide (which opens the radius) and the scrubbing tyres bleed speed.
      const ex = dem - g;
      c.vd += -Math.sign(keff) * ex * DT;
      c.vd = Math.max(-0.35 * v, Math.min(0.35 * v, c.vd));   // sideways drift comes from the car's own speed (slip angle under ~20°)
      aLong = -Math.min(1, (ov - 1) / 0.25) * 0.45 * g; use = ov;
      if (!c.sliding) { c.slides++; c.slideAt.push(sl); }
      c.sliding = true; c.slideT += DT;
      if (ov > SPIN_AT && !off) { c.spin = 2.2; c.spins++; c.spinAt.push(sl); }
    } else {
      c.sliding = false;
      const scrub = ov > 1 ? (ov - 1) / SLIP_OK * 0.1 * g : 0;   // a few % over: tyres just scrub
      const avail = Math.sqrt(Math.max(0, g * g - sq(Math.min(g, dem))));
      let cmd;
      if (c.st === 1) { cmd = -CAR.brakeMax; if (v <= c.target) c.st = 2; }
      if (c.st === 2) cmd = Math.max(-CAR.brakeMax, Math.min(drive(v), (c.target - v) * (c.kp || 3) + dragA(v) * dF));
      if (c.st === 0) cmd = drive(v) * c.thr - (1 - c.thr) * CAR.engBrake * Math.min(1, v / 25);
      if (mods && mods.vcap != null && v > mods.vcap) cmd = Math.min(cmd, Math.max(-CAR.brakeMax, (mods.vcap - v) * 4));   // traffic ahead
      const tyre = Math.max(-avail, Math.min(avail, cmd));
      aLong = tyre - scrub;
      use = Math.max(ov, DM.hypot(lat, tyre) / g);
      c.vd *= DM.exp(-5 * DT);
      if (c.dTarget != null) {             // deliberate move across the track (passing)
        const dd = c.dTarget - c.d, step = c.latRate * DT;
        c.d += Math.abs(dd) < step ? dd : Math.sign(dd) * step;
      } else {                             // drift back onto the line, faster when grip is spare
        const rec = Math.min(Math.abs(c.d), 9 * DT * Math.max(0.15, 1 - use));
        c.d -= Math.sign(c.d) * Math.max(0, rec);
      }
    }
    c.d = Math.max(-14, Math.min(14, c.d + c.vd * DT));
    { const kd = P.k * c.d; if (kd > 0.65) { c.d = 0.65 / P.k; c.vd = 0; } }   // inside a tight bend: stop short of its centre
    const aNet = aLong - dragA(v) * dF - extraA(off, v);
    if (off) c.grassT += DT;
    c.lastUse = use;
    c.h = DM.atan2(P.ty, P.tx) - Math.sign(keff || 1) * (c.spinYaw + Math.min(0.9, Math.abs(c.vd) * 0.08) * (c.sliding ? 1 : 0.4));
    const v2 = Math.max(c.spin > 0 ? 0.3 : 1, v + aNet * DT);
    if (mods && mods.hardCap != null) c.v = Math.min(v2, Math.max(0.3, mods.hardCap)); else c.v = v2;
    const ds = (v + c.v) * 0.5 * DT / denom;
    c.s += ds;
    return ds;
  }
  const stateOf = c => c.spin > 0 ? 4 : c.sliding ? 3 : c.st;
  function applyEvent(c, m) { if (m.type === 'brake') { c.st = 1; c.target = m.val / 3.6; } else if (m.type === 'throttle') { c.st = 0; c.thr = m.val / 100; } }

  // ---------- time trial: one standing-start lap ----------
  // markers: [{s, type:'brake'|'throttle', val}] (val km/h or %).
  function simulate(ln, markers, record, opt = {}) {
    const n = ln.n, L = ln.L, mk = markers.slice().sort((a, b) => a.s - b.s);
    const usage = new Float32Array(n), speed = new Float32Array(n), state = new Uint8Array(n);
    const frames = record ? [] : null;
    const c = newCar(ln, 0, 0); c.v = opt.startV || 0;
    let t = 0, mi = 0, step = 0;
    const splitS = opt.splits || [], splits = [];
    while (c.s < L && t < (opt.maxT || 240)) {
      while (mi < mk.length && mk[mi].s <= c.s) applyEvent(c, mk[mi++]);
      const s0 = c.s;
      stepCar(c, null);
      const i = c.i, st = stateOf(c);
      if (c.lastUse > usage[i]) usage[i] = c.lastUse;
      speed[i] = c.v; state[i] = st;
      if (record && (step & 1) === 0) frames.push(c.px, c.py, c.h, c.v, st, c.off);
      while (splits.length < splitS.length && c.s >= splitS[splits.length]) splits.push(t + DT * (splitS[splits.length] - s0) / Math.max(1e-9, c.s - s0));
      if (c.s >= L) { t += DT * (L - s0) / (c.s - s0); break; }
      t += DT; step++;
    }
    for (let i = 1; i < n; i++) if (speed[i] === 0) { speed[i] = speed[i - 1]; state[i] = state[i - 1]; }
    return { time: t, splits, dnf: c.s < L, usage, speed, state, frames, slides: c.slides, slideT: c.slideT, grassT: c.grassT, slideAt: c.slideAt, spins: c.spins, spinAt: c.spinAt };
  }

  // ---------- race: player plan vs AI drivers ----------
  // o = { line, marks, passes: [{s, side:'inside'|'outside', late, gap}], laps, ai: [{line, gs, name}], grid }
  function race(o) {
    const Lc = center.L, laps = o.laps || 3, cars = [];
    const gridPos = j => { const back = 7 + j * 9, li = ((Math.round((Lc - back) / center.ds)) % center.n + center.n) % center.n, side = j % 2 ? -3 : 3;
      return { x: center.x[li] - center.ty[li] * side, y: center.y[li] + center.tx[li] * side, back }; };
    const entrants = [{ kind: 'player', line: o.line, name: o.name || 'You' }, ...o.ai.map(a => ({ kind: 'ai', ...a }))];
    const order = o.grid != null ? o.grid : entrants.map((_, j) => j);     // grid slot per entrant
    entrants.forEach((e, j) => {
      const gp = gridPos(order[j]), ln = e.line;
      let best = 1e18, bi = 0; for (let q = 0; q < ln.n; q++) { const dd = sq(ln.x[q] - gp.x) + sq(ln.y[q] - gp.y); if (dd < best) { best = dd; bi = q; } }
      const s0 = bi * ln.ds - (bi * ln.ds > ln.L / 2 ? ln.L : 0);
      const d0 = (gp.x - ln.x[bi]) * -ln.ty[bi] + (gp.y - ln.y[bi]) * ln.tx[bi];
      const c = newCar(ln, s0, d0);
      Object.assign(c, { kind: e.kind, name: e.name, color: e.color, gs: e.gs || 1, cp: -gp.back, lapC: -1, cl: 0, done: false, finishT: 0, lapStart: 0, lapTimes: [], passMode: null, late: 0, pos: 0, blockedT: 0 });
      c.prof = e.kind === 'ai' ? loopProfile(ln, c.gs) : null;
      c.hint = trackDist(gp.x, gp.y, -1).i; c.chint = c.hint;
      cars.push(c);
    });
    const P = cars[0];
    // player events repeat every lap of the player's own line
    const evs = (o.marks || []).slice().sort((a, b) => a.s - b.s), passes = (o.passes || []).slice().sort((a, b) => a.s - b.s);
    let pLap = Math.floor(P.s / P.ln.L), ei = 0, pi = 0, pending = [];
    if (P.s < 0) { ei = evs.length; pi = passes.length; }
    const frames = cars.map(() => []), events = [];
    let t = 0, step = 0, finished = 0, prevOrder = null;
    const maxT = laps * 200;
    const progress = c => c.done ? 1e9 - c.finishT : c.cp;
    while (finished < cars.length && t < maxT) {
      // where is everyone along the centerline
      for (const c of cars) {
        const Q = onLine(c.ln, c.s, c.d), x = Q.x, y = Q.y;
        const r = lateral(x, y, c.chint); c.chint = r.i; c.lat = r.lat; c.qx = x; c.qy = y;
        const along = Math.max(-center.ds, Math.min(center.ds, (x - center.x[r.i]) * center.tx[r.i] + (y - center.y[r.i]) * center.ty[r.i]));
        const local = r.i * center.ds + along; let cp = c.lapC * Lc + local;
        if (cp - c.cp < -Lc / 2) { c.lapC++; cp += Lc; } else if (cp - c.cp > Lc / 2) { c.lapC--; cp -= Lc; }
        c.cp = cp;
      }
      for (const c of cars) {
        if (c.done) continue;
        // nearest car ahead on track
        let ahead = null, gap = 1e9;
        for (const b of cars) { if (b === c || b.done) continue; const gg = b.cp - c.cp; if (gg > 0 && gg < gap) { gap = gg; ahead = b; } }
        const mods = { grip: 1, drag: 1, vcap: null, hardCap: null };
        let overlap = false, rel = 0, relLat = 0;
        if (ahead) {
          // Where the car ahead is, measured across this car's own line at that point (not the centreline):
          // a racing line sweeps edge to edge, so two cars on the same line some metres apart have rel = 0.
          const ln = c.ln, j0 = c.i + Math.round(gap / ln.ds); let bd = 1e18, bj = j0;
          for (let o = -25; o <= 25; o++) { const j = ((j0 + o) % ln.n + ln.n) % ln.n, dd = sq(ln.x[j] - ahead.qx) + sq(ln.y[j] - ahead.qy); if (dd < bd) { bd = dd; bj = j; } }
          bj = ((bj % ln.n) + ln.n) % ln.n;
          rel = (ahead.qx - ln.x[bj]) * -ln.ty[bj] + (ahead.qy - ln.y[bj]) * ln.tx[bj];   // + = left of this car's line
          relLat = ln.lat[bj] + rel;                                                        // its place across the track
          const ld = Math.abs(rel - c.d);
          overlap = ld < 2.2;
          if (gap > 3 && gap < 35 && ld < 2.4) mods.drag = 1 - 0.38 * (1 - gap / 35);                     // slipstream
          if (gap < 20 && ld < 2.6 && Math.abs(c.k) > 1 / 150) mods.grip = 0.93;                          // dirty air in corners
          if (overlap && gap < 14) { mods.vcap = ahead.v + Math.max(0, gap - 5.5) * 1.3; if (gap < 4.9) mods.hardCap = ahead.v; }
        }
        // passing: pick a side with room and move across; return to the line once clear
        const room = W / 2 - 1.3;
        const wantPass = ahead && overlap && gap < 16 && (c.kind === 'ai' ? (c.prof[c.i] > ahead.v + 0.8 || c.v > ahead.v + 0.8) : c.v > ahead.v + 0.5);
        if (c.passMode && (!ahead || ahead !== c.passMode.target || gap > 40)) {
          if (!ahead || c.cp > c.passMode.target.cp + 7 || gap > 40) { c.passMode = null; c.dTarget = null; c.late = 0; }
        }
        if (ahead && overlap && gap < 14 && c.v >= (mods.vcap || 1e9) - 0.5) c.blockedT += DT; else c.blockedT = Math.max(0, c.blockedT - DT);
        if (!c.passMode && ahead && (wantPass || c.blockedT > 0.8)) {
          const kNow = Math.abs(c.ln.k[c.i]);
          if (kNow < 1 / 160 || (c.blockedT > 0.8 && kNow < 1 / 60)) {
            const left = room - relLat, right = relLat + room;   // space beside the car ahead
            const side = left >= right ? 1 : -1;
            if (Math.max(left, right) > 2.8) c.passMode = { target: ahead, side, gapW: 3.1 };
          }
        }
        if (c.passMode) {
          // aim beside where the car ahead is now, in this car's line frame; switch sides if this one closes
          const pm = c.passMode, here = c.ln.lat[c.i];
          if (pm.target === ahead) {
            if (pm.side > 0 ? room - relLat < 2.8 : relLat + room < 2.8) { if (Math.max(room - relLat, relLat + room) >= 2.8) pm.side = -pm.side; }
            pm.rel = rel;
          }
          const want = pm.rel != null ? pm.rel + pm.side * pm.gapW : pm.side * pm.gapW;
          c.dTarget = Math.max(-room, Math.min(room, here + want)) - here; c.latRate = 3;
          if (pm.target === ahead && Math.abs(c.d - rel) > 2.3) { mods.vcap = null; mods.hardCap = null; }
        }
        if (c.kind === 'ai') {
          // AI holds its rolling speed profile; traffic and dirty air pull it down
          // look a little ahead so braking starts on time
          const look = Math.min(c.ln.n - 1, Math.round(c.v * 0.35 / c.ln.ds));
          // its profile is for its own line; beside another car it's on an offset path, tighter on the inside
          let tgt = Infinity;
          for (let q = 0; q <= look; q += 2) {
            const j = (c.i + q) % c.ln.n, kj = c.ln.k[j], kOff = kj / Math.max(0.35, 1 - kj * c.d);
            tgt = Math.min(tgt, c.prof[j], Math.abs(c.d) > 0.3 ? cornerLimit(kOff, 0, c.gs) : Infinity);
          }
          tgt *= mods.grip < 1 ? 0.975 : 1;
          if (mods.vcap != null) tgt = Math.min(tgt, mods.vcap);
          c.st = 2; c.target = tgt; c.kp = 8; mods.vcap = null;
        }
        stepCar(c, mods);
        // player markers (repeat each lap), with overtake markers delaying the next brake point
        if (c === P) {
          const L = P.ln.L, lapNow = Math.floor(P.s / L);
          if (lapNow !== pLap) {            // crossing the line: finish last lap's markers first, then start over
            if (lapNow > pLap) while (ei < evs.length) applyEvent(P, evs[ei++]);
            pLap = lapNow; ei = 0; pi = 0;
          }
          const sl = P.s - lapNow * L;
          while (pi < passes.length && passes[pi].s <= sl) {
            const m = passes[pi++];
            if (ahead && gap < (m.gap || 30) && !(P.passMode && P.passMode.marker)) {
              // move to the inside (or outside) of the next real corner
              let kk = 0, bestK = 0;
              for (let q = 0; q < 250; q++) { const kq = P.ln.k[(P.i + q) % P.ln.n]; if (Math.abs(kq) > bestK) { bestK = Math.abs(kq); kk = kq; } }
              const insideSide = Math.sign(kk) || 1, side = m.side === 'outside' ? -insideSide : insideSide;
              P.passMode = { target: ahead, side, gapW: 3.2, marker: true };
              P.late = m.late || 0;
              events.push({ t, type: 'attack', a: P.name, b: ahead.name, turn: turnAt(c.cp % Lc + (c.cp < 0 ? Lc : 0)) });
            }
          }
          while (ei < evs.length && evs[ei].s <= sl) {
            const m = evs[ei++];
            if (m.type === 'brake' && P.passMode && P.late > 0) pending.push({ at: P.s + P.late, m });
            else applyEvent(P, m);
          }
          pending = pending.filter(p => { if (P.s >= p.at) { applyEvent(P, p.m); return false; } return true; });
        }
        // laps and finish, on centerline progress
        const lapsDone = Math.floor(Math.max(0, c.cp) / Lc);
        if (c.cp >= 0 && lapsDone > c.cl) {
          c.lapTimes.push(t - c.lapStart); c.lapStart = t; c.cl = lapsDone;
          if (lapsDone >= laps) { c.done = true; c.finishT = t; finished++; }
        }
      }
      // overtakes
      const ord = cars.slice().sort((a, b) => progress(b) - progress(a));
      ord.forEach((c, j) => c.pos = j + 1);
      if (prevOrder && t > 2) for (let j = 0; j < ord.length; j++) {
        const was = prevOrder.indexOf(ord[j]);
        if (was > j && !ord[j].done) { const lost = ord[j + 1]; if (lost && prevOrder.indexOf(lost) < was) events.push({ t, type: 'pass', a: ord[j].name, b: lost.name, turn: turnAt(((ord[j].cp % Lc) + Lc) % Lc), lap: Math.max(1, ord[j].cl + 1) }); }
      }
      prevOrder = ord;
      if ((step & 1) === 0) cars.forEach((c, j) => frames[j].push(c.px, c.py, c.h, c.v, stateOf(c), c.off, c.cp, c.pos, c.done ? 1 : 0));
      t += DT; step++;
    }
    return {
      t, laps, Lc, frames,
      cars: cars.map(c => ({ kind: c.kind, name: c.name, color: c.color, finishT: c.done ? c.finishT : null, lapTimes: c.lapTimes, pos: c.pos, slides: c.slides, spins: c.spins, grassT: c.grassT })),
      events: events.filter((e, j, a) => !(e.type === 'pass' && a.slice(Math.max(0, j - 6), j).some(p => p.type === 'pass' && p.a === e.b && p.b === e.a && e.t - p.t < 1.5)))
    };
  }

  // Nearest line index to a point (for tapping / dragging markers).
  function nearestOnLine(ln, px, py) {
    let best = 1e18, bi = 0;
    for (let i = 0; i < ln.n; i++) { const d = sq(ln.x[i] - px) + sq(ln.y[i] - py); if (d < best) { best = d; bi = i; } }
    return { i: bi, d: Math.sqrt(best), s: bi * ln.ds };
  }
  // ---------- line optimiser (daily pro lines) ----------
  // On the current track and car: move each handle across the track with shrinking steps, then random-search
  // (across, and along the track between its neighbours), minimising the ideal lap while keeping the car on the
  // track. ~2 s for 4000 iterations in Node.
  function optimizeLine(plan, iters = 4000, seed = 11) {
    const lim = W / 2 - 1;
    const score = p => { const ln = planLine(p); let pen = 0; for (let i = 0; i < ln.n; i++) if (ln.cd[i] > lim) pen += ln.cd[i] - lim; return ideal(ln).time + pen * 0.5; };
    // stay on the grid the daily data stores (0.5 m along, 0.25 m across, within 63 m of the default spot)
    const quant = p => { let prev = -HANDLE_GAP;
      return clampPlan(p.map((q, j) => { const H = api.handles[j].s, d = Math.max(-63, Math.min(63, Math.ceil((Math.max(q[0], prev + HANDLE_GAP) - H) * 2) / 2));
        prev = j ? H + d : 0; return [prev, Math.round(q[1] * 4) / 4]; })); };
    plan = quant(plan);
    let best = score(plan);
    for (const st of [4, 2, 1, 0.5]) for (let pass = 0; pass < 2; pass++) {
      let imp = false;
      for (let k = 0; k < plan.length; k++) for (const sg of [1, -1]) for (;;) {
        const c = plan.map(p => p.slice()); c[k][1] += st * sg; const cc = quant(c);
        if (cc[k][1] === plan[k][1]) break;
        const s = score(cc); if (s < best - 1e-5) { best = s; plan = cc; imp = true; } else break;
      }
      if (!imp) break;
    }
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let it = 0; it < iters; it++) {
      const c = plan.map(p => p.slice()), k = it % 5 === 0 ? 0 : Math.floor(rnd() * c.length);
      const sc = it < iters * 0.45 ? 3 : it < iters * 0.78 ? 1.2 : 0.5;
      if (k && rnd() < 0.4) {          // slide the handle along the track, staying between its neighbours
        const lo = c[k - 1][0] + HANDLE_GAP, hi = (k + 1 < c.length ? c[k + 1][0] : center.L) - HANDLE_GAP;
        c[k][0] = Math.round(Math.max(lo, Math.min(hi, c[k][0] + (rnd() - 0.5) * sc * 6)) * 2) / 2;
      } else c[k][1] += (rnd() - 0.5) * sc * 2;
      const cc = quant(c), s = score(cc); if (s < best) { best = s; plan = cc; }
    }
    return plan;
  }
  // A daily pro line is stored compactly: "2" (format), then URL-safe base64 of [candidate try, checksum of the
  // track's handles, number of line handles, then per line handle: distance along the track from its default spot
  // in 0.5 m steps (up to 63 m), and offset across the track in 0.25 m steps].
  // Data in the old format (offsets from the track's own handles, no "2") or for a different track or handle
  // set is ignored, and the line is worked out again.
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const ptsSum = pts => { let s = 0; for (const p of pts) s = (s * 31 + p[0] * 7 + p[1]) % 251; return s; };
  function dailyEncode(t, plan) {
    const b = [Math.min(255, t.try), ptsSum(t.pts), plan.length], i8 = v => (Math.max(-127, Math.min(127, Math.round(v))) + 256) & 255;
    planToLine(plan).forEach(q => b.push(i8(q[0] * 2), i8(q[1] * 4)));
    let s = '2'; for (let i = 0; i < b.length; i += 3) { const v = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0), q = Math.min(4, b.length - i + 1); for (let j = 0; j < q; j++) s += B64[(v >> (18 - 6 * j)) & 63]; }
    return s;
  }
  function dailyBytes(s) {
    if (typeof s !== 'string' || s[0] !== '2') return null;
    const b = []; let v = 0, bits = 0;
    for (const ch of s.slice(1)) { const d = B64.indexOf(ch); if (d < 0) return null; v = (v << 6) | d; bits += 6; if (bits >= 8) { bits -= 8; b.push((v >> bits) & 255); } }
    return b;
  }
  const dailyHint = s => { const b = dailyBytes(s); return b && b[0] < 255 ? b[0] : undefined; };
  // The stored line (t.line for setTrack), or null.
  function dailyDecode(t, s) {
    const b = dailyBytes(s);
    if (!b || b[1] !== ptsSum(t.pts) || b.length !== 3 + 2 * b[2]) return null;
    const v = i => (b[i] > 127 ? b[i] - 256 : b[i]), out = [];
    for (let j = 0; j < b[2]; j++) out.push([v(3 + 2 * j) / 2, v(4 + 2 * j) / 4]);
    return out;
  }

  function setDT(v) { DT = v; }

  Object.assign(api, { cornerHandles, defaultPlan, linePlan, planToLine, clampPlan, planLine, planXY, planDrag, planFromPoints, okPlan, handleName, centerAt, snapStart, onLine, gsForLap, setDT, setCar, setAero, setTrack, topSpeed, cornerLimit, gripOf, buildLine, ideal, loopProfile, simulate, race,
    defaultCtrl, nearestOnLine, trackDist, lateral, turnAt, sampleClosed, sectorS, dailyTrack, optimizeLine, dailyEncode, dailyDecode, dailyHint });
  setTrack('ardena');
  return api;
})();
if (typeof module !== 'undefined') module.exports = CORE;
