// Racing Line Lab physics core: tracks, cars, splines, friction-circle model, time trial and race simulation.
const CORE = (() => {
  const G = 9.81;
  const SLIP_OK = 0.03;    // default peak-slip band: up to 3% over the limit = tyres at peak slip, not a slide (per car: CAR.slip)
  const SLIDE_MU = 0.8;    // default grip a sliding tyre keeps, 80% of its peak (per car: CAR.smu)
  const SLIDE_FADE = 0.15; // grip fades from peak to the sliding level over the next 15% past the band
  const RUNOFF = 10;       // how fast grass and gravel soak up a car's outward drift (1/s)
  const DRIFT_MAX = 30;    // furthest a car can end up from its line, m (well onto the run-off)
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
    gt:      { name: 'GT3',       mu: 1.25, pm: 260, aMax: 9.5,  drag: 0.0011,  roll: 0.15, brakeMax: 26,  engBrake: 1.5, df: 0.00245, slip: 0.05, smu: 0.85, color: '#ffd400', len: 4.7, wid: 1.95 },
    formula: { name: 'Formula',   mu: 1.45, pm: 400, aMax: 11.5, drag: 0.0013,  roll: 0.12, brakeMax: 60,  engBrake: 2.5, df: 0.0052,  slip: 0.03, smu: 0.8,  color: '#ff5a1f', len: 4.9, wid: 1.85 },
    hatch:   { name: 'Hot hatch', mu: 1.0,  pm: 120, aMax: 6.5,  drag: 0.00085, roll: 0.2,  brakeMax: 10.5, engBrake: 1.2, df: 0.0003,  slip: 0.07, smu: 0.85, color: '#3aa0ff', len: 4.1, wid: 1.8 }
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
    ardena: { name: 'Ardena Circuit', blurb: 'Technical: hairpin, esses and a long back section', width: 14, pro: [[78.69,367.7],[179.2,368.6],[319.7,367.5],[390.6,333],[418.2,275.7],[405.1,215.6],[363.3,184],[307.8,192],[239.7,232.2],[188.7,216.9],[180.1,175.7],[202.8,135.5],[257.1,107.1],[359.7,89.6],[399.2,49.1],[358.2,11.9],[244.7,17.2],[132.6,24.5],[74.5,48.9],[48.4,86.6],[58,135.9],[106.2,193],[98.9,248.2],[51,301.2],[47.2,341.2]],
      pts: [
      [80, 362], [200, 368], [320, 362], [392, 340], [414, 282], [402, 210], [350, 176],
      [298, 196], [248, 236], [196, 226], [176, 170], [218, 120], [300, 104], [376, 84],
      [404, 42], [352, 16], [250, 20], [150, 28], [82, 40], [42, 88], [62, 150],
      [112, 192], [102, 252], [52, 290], [40, 336]] },
    coast: { name: 'Coastline GP', blurb: 'Fast: sweepers and long straights', width: 14, pro: [[79.63,330.81],[195.6,341.4],[380.1,335.3],[466.1,304.1],[506.6,250.3],[509.5,189.2],[479.2,139.7],[426.3,113.6],[359,120],[287.6,155.2],[227.7,158.1],[186.8,138],[160.4,110.6],[119.4,71.3],[69.1,71.9],[32.8,125.9],[34.1,204],[37.1,266.9]],
      pts: [
      [80, 330], [220, 338], [360, 332], [460, 312], [512, 252], [508, 180], [470, 128], [408, 106], [348, 120],
      [300, 156], [240, 166], [188, 144], [158, 100], [112, 62], [56, 74], [28, 134], [40, 204], [32, 268]] },
    kestrel: { name: 'Kestrel Street', blurb: 'Tight: 90-degree corners and a chicane', width: 13, pro: [[70.54,298.51],[189.2,308.1],[290.8,303.8],[329,281.5],[343.4,253],[339.8,223.2],[313.4,199.9],[262.2,189.8],[234.2,164.8],[234.1,128.5],[272.6,95.1],[344,87],[371.6,69.5],[374.6,48.2],[342,19.4],[220,17.7],[124.1,19.1],[76.8,34.4],[48.4,66.1],[43.3,109.5],[66.8,145.5],[100.9,164.3],[112.3,186.3],[98.9,216.3],[61.3,243.5],[49.4,270.5]],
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

  const api = { DM, G, SLIP_OK, SLIDE_MU, SLIDE_FADE, SPIN_AT, KERB, GRASS, DS, VTOP, CARS, AERO, TRACKS, CAR };
  let center = null, W = 14, trackId = null, TRACK = null, curT = null;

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
  // seed (optional, a 32-bit integer) replaces the public per-day seed. The leaderboard server derives it from a secret
  // (tools/daily-seed.js: HMAC of the secret and the day number), so tomorrow's track can't be generated in advance.
  // Without it the track comes from the day number alone, as the built-in offline daily always has.
  function dailyTrack(n, hint, seed) {
    const base = seed == null ? Math.imul(n, 0x9E3779B1) : seed | 0;
    const seedOf = k => base ^ Math.imul(k + 1, 0x85EBCA77);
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
    curT = t;
    TRACK = t.pts; W = t.width || 14;
    center = sampleClosed(TRACK, DS);
    api.center = center; api.W = W; api.TRACK = TRACK; api.trackId = trackId; api.trackName = t.name || 'Custom';
    api.turns = findTurns(center);
    api.pro = (t.pro || TRACK).map(p => p.slice());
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
    // opt.band: corner this far over the limit (within the car's peak band), paying the tyres' scrub as in a lap
    const band = opt.band || 0, scr = band ? (lat, g) => (lat > g ? (lat / g - 1) / CAR.slip * 0.1 * g : 0) : () => 0;
    for (let i = 0; i <= n; i++) vmax[i] = cornerLimit(ln.k[i % n], ln.off[i % n], gs * (1 + band));
    v[0] = opt.startV != null ? Math.min(opt.startV, vmax[0]) : 0;
    for (let i = 0; i < n; i++) {
      const ii = i % n, g = gripOf(ln.off[ii], v[i]) * gs, lat = v[i] * v[i] * ln.k[ii];
      const avail = Math.sqrt(Math.max(0, g * g - sq(Math.min(g, Math.abs(lat)))));
      const a = Math.min(drive(v[i]), avail) - dragA(v[i]) - extraA(ln.off[ii], v[i]) - scr(Math.abs(lat), g);
      v[i + 1] = Math.min(vmax[i + 1], Math.sqrt(Math.max(0.25, v[i] * v[i] + 2 * a * ds)));
    }
    if (opt.loop) v[n] = Math.min(v[n], v[0] || v[n]);
    for (let i = n - 1; i >= 0; i--) {
      const ii = i % n, g = gripOf(ln.off[ii], v[i + 1]) * gs, lat = v[i + 1] * v[i + 1] * ln.k[ii];
      const avail = Math.sqrt(Math.max(0, g * g - sq(Math.min(g, Math.abs(lat)))));
      const b = Math.min(CAR.brakeMax, avail) + dragA(v[i + 1]) + extraA(ln.off[ii], v[i + 1]) + scr(Math.abs(lat), g);
      if (i > 0 || opt.loop) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * b * ds));
    }
    let t = 0;
    for (let i = 0; i < n; i++) t += 2 * ds / Math.max(0.5, v[i] + v[i + 1]);
    return { v, time: t };
  }
  // Potential: the best a perfect driver could do on this line, using up to the car's peak band (cornering a little over
  // the limit costs scrub, so the best level varies by line: try a few, keep the fastest).
  function potential(ln) {
    let best = ideal(ln);
    for (const f of [0.25, 0.5, 0.75, 1]) { const r = ideal(ln, { band: CAR.slip * f }); if (r.time < best.time) best = r; }
    return best;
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
    return { ln, s: s0, v: 0, d: d0 || 0, vd: 0, st: 0, thr: 1, target: 0, spin: 0, spinYaw: 0, slipA: 0, sliding: false, rejoin: false, hint: -1,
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
    let aLong, use; const spun = c.spin > 0;
    if (spun) {
      // Spinning: no grip left to follow the bend, so relative to it the car keeps going the way it was travelling
      // (drifting outward at v²k) while the tyres scrub at sliding grip.
      // drawn only: two turns that slow to a stop, ending pointing the way it started, so the car doesn't snap round
      c.spin -= DT; { const f = Math.max(0, c.spin) / 2.2; c.spinYaw = 4 * DM.PI * (1 - f * f); }
      aLong = -CAR.smu * g; use = 1.5; c.vd += -Math.sign(keff) * dem * DT; c.vd = Math.max(-v, Math.min(v, c.vd));
      c.sliding = true; c.slideT += DT;
      if (c.spin <= 0) { c.sliding = false; c.spinYaw = 0; }
    }
    // Past its peak a tyre slides, and a sliding tyre grips less. Each car has its own peak band (CAR.slip: Formula 3%,
    // GT3 5%, hatch 7%: slicks with downforce peak sharply, road tyres gently) and keeps CAR.smu of its grip in a full
    // slide, reached 15% past the band. Once sliding, the car only regrips when the bend asks for less than that lower
    // grip, so it slides on past where it would have turned.
    const SO = CAR.slip, gS = g * (1 - (1 - CAR.smu) * Math.min(1, Math.max(0, (ov - 1 - SO) / SLIDE_FADE)));
    const sticky = c.sliding && !spun && dem > gS;
    if (spun) { /* handled above */ }
    else if (ov > 1 + SO || sticky) {
      // A sliding tyre pushes against its slip: most of its grip still turns the car and the rest slows it, more the
      // further over the limit (slip angle from about 9° to 30°). The plan's brake and throttle still act, sharing that
      // grip: braking slows harder but turns less; throttle pushes the car wider.
      const sinA = Math.max(0.15, Math.min(0.5, 0.15 + (ov - 1)));
      c.slipA = DM.atan(sinA / Math.sqrt(1 - sinA * sinA));
      let latG = gS * Math.sqrt(1 - sinA * sinA), aS = -gS * sinA;
      if (c.st === 1) { latG = gS * 0.6; aS = -Math.min(CAR.brakeMax, gS * 0.8); if (v <= c.target) c.st = 2; }
      else if (c.st === 0 && c.thr > 0.3) { latG *= 1 - 0.3 * c.thr; aS += Math.min(drive(v) * c.thr, gS * 0.3); }
      // whatever cornering force the tyres can't give pushes the car outward: it runs wide, past the apex
      let ex = Math.max(0, dem - latG);
      if (c.dTarget == null) {
        // The tyres' scrubbing force points against the whole slip, sideways drift included: an outward drift takes
        // part of it (holding the car in) and the car scrubs that much less speed.
        const out = c.vd * keff < 0 ? Math.abs(c.vd) : 0;
        if (out > 0) { const fr = -aS, fl = out / DM.hypot(sinA * v, out); ex -= fr * fl; aS = -fr * Math.sqrt(1 - fl * fl) + (aS + fr); }
      }
      c.vd += -Math.sign(keff) * ex * DT;
      c.vd = Math.max(-0.7 * v, Math.min(0.7 * v, c.vd));   // sideways drift comes from the car's own speed
      aLong = aS; use = ov;
      if (!c.sliding) { c.slides++; c.slideAt.push(sl); }
      c.sliding = true; c.slideT += DT;
      if (ov > SPIN_AT && !off) { c.spin = 2.2; c.spins++; c.spinAt.push(sl); }
    } else {
      c.sliding = false;
      const scrub = ov > 1 ? (ov - 1) / SO * 0.1 * g : 0;   // within the band: tyres just scrub
      let cmd;
      if (c.st === 1) { cmd = -CAR.brakeMax; if (v <= c.target) c.st = 2; }
      if (c.st === 2) cmd = Math.max(-CAR.brakeMax, Math.min(drive(v), (c.target - v) * (c.kp || 3) + dragA(v) * dF));
      if (c.st === 0) cmd = drive(v) * c.thr - (1 - c.thr) * CAR.engBrake * Math.min(1, v / 25);
      if (mods && mods.vcap != null && v > mods.vcap) cmd = Math.min(cmd, Math.max(-CAR.brakeMax, (mods.vcap - v) * 4));   // traffic ahead
      // Back to the line after running wide: the car's sideways speed is real momentum. The tyres stop the outward drift,
      // steer back and ease off to arrive on the line, as fast as the grip allows (full push, then full sideways braking
      // timed to arrive with no overshoot). It uses only the grip cornering and the engine leave unused, with a small
      // minimum so it always comes back (more on the run-off, where the driver just heads back).
      let aC = 0, aLat = 0;
      const back = c.dTarget == null && (Math.abs(c.d) > 1e-3 || Math.abs(c.vd) > 1e-3);
      if (back) {
        const free = Math.max(0, Math.sqrt(Math.max(0, g * g - cmd * cmd)) - dem);
        const cap = Math.max(off ? 0.3 * g : 0.1 * g, Math.min(free, Math.max(0, g - dem)));
        const vt = -Math.sign(c.d) * Math.sqrt(2 * cap * Math.abs(c.d));
        aLat = Math.max(-cap, Math.min(cap, (vt - c.vd) / DT));
        aC = Math.abs(aLat);
      }
      const avail = Math.sqrt(Math.max(0, g * g - sq(Math.min(g, dem + aC))));
      const tyre = Math.max(-avail, Math.min(avail, cmd));
      aLong = tyre - scrub;
      use = Math.max(ov, DM.hypot(lat, tyre) / g);
      // (the steer-back isn't counted in use: the trace shows the grip the plan asks for, not the automatic correction)
      if (c.dTarget != null) {             // deliberate move across the track (passing)
        c.vd *= DM.exp(-2 * DT);
        const dd = c.dTarget - c.d, step = c.latRate * DT;
        c.d += Math.abs(dd) < step ? dd : Math.sign(dd) * step;
      } else if (back) {
        c.vd += aLat * DT;
        if (Math.abs(c.d) < 0.02 && Math.abs(c.vd) < 0.05) { c.d = 0; c.vd = 0; }
      }
    }
    const dBefore = c.d;
    c.d = Math.max(-DRIFT_MAX, Math.min(DRIFT_MAX, c.d + c.vd * DT));
    // grass and gravel soak up an outward drift progressively, so a car that runs off slows its sideways run instead of
    // meeting a wall; the outer limit is a last resort
    if (off && c.d * c.vd > 0 && !spun) c.vd *= DM.exp(-RUNOFF * DT);
    if (Math.abs(c.d) >= DRIFT_MAX && c.d * c.vd > 0) c.vd = 0;
    { const kd = P.k * c.d; if (kd > 0.65) { c.d = 0.65 / P.k; c.vd = 0; } }   // inside a tight bend: stop short of its centre
    // (the inside-of-bend stop can move d in one step; keep the drawn angle short of sideways)
    const vdMove = Math.max(-0.95 * v, Math.min(0.95 * v, (c.d - dBefore) / DT));
    const aNet = aLong - dragA(v) * dF - extraA(off, v);
    if (off) c.grassT += DT;
    // rejoining (shown on the plan, no effect on the car): after a spin or a trip past the kerb, until back on the line
    if (off || c.spin > 0) c.rejoin = true; else if (c.rejoin && !c.sliding && Math.abs(c.d) < 0.3) c.rejoin = false;
    c.lastUse = use;
    // Where the car points (drawn only): the way it is travelling, sideways drift included, so a car heading back to the
    // line turns toward it. A sliding car's nose points into the bend by its slip angle; a spinning car turns round.
    c.h = DM.atan2(P.ty, P.tx) + DM.atan2(vdMove, Math.sqrt(Math.max(1e-6, v * v - vdMove * vdMove)))
      + (spun ? -Math.sign(keff || 1) * c.spinYaw : c.sliding ? Math.sign(keff || 1) * c.slipA : 0);
    const v2 = Math.max(c.spin > 0 ? 0.3 : 1, v + aNet * DT);
    if (mods && mods.hardCap != null) c.v = Math.min(v2, Math.max(0.3, mods.hardCap)); else c.v = v2;
    // a spinning car slides straight on: the scrub slows its whole motion, sideways part included
    if (spun && v > 0.3) c.vd *= c.v / v;
    // the car's speed is its whole speed: sideways drift comes out of it, so running wide costs progress along the line
    const vm = (v + c.v) * 0.5, ds = Math.sqrt(Math.max(0, vm * vm - c.vd * c.vd)) * DT / denom;
    c.s += ds;
    return ds;
  }
  const stateOf = c => c.spin > 0 ? 4 : c.sliding ? 3 : c.st;
  function applyEvent(c, m) { if (m.type === 'brake') { c.st = 1; c.target = m.val / 3.6; } else if (m.type === 'throttle') { c.st = 0; c.thr = m.val / 100; } }

  // ---------- time trial: one standing-start lap ----------
  // markers: [{s, type:'brake'|'throttle', val}] (val km/h or %).
  function simulate(ln, markers, record, opt = {}) {
    const n = ln.n, L = ln.L, mk = markers.slice().sort((a, b) => a.s - b.s);
    const usage = new Float32Array(n), speed = new Float32Array(n), state = new Uint8Array(n), rejoin = new Uint8Array(n);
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
      speed[i] = c.v; state[i] = st; rejoin[i] = c.rejoin && st < 3 ? 1 : 0;
      if (record && (step & 1) === 0) frames.push(c.px, c.py, c.h, c.v, st, c.off);
      while (splits.length < splitS.length && c.s >= splitS[splits.length]) splits.push(t + DT * (splitS[splits.length] - s0) / Math.max(1e-9, c.s - s0));
      if (c.s >= L) { t += DT * (L - s0) / (c.s - s0); break; }
      t += DT; step++;
    }
    for (let i = 1; i < n; i++) if (speed[i] === 0) { speed[i] = speed[i - 1]; state[i] = state[i - 1]; rejoin[i] = rejoin[i - 1]; }
    // limits: track limits. The planned line leaves the track somewhere (past the kerbs), so the lap doesn't count.
    // A car that only slides wide onto the grass is fine: the lost grip already costs it time.
    return { time: t, splits, dnf: c.s < L, limits: ln.offCount > 0, usage, speed, state, rejoin, frames, slides: c.slides, slideT: c.slideT, grassT: c.grassT, slideAt: c.slideAt, spins: c.spins, spinAt: c.spinAt };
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
  // On the current track and car: slide each handle across the track with shrinking steps, then random-search,
  // minimising the ideal lap while keeping the car on the track. ~16 s for 4000 iterations in Node.
  function optimizeLine(ctrl, iters = 4000, seed = 11) {
    const lim = W / 2 - 1;
    const score = c => { const ln = buildLine(c); let pen = 0; for (let i = 0; i < ln.n; i++) if (ln.cd[i] > lim) pen += ln.cd[i] - lim; return ideal(ln).time + pen * 0.5; };
    ctrl = ctrl.map(p => p.slice()); ctrl[0] = snapStart(ctrl[0]);
    let best = score(ctrl);
    const nrm = ctrl.map(p => { const i = lateral(p[0], p[1], -1).i; return [-center.ty[i], center.tx[i]]; });
    for (const st of [4, 2, 1, 0.5]) for (let pass = 0; pass < 2; pass++) {
      let imp = false;
      for (let k = 0; k < ctrl.length; k++) for (const sg of [1, -1]) for (;;) {
        const c = ctrl.map(p => p.slice()); c[k] = [c[k][0] + nrm[k][0] * st * sg, c[k][1] + nrm[k][1] * st * sg]; if (k === 0) c[0] = snapStart(c[0]);
        const s = score(c); if (s < best - 1e-5) { best = s; ctrl = c; imp = true; } else break;
      }
      if (!imp) break;
    }
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let it = 0; it < iters; it++) {
      const c = ctrl.map(p => p.slice()), k = it % 5 === 0 ? 0 : Math.floor(rnd() * c.length);
      const sc = it < iters * 0.45 ? 3 : it < iters * 0.78 ? 1.2 : 0.5;
      c[k] = [c[k][0] + (rnd() - 0.5) * sc * 2, c[k][1] + (rnd() - 0.5) * sc * 2]; if (k === 0) c[0] = snapStart(c[0]);
      const s = score(c); if (s < best) { best = s; ctrl = c; }
    }
    return ctrl;
  }
  // A daily pro line is stored compactly: [candidate try, checksum of the track's handles, then each handle's
  // offset from the track handle in 0.25 m steps], as URL-safe base64. The checksum catches data made for a
  // different generator, which is then ignored and the line worked out again.
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const ptsSum = pts => { let s = 0; for (const p of pts) s = (s * 31 + p[0] * 7 + p[1]) % 251; return s; };
  function dailyEncode(t, pro) {
    const b = [Math.min(255, t.try), ptsSum(t.pts)];
    pro.forEach((p, i) => { for (const a of [0, 1]) b.push((Math.max(-127, Math.min(127, Math.round((p[a] - t.pts[i][a]) * 4))) + 256) & 255); });
    let s = ''; for (let i = 0; i < b.length; i += 3) { const v = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0), q = Math.min(4, b.length - i + 1); for (let j = 0; j < q; j++) s += B64[(v >> (18 - 6 * j)) & 63]; }
    return s;
  }
  function dailyBytes(s) {
    const b = []; let v = 0, bits = 0;
    for (const ch of s) { const d = B64.indexOf(ch); if (d < 0) return null; v = (v << 6) | d; bits += 6; if (bits >= 8) { bits -= 8; b.push((v >> bits) & 255); } }
    return b;
  }
  const dailyHint = s => { const b = s && dailyBytes(s); return b && b[0] < 255 ? b[0] : undefined; };
  function dailyDecode(t, s) {
    const b = s && dailyBytes(s);
    if (!b || b[1] !== ptsSum(t.pts) || b.length !== 2 + t.pts.length * 2) return null;
    return t.pts.map((p, i) => { const g = j => { const v = b[2 + i * 2 + j]; return (v > 127 ? v - 256 : v) / 4; }; return [p[0] + g(0), p[1] + g(1)]; });
  }

  function setDT(v) { DT = v; }

  // ---------- plans and challenge codes ----------
  // Shared by the game and the leaderboard server, so a posted plan is decoded, clamped and scored exactly as it was
  // played. A plan is { ctrl: [[x, y], ...] (one handle per track point), marks: [...] }. Its code form { d, m } keeps each
  // handle as an offset from its track point rounded to 0.5 m, and each marker rounded (position to 5 decimals of the
  // lap, values to whole numbers). canonPlan() is the plan a code gives back; the game drives that one, so the lap you
  // watch is the lap your code (and the leaderboard) produces.
  const okPts = (a, n) => Array.isArray(a) && a.length === n && a.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite));
  function cleanMarks(a) {
    if (!Array.isArray(a)) return [];
    return a.filter(m => m && typeof m.u === 'number' && m.u >= 0 && m.u <= 1 && ['corner', 'thr', 'pass'].includes(m.type)).map(m => ({
      id: m.id ? String(m.id).slice(0, 12) : '', type: m.type, u: m.u,
      v: Math.max(20, Math.min(300, +m.v || 80)), len: Math.max(0, Math.min(250, +m.len || 40)), val: Math.max(10, Math.min(100, +m.val || 60)),
      side: m.side === 'outside' ? 'outside' : 'inside', late: Math.max(0, Math.min(30, +m.late || 0)), gap: Math.max(10, Math.min(50, +m.gap || 30)) }));
  }
  // markers to the brake/throttle events simulate() takes
  function expand(marks, L) {
    const ev = [];
    for (const m of marks) {
      const s = m.u * L;
      if (m.type === 'corner') { ev.push({ s, type: 'brake', val: m.v }); ev.push({ s: Math.min(L - 0.01, s + m.len), type: 'throttle', val: 100 }); }
      else if (m.type === 'thr') ev.push({ s, type: 'throttle', val: m.val });
    }
    return ev;
  }
  const passesOf = (marks, L) => marks.filter(m => m.type === 'pass').map(m => ({ s: m.u * L, side: m.side, late: m.late, gap: m.gap }));
  const trackOf = t => typeof t === 'object' ? t : TRACKS[t];
  // run fn with track t set, then put the previous track back (skipped when t is already the current track)
  function withTrack(t, fn) {
    const T = trackOf(t);
    if (!T) throw new Error('unknown track');
    if (T === curT) return fn();
    const prevId = trackId, prevT = curT;
    setTrack(t);
    try { return fn(); } finally { setTrack(prevId === 'custom' ? prevT : prevId); }
  }
  function encodePlan(t, plan) {
    const base = trackOf(t).pts;
    const d = plan.ctrl.map((q, i) => [Math.round((q[0] - base[i][0]) * 2) / 2, Math.round((q[1] - base[i][1]) * 2) / 2]);
    const m = plan.marks.map(k => k.type === 'corner' ? ['c', +k.u.toFixed(5), Math.round(k.v), Math.round(k.len)]
      : k.type === 'thr' ? ['t', +k.u.toFixed(5), Math.round(k.val)] : ['p', +k.u.toFixed(5), k.side === 'outside' ? 1 : 0, Math.round(k.late), Math.round(k.gap)]);
    return { d, m };
  }
  // null if the line is damaged; markers are clamped like cleanMarks, 80 at most
  function decodePlan(t, d, m) {
    const base = trackOf(t).pts;
    if (!okPts(d, base.length)) return null;
    const ctrl = d.map((q, i) => [base[i][0] + Math.max(-150, Math.min(150, q[0])), base[i][1] + Math.max(-150, Math.min(150, q[1]))]);
    withTrack(t, () => { ctrl[0] = snapStart(ctrl[0]); });
    const marks = cleanMarks((Array.isArray(m) ? m : []).slice(0, 80).map(k => Array.isArray(k) ? (k[0] === 'c' ? { type: 'corner', u: +k[1], v: +k[2], len: +k[3] }
      : k[0] === 't' ? { type: 'thr', u: +k[1], val: +k[2] } : { type: 'pass', u: +k[1], side: k[2] ? 'outside' : 'inside', late: +k[3], gap: +k[4] }) : null));
    return { ctrl, marks };
  }
  function canonPlan(t, plan) { const c = encodePlan(t, plan); return decodePlan(t, c.d, c.m); }
  // The official time-trial result of a plan, as the game's Run lap computes it. Track, car and downforce are put back.
  function scorePlan(t, car, aero, plan) {
    const pc = carId, pa = aeroId;
    return withTrack(t, () => {
      setCar(car); setAero(aero);
      try {
        const ln = buildLine(plan.ctrl), r = simulate(ln, expand(plan.marks, ln.L), false, { splits: sectorS(ln) });
        return { time: r.time, splits: r.splits, spins: r.spins, dnf: r.dnf, limits: r.limits };
      } finally { setCar(pc); setAero(pa); }
    });
  }

  Object.assign(api, { snapStart, onLine, gsForLap, setDT, setCar, setAero, setTrack, topSpeed, cornerLimit, gripOf, buildLine, ideal, potential, loopProfile, simulate, race,
    defaultCtrl, nearestOnLine, trackDist, lateral, turnAt, sampleClosed, sectorS, dailyTrack, optimizeLine, dailyEncode, dailyDecode, dailyHint,
    okPts, cleanMarks, expand, passesOf, encodePlan, decodePlan, canonPlan, scorePlan });
  setTrack('ardena');
  return api;
})();
if (typeof module !== 'undefined') module.exports = CORE;
