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
    ardena: { name: 'Ardena Circuit', blurb: 'Technical: hairpin, esses and a long back section', width: 14, pro: [[78.92,365.41],[173.2,368.4],[329.8,366],[390,333.5],[413.9,283.2],[399.9,214.9],[359.7,182.5],[318.3,189],[234.8,233.3],[193.9,216.4],[180.6,176.8],[202.3,138.5],[259.9,107.9],[375.3,78.5],[398.8,46.3],[371.6,21.5],[231.3,17.3],[131.5,26],[70,55.2],[48.1,87.8],[51.2,124.8],[108,198.3],[103.1,238.5],[48.6,306.1],[45.9,334.6]],
      pts: [
      [80, 362], [200, 368], [320, 362], [392, 340], [414, 282], [402, 210], [350, 176],
      [298, 196], [248, 236], [196, 226], [176, 170], [218, 120], [300, 104], [376, 84],
      [404, 42], [352, 16], [250, 20], [150, 28], [82, 40], [42, 88], [62, 150],
      [112, 192], [102, 252], [52, 290], [40, 336]] },
    coast: { name: 'Coastline GP', blurb: 'Fast: sweepers and long straights', width: 14, pro: [[82.71,324.8],[172.8,339.8],[377.8,335.1],[465.8,301.5],[506.8,249.8],[510.6,192.9],[478.5,139.7],[422.2,112.6],[366.5,118.2],[281.1,156.5],[236.9,159.6],[197.8,144.1],[157.3,107.2],[107.7,63.2],[63.6,74.8],[37.3,116.8],[33.9,201.6],[41.7,278.6]],
      pts: [
      [80, 330], [220, 338], [360, 332], [460, 312], [512, 252], [508, 180], [470, 128], [408, 106], [348, 120],
      [300, 156], [240, 166], [188, 144], [158, 100], [112, 62], [56, 74], [28, 134], [40, 204], [32, 268]] },
    kestrel: { name: 'Kestrel Street', blurb: 'Tight: 90-degree corners and a chicane', width: 13, pro: [[70.18,299.59],[189.2,309.5],[295.3,301.7],[331.7,278.5],[344.2,249.9],[338,221.5],[317.9,202.6],[253.1,184.1],[235.1,160.1],[236.2,128.5],[259,102.4],[349.4,84.5],[371.4,70.3],[375.7,49.2],[350,26.4],[227.7,19.4],[117.5,19.5],[73.4,37.2],[49.7,66.6],[44.9,106],[60.3,138.2],[104.1,167.9],[110.6,188.5],[101.6,212.2],[55.6,250.5],[49.8,273.8]],
      pts: [
      [70, 300], [190, 304], [300, 300], [332, 286], [340, 250], [336, 212], [316, 196], [262, 194], [240, 178],
      [238, 120], [256, 98], [330, 94], [368, 80], [378, 44], [352, 22], [240, 22], [120, 24], [70, 34], [46, 64],
      [48, 128], [66, 150], [104, 160], [116, 190], [100, 222], [60, 238], [44, 272]] }
  };

  // Closed centripetal Catmull-Rom (no overshoot or kinks when handles bunch up),
  // resampled every ds metres; curvature measured from the resampled path itself.
  function cr2(p0, p1, p2, p3, u) {
    const d = (a, b) => Math.max(1e-3, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
    const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3), t = t1 + (t2 - t1) * u;
    const L = (a, b, ta, tb) => [(tb - t) / (tb - ta) * a[0] + (t - ta) / (tb - ta) * b[0], (tb - t) / (tb - ta) * a[1] + (t - ta) / (tb - ta) * b[1]];
    const A1 = L(p0, p1, t0, t1), A2 = L(p1, p2, t1, t2), A3 = L(p2, p3, t2, t3);
    const B1 = L(A1, A2, t0, t2), B2 = L(A2, A3, t1, t3);
    return L(B1, B2, t1, t2);
  }
  function sampleClosed(pts, ds) {
    const m = pts.length, SUB = 48;
    const fx = [], fy = [], fs = [0];
    for (let i = 0; i < m; i++) {
      const p0 = pts[(i - 1 + m) % m], p1 = pts[i], p2 = pts[(i + 1) % m], p3 = pts[(i + 2) % m];
      for (let j = 0; j < SUB; j++) { const q = cr2(p0, p1, p2, p3, j / SUB); fx.push(q[0]); fy.push(q[1]); }
    }
    const nf = fx.length;
    for (let i = 1; i <= nf; i++) fs.push(fs[i - 1] + Math.hypot(fx[i % nf] - fx[i - 1], fy[i % nf] - fy[i - 1]));
    const L = fs[nf], n = Math.max(8, Math.floor(L / ds)), step = L / n;
    const x = new Float64Array(n), y = new Float64Array(n), k = new Float64Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const s = i * step;
      while (fs[j + 1] < s) j++;
      const u = (s - fs[j]) / ((fs[j + 1] - fs[j]) || 1e-9), j1 = (j + 1) % nf;
      x[i] = fx[j] + (fx[j1] - fx[j]) * u; y[i] = fy[j] + (fy[j1] - fy[j]) * u;
    }
    // signed curvature from a circle through points 3 m either side, then a light 7 m average
    const h = Math.max(1, Math.round(3 / step)), kr = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - h + n) % n, c = (i + h) % n;
      const ax = x[a], ay = y[a], bx = x[i], by = y[i], cx = x[c], cy = y[c];
      const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
      const den = Math.hypot(bx - ax, by - ay) * Math.hypot(cx - bx, cy - by) * Math.hypot(cx - ax, cy - ay);
      kr[i] = den > 1e-9 ? 2 * cross / den : 0;
    }
    for (let i = 0; i < n; i++) { let acc = 0; for (let o = -3; o <= 3; o++) acc += kr[(i + o + n) % n]; k[i] = acc / 7; }
    const tx = new Float64Array(n), ty = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, b = (i + 1) % n;
      const dx = x[b] - x[a], dy = y[b] - y[a], l = Math.hypot(dx, dy) || 1;
      tx[i] = dx / l; ty[i] = dy / l;
    }
    return { x, y, k, tx, ty, n, L, ds: step };
  }

  const api = { G, SLIP_OK, SPIN_AT, KERB, GRASS, DS, VTOP, CARS, AERO, TRACKS, CAR };
  let center = null, W = 14, trackId = null, TRACK = null;

  // Distance from (px,py) to the centerline; local search near hint index.
  function trackDist(px, py, hint) {
    const n = center.n;
    let best = 1e18, bi = 0;
    if (hint < 0) {
      for (let i = 0; i < n; i++) { const d = (center.x[i] - px) ** 2 + (center.y[i] - py) ** 2; if (d < best) { best = d; bi = i; } }
    } else {
      for (let o = -60; o <= 60; o++) { const i = (hint + o + n) % n; const d = (center.x[i] - px) ** 2 + (center.y[i] - py) ** 2; if (d < best) { best = d; bi = i; } }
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
  function setTrack(id) {
    const t = typeof id === 'object' ? id : TRACKS[id] || TRACKS.ardena;
    trackId = typeof id === 'object' ? 'custom' : (TRACKS[id] ? id : 'ardena');
    TRACK = t.pts; W = t.width || 14;
    center = sampleClosed(TRACK, DS);
    api.center = center; api.W = W; api.TRACK = TRACK; api.trackId = trackId; api.trackName = t.name || 'Custom';
    api.turns = findTurns(center);
    api.pro = (t.pro || TRACK).map(p => p.slice());
    return trackId;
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
  function topSpeed() { let v = 40; for (let i = 0; i < 200; i++) v = Math.cbrt(Math.max(1, (CAR.pm - CAR.roll * v) / CAR.drag)); return v; }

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
    let tx = ln.tx[i] + (ln.tx[j] - ln.tx[i]) * f, ty = ln.ty[i] + (ln.ty[j] - ln.ty[i]) * f; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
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
      aLong = -1.4 * g; use = 1.5; c.vd *= Math.exp(-3 * DT); c.sliding = true; c.slideT += DT;
      if (c.spin <= 0) { c.sliding = false; c.spinYaw = 0; }
    } else if (ov > 1 + SLIP_OK) {
      // Understeer: the car runs wide (which opens the radius) and the scrubbing tyres bleed speed.
      const ex = dem - g;
      c.vd += -Math.sign(keff) * ex * DT;
      aLong = -Math.min(1, (ov - 1) / 0.25) * 0.45 * g; use = ov;
      if (!c.sliding) { c.slides++; c.slideAt.push(sl); }
      c.sliding = true; c.slideT += DT;
      if (ov > SPIN_AT && !off) { c.spin = 2.2; c.spins++; c.spinAt.push(sl); }
    } else {
      c.sliding = false;
      const scrub = ov > 1 ? (ov - 1) / SLIP_OK * 0.1 * g : 0;   // a few % over: tyres just scrub
      const avail = Math.sqrt(Math.max(0, g * g - Math.min(g, dem) ** 2));
      let cmd;
      if (c.st === 1) { cmd = -CAR.brakeMax; if (v <= c.target) c.st = 2; }
      if (c.st === 2) cmd = Math.max(-CAR.brakeMax, Math.min(drive(v), (c.target - v) * (c.kp || 3) + dragA(v) * dF));
      if (c.st === 0) cmd = drive(v) * c.thr - (1 - c.thr) * CAR.engBrake * Math.min(1, v / 25);
      if (mods && mods.vcap != null && v > mods.vcap) cmd = Math.min(cmd, Math.max(-CAR.brakeMax, (mods.vcap - v) * 4));   // traffic ahead
      const tyre = Math.max(-avail, Math.min(avail, cmd));
      aLong = tyre - scrub;
      use = Math.max(ov, Math.hypot(lat, tyre) / g);
      c.vd *= Math.exp(-5 * DT);
      if (c.dTarget != null) {             // deliberate move across the track (passing)
        const dd = c.dTarget - c.d, step = c.latRate * DT;
        c.d += Math.abs(dd) < step ? dd : Math.sign(dd) * step;
      } else {                             // drift back onto the line, faster when grip is spare
        const rec = Math.min(Math.abs(c.d), 9 * DT * Math.max(0.15, 1 - use));
        c.d -= Math.sign(c.d) * Math.max(0, rec);
      }
    }
    c.d = Math.max(-14, Math.min(14, c.d + c.vd * DT));
    const aNet = aLong - dragA(v) * dF - extraA(off, v);
    if (off) c.grassT += DT;
    c.lastUse = use;
    c.h = Math.atan2(P.ty, P.tx) - Math.sign(keff || 1) * (c.spinYaw + Math.min(0.9, Math.abs(c.vd) * 0.08) * (c.sliding ? 1 : 0.4));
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
    while (c.s < L && t < (opt.maxT || 240)) {
      while (mi < mk.length && mk[mi].s <= c.s) applyEvent(c, mk[mi++]);
      const s0 = c.s;
      stepCar(c, null);
      const i = c.i, st = stateOf(c);
      if (c.lastUse > usage[i]) usage[i] = c.lastUse;
      speed[i] = c.v; state[i] = st;
      if (record && (step & 1) === 0) frames.push(c.px, c.py, c.h, c.v, st, c.off);
      if (c.s >= L) { t += DT * (L - s0) / (c.s - s0); break; }
      t += DT; step++;
    }
    for (let i = 1; i < n; i++) if (speed[i] === 0) { speed[i] = speed[i - 1]; state[i] = state[i - 1]; }
    return { time: t, dnf: c.s < L, usage, speed, state, frames, slides: c.slides, slideT: c.slideT, grassT: c.grassT, slideAt: c.slideAt, spins: c.spins, spinAt: c.spinAt };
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
      let best = 1e18, bi = 0; for (let q = 0; q < ln.n; q++) { const dd = (ln.x[q] - gp.x) ** 2 + (ln.y[q] - gp.y) ** 2; if (dd < best) { best = dd; bi = q; } }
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
        const r = lateral(x, y, c.chint); c.chint = r.i; c.lat = r.lat;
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
        let overlap = false;
        if (ahead) {
          const ld = Math.abs(ahead.lat - c.lat);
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
            const left = room - ahead.lat, right = ahead.lat + room;   // space beside the car ahead
            const side = left >= right ? 1 : -1;
            if (Math.max(left, right) > 2.8) c.passMode = { target: ahead, lat: ahead.lat + side * 3.1 };
          }
        }
        if (c.passMode) {
          const latT = Math.max(-room, Math.min(room, c.passMode.lat));
          c.dTarget = latT - c.ln.lat[c.i]; c.latRate = 3;
          if (Math.abs(c.lat - c.passMode.target.lat) > 2.3) { mods.vcap = null; mods.hardCap = null; }
        }
        if (c.kind === 'ai') {
          // AI holds its rolling speed profile; traffic and dirty air pull it down
          // look a little ahead so braking starts on time
          const look = Math.min(c.ln.n - 1, Math.round(c.v * 0.35 / c.ln.ds));
          let tgt = Infinity; for (let q = 0; q <= look; q += 2) tgt = Math.min(tgt, c.prof[(c.i + q) % c.ln.n]);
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
              P.passMode = { target: ahead, lat: ahead.lat + side * 3.2, marker: true };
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
    for (let i = 0; i < ln.n; i++) { const d = (ln.x[i] - px) ** 2 + (ln.y[i] - py) ** 2; if (d < best) { best = d; bi = i; } }
    return { i: bi, d: Math.sqrt(best), s: bi * ln.ds };
  }
  function setDT(v) { DT = v; }

  Object.assign(api, { snapStart, onLine, gsForLap, setDT, setCar, setAero, setTrack, topSpeed, cornerLimit, gripOf, buildLine, ideal, loopProfile, simulate, race,
    defaultCtrl, nearestOnLine, trackDist, lateral, turnAt, sampleClosed });
  setTrack('ardena');
  return api;
})();
if (typeof module !== 'undefined') module.exports = CORE;
