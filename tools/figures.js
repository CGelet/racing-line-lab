// Draws the diagrams in the update logs from real simulation runs, so they show what the game actually does.
//   docs/img/v7-spin-path.svg   internal: a GT3 spin at T1 of Daily #5, physics 6 vs 7, seen from above
//   docs/img/v7-return.svg      internal: distance from the line after a slide, physics 6 vs 7
//   docs/img/v7-grip.svg        internal: grip left past the limit, per car
//   docs/img/updates-spin.svg   player log: how a spin and the way back show up (no physics detail)
// Physics 6 is read from git (commit d9ee7ed, the last physics 6 main). Run: node tools/figures.js
// The SVGs take their colours from CSS variables with fallbacks, so they follow the page's light or dark theme when
// inlined by tools/changelog.js and still read on GitHub, where they are shown as images.
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const P7 = require(path.join(root, 'src', 'core.js'));
const P6 = (() => {   // load physics 6 from git without writing it anywhere
  const src = execFileSync('git', ['show', 'd9ee7ed:src/core.js'], { cwd: root, encoding: 'utf8' });
  const m = new Module('core6.js'); m.paths = Module._nodeModulePaths(root); m._compile(src, path.join(root, 'core6.js'));
  return m.exports;
})();
const { autoPlan } = require(path.join(root, 'tests', 'helpers.js'));
const helpersC = require(path.join(root, 'tests', 'helpers.js')).C;

// distance from a point to the line itself (between its samples), and the distance along the lap there
function lineDist(ln, x, y) {
  const q = P7.nearestOnLine(ln, x, y); let best = { d: q.d, s: q.s };
  for (const j of [q.i - 1, q.i]) {
    const a = (j + ln.n) % ln.n, b = (a + 1) % ln.n, dx = ln.x[b] - ln.x[a], dy = ln.y[b] - ln.y[a], L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ln.x[a]) * dx + (y - ln.y[a]) * dy) / L2)), d = Math.hypot(x - ln.x[a] - t * dx, y - ln.y[a] - t * dy);
    if (d < best.d) best = { d, s: (a + t) * ln.ds };
  }
  return best;
}
const f1 = v => (Math.round(v * 10) / 10).toString();
const FONT = 'font-family="Inter, system-ui, sans-serif"';
const INK = 'fill:var(--ink,#8a929c)', MUTE = 'fill:var(--mute,#8a929c)';
const S = { s1: 'var(--s1,#2f86e6)', s2: 'var(--s2,#ee6a2a)', s3: 'var(--s3,#00ad8e)', rule: 'var(--rule,#8a929c)' };

function svg(w, h, label, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${label}" ${FONT} font-size="13">\n${body}\n</svg>\n`;
}
const text = (x, y, s, o = {}) => `<text x="${f1(x)}" y="${f1(y)}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.size ? ` font-size="${o.size}"` : ''}${o.weight ? ` font-weight="${o.weight}"` : ''} style="${o.style || INK}">${s}</text>`;
const poly = (pts, style) => `<polyline fill="none" points="${pts.map(p => f1(p[0]) + ',' + f1(p[1])).join(' ')}" style="${style}"/>`;

// a plan that brakes 25 m late and 10% fast into the first corner: a spin at T1 on physics 7
function spinRun(C) {
  C.setTrack(C.dailyTrack(5)); C.setCar('gt'); C.setAero('medium');
  helpersC.setTrack(helpersC.dailyTrack(5)); helpersC.setCar('gt'); helpersC.setAero('medium');
  const ln = C.buildLine(C.defaultCtrl()), mk = autoPlan(helpersC.buildLine(helpersC.defaultCtrl())), b = mk.findIndex(m => m.type === 'brake');
  const r = C.simulate(ln, mk.map((m, i) => i === b ? { ...m, s: m.s + 25, val: m.val * 1.1 } : m), true);
  return { C, ln, r, track: { x: C.center.x, y: C.center.y, n: C.center.n, W: C.W } };
}

// map window around T1 for both runs
function spinPath() {
  const a = spinRun(P6), b = spinRun(P7), nf = 6;
  const pick = run => { const F = run.r.frames, out = []; for (let k = 0; k < F.length / nf; k++) { const t = k / 60; if (t > 9 && t < 15) out.push([F[k * nf], F[k * nf + 1], F[k * nf + 4]]); } return out; };
  const pa = pick(a), pb = pick(b);
  const all = pa.concat(pb); let x0 = Math.min(...all.map(p => p[0])) - 25, x1 = Math.max(...all.map(p => p[0])) + 25, y0 = Math.min(...all.map(p => p[1])) - 25, y1 = Math.max(...all.map(p => p[1])) + 25;
  const W = 760, sc = (W - 300) / (x1 - x0), H = Math.round((y1 - y0) * sc + 70);
  const X = x => 20 + (x - x0) * sc, Y = y => 40 + (y - y0) * sc;
  const T = b.track, ln = b.ln;
  const inWin = (x, y) => x > x0 - 30 && x < x1 + 30 && y > y0 - 30 && y < y1 + 30;
  const seg = (xs, ys, n) => { const out = []; let cur = []; for (let i = 0; i <= n; i++) { const j = i % n; if (inWin(xs[j], ys[j])) cur.push([X(xs[j]), Y(ys[j])]); else if (cur.length) { out.push(cur); cur = []; } } if (cur.length) out.push(cur); return out; };
  let body = '';
  body += seg(T.x, T.y, T.n).map(p => poly(p, `stroke:var(--track,#3a4049);stroke-width:${f1((T.W + 3) * sc)};stroke-linejoin:round;stroke-linecap:round;opacity:.35`)).join('\n');
  body += '\n' + seg(ln.x, ln.y, ln.n).map(p => poly(p, `stroke:${S.rule};stroke-width:1.5;stroke-dasharray:5 4`)).join('\n');
  body += '\n' + poly(pa.map(p => [X(p[0]), Y(p[1])]), `stroke:${S.s2};stroke-width:2.5;stroke-linejoin:round`);
  body += '\n' + poly(pb.map(p => [X(p[0]), Y(p[1])]), `stroke:${S.s1};stroke-width:2.5;stroke-linejoin:round`);
  const far = (pts) => { let best = pts[0], bd = -1; for (const p of pts) { const d = lineDist(ln, p[0], p[1]).d; if (d > bd) { bd = d; best = p; } } return { p: best, d: bd }; };
  const fa = far(pa), fb = far(pb);
  body += `\n<circle cx="${f1(X(fa.p[0]))}" cy="${f1(Y(fa.p[1]))}" r="4" style="fill:${S.s2}"/><circle cx="${f1(X(fb.p[0]))}" cy="${f1(Y(fb.p[1]))}" r="4" style="fill:${S.s1}"/>`;
  body += '\n' + text(X(fa.p[0]) + 9, Y(fa.p[1]) + 4, `Physics 6: stops ${Math.round(fa.d)} m out, floats back`, { size: 12.5 });
  body += '\n' + text(X(fb.p[0]) + 9, Y(fb.p[1]) + 4, `Physics 7: straight on, ${Math.round(fb.d)} m out, steers back`, { size: 12.5 });
  body += '\n' + text(20, 22, 'GT3 spinning at T1 of Daily #5 (braking 25 m late), from above. Dashed: planned line; grey: track.', { style: MUTE, size: 12.5 });
  return svg(W, H, 'Map of a GT3 spin at turn 1: on physics 6 the car stops 11 metres out and slides round the bend; on physics 7 it carries straight on to about 30 metres out, then steers back', body);
}

// distance from the line after a slide that stays on the track
const FACT = 1.12;
function returnPlot() {
  const run = (C) => {
    C.setTrack(C.dailyTrack(5)); C.setCar('gt'); C.setAero('medium');
    helpersC.setTrack(helpersC.dailyTrack(5)); helpersC.setCar('gt'); helpersC.setAero('medium');
    const ln = C.buildLine(C.defaultCtrl()), mk = autoPlan(helpersC.buildLine(helpersC.defaultCtrl())).map(m => m.type === 'brake' ? { ...m, val: m.val * FACT } : m);
    const r = C.simulate(ln, mk, true), F = r.frames, nf = 6, pts = [];
    for (let k = 0; k < F.length / nf; k++) { const q = lineDist(ln, F[k * nf], F[k * nf + 1]); pts.push([q.s, q.d, F[k * nf + 4]]); }
    return pts;
  };
  const a = run(P6), b = run(P7);
  // the physics 7 slide that went widest without leaving the track: show 40 m before its start to 160 m after
  let best = null; for (let k = 1; k < b.length; k++) if (b[k][2] === 3 && b[k - 1][2] !== 3) { let mx = 0; for (let q = k; q < Math.min(b.length, k + 400); q++) mx = Math.max(mx, b[q][1]); if (mx < 4.5 && (!best || mx > best.mx)) best = { s: b[k][0], mx }; }
  const s0 = best.s - 40, s1 = best.s + 160;
  const win = pts => pts.filter(p => p[0] >= s0 && p[0] <= s1).sort((u, v) => u[0] - v[0]);
  const wa = win(a), wb = win(b), ymax = Math.max(1, Math.ceil(Math.max(...wa.concat(wb).map(p => p[1])) + 0.5));
  const W = 760, H = 300, L = 56, R = 230, T = 40, B = 46;
  const X = s => L + (s - s0) / (s1 - s0) * (W - L - R), Y = d => H - B - d / ymax * (H - T - B);
  let body = '';
  for (let g = 0; g <= ymax; g += ymax > 4 ? 2 : 1) body += `<line x1="${L}" x2="${W - R}" y1="${f1(Y(g))}" y2="${f1(Y(g))}" style="stroke:${S.rule};stroke-width:1;opacity:.35"/>` + text(L - 8, Y(g) + 4, `${g} m`, { anchor: 'end', style: MUTE, size: 12 }) + '\n';
  for (let s = 0; s <= 200; s += 40) body += text(X(s0 + s), H - B + 20, `${s - 40} m`, { anchor: 'middle', style: MUTE, size: 12 }) + '\n';
  body += text((L + W - R) / 2, H - 8, 'Distance along the lap from where the slide starts', { anchor: 'middle', style: MUTE, size: 12 });
  // shade where physics 7 is sliding
  const sl = wb.filter(p => p[2] === 3); if (sl.length) body += `\n<rect x="${f1(X(sl[0][0]))}" y="${T}" width="${f1(X(sl[sl.length - 1][0]) - X(sl[0][0]))}" height="${H - T - B}" style="fill:var(--red,#ff4040);opacity:.12"/>` + text(X(sl[0][0]) + 4, T + 14, 'sliding', { style: MUTE, size: 12 });
  body += '\n' + poly(wa.map(p => [X(p[0]), Y(p[1])]), `stroke:${S.s2};stroke-width:2.5`);
  body += '\n' + poly(wb.map(p => [X(p[0]), Y(p[1])]), `stroke:${S.s1};stroke-width:2.5`);
  const end = (w, lab, col, dy) => { const p = w.reduce((m, q) => q[1] > m[1] ? q : m, w[0]); return `\n<circle cx="${f1(X(p[0]))}" cy="${f1(Y(p[1]))}" r="4" style="fill:${col}"/>` + text(X(p[0]) + 10, Y(p[1]) + 4 + dy, lab, { size: 12.5, style: INK + ';paint-order:stroke;stroke:var(--bg,#101418);stroke-width:5px;stroke-linejoin:round' }); };
  const pk = w => w.reduce((m, p) => Math.max(m, p[1]), 0);
  body += text(L, 22, `How far from its line a GT3 runs after a slide that stays on the track (Daily #5, braking ${Math.round((FACT - 1) * 100)}% too fast)`, { style: MUTE, size: 12.5 });
  body += end(wa, `Physics 6: ${f1(pk(wa))} m wide, floats back`, S.s2, 4) + end(wb, `Physics 7: ${f1(pk(wb))} m wide, steers back`, S.s1, -6);
  return svg(W, H, 'Line chart of distance from the line after a slide: physics 6 floats straight back with no grip used; physics 7 carries its sideways speed and steers back', body);
}

// grip left past the limit, per car
function gripPlot() {
  const cars = [['formula', 'Formula', S.s1], ['gt', 'GT3', S.s2], ['hatch', 'Hot hatch', S.s3]];
  const W = 760, H = 300, L = 56, R = 240, T = 40, B = 46, o0 = 0.95, o1 = 1.35, g0 = 0.75;
  const X = o => L + (o - o0) / (o1 - o0) * (W - L - R), Y = g => H - B - (g - g0) / (1 - g0) * (H - T - B);
  let body = '';
  for (const g of [0.75, 0.8, 0.85, 0.9, 0.95, 1]) body += `<line x1="${L}" x2="${W - R}" y1="${f1(Y(g))}" y2="${f1(Y(g))}" style="stroke:${S.rule};stroke-width:1;opacity:.35"/>` + text(L - 8, Y(g) + 4, `${Math.round(g * 100)}%`, { anchor: 'end', style: MUTE, size: 12 }) + '\n';
  for (let o = 1; o <= 1.35001; o += 0.05) body += text(X(o), H - B + 20, `${Math.round((o - 1) * 100)}%`, { anchor: 'middle', style: MUTE, size: 12 }) + '\n';
  body += text((L + W - R) / 2, H - 8, 'How far the plan asks past the tyres\u2019 limit', { anchor: 'middle', style: MUTE, size: 12 });
  body += text(L, 22, 'Grip the tyres keep once a car is over its limit (CAR.slip band, then down to CAR.smu over the next 15%)', { style: MUTE, size: 12.5 });
  cars.forEach(([id, name, col], j) => {
    P7.setCar(id); const c = P7.CAR, pts = [];
    for (let o = o0; o <= o1 + 1e-9; o += 0.0025) pts.push([X(o), Y(1 - (1 - c.smu) * Math.min(1, Math.max(0, (o - 1 - c.slip) / 0.15)))]);
    body += '\n' + poly(pts, `stroke:${col};stroke-width:2.5`);
    const last = pts[pts.length - 1];
    const ly = last[1] + 4 + (id === 'gt' ? -9 : id === 'hatch' ? 9 : 0);
    body += `<circle cx="${f1(last[0] + 14)}" cy="${f1(ly - 4)}" r="4" style="fill:${col}"/>`;
    body += text(last[0] + 24, ly, `${name}: band ${Math.round(c.slip * 100)}%, keeps ${Math.round(c.smu * 100)}%`, { size: 12.5 });
  });
  P7.setCar('gt');
  return svg(W, H, 'Line chart of grip kept past the limit: Formula holds full grip to 3% over and falls to 80%; GT3 to 5% then 85%; hot hatch to 7% then 85%', body);
}

// player-facing: a spin and the way back, coloured as the plan shows them
function playerSpin() {
  const b = spinRun(P7), F = b.r.frames, nf = 6, ln = b.ln, T = b.track;
  const pts = []; let rej = false;
  for (let k = 0; k < F.length / nf; k++) {
    const t = k / 60; if (t < 8.4 || t > 17.5) continue;
    const x = F[k * nf], y = F[k * nf + 1], st = F[k * nf + 4], off = F[k * nf + 5], d = lineDist(ln, x, y).d;
    if (st === 4 || off) rej = true; else if (rej && st < 3 && d < 0.3) rej = false;
    pts.push([x, y, st === 4 ? 'spin' : st === 3 ? 'slide' : rej ? 'rej' : 'ok']);
  }
  let x0 = Math.min(...pts.map(p => p[0])) - 30, x1 = Math.max(...pts.map(p => p[0])) + 30, y0 = Math.min(...pts.map(p => p[1])) - 30, y1 = Math.max(...pts.map(p => p[1])) + 30;
  const W = 720, sc = (W - 40) / (x1 - x0), H = Math.round((y1 - y0) * sc + 40);
  const X = x => 20 + (x - x0) * sc, Y = y => 20 + (y - y0) * sc, inWin = (x, y) => x > x0 && x < x1 && y > y0 && y < y1;
  const col = { ok: '#2fd07a', slide: '#ff4040', spin: '#ff4fd8', rej: '#38c9e8' }, lab = { slide: 'Slide', spin: 'Spin', rej: 'Rejoining' };
  let body = `<rect width="${W}" height="${H}" rx="14" fill="#1f4a29"/>\n`;
  const seg = (xs, ys, n) => { const out = []; let cur = []; for (let i = 0; i <= n; i++) { const j = i % n; if (inWin(xs[j], ys[j])) cur.push([X(xs[j]), Y(ys[j])]); else if (cur.length) { out.push(cur); cur = []; } } if (cur.length) out.push(cur); return out; };
  body += seg(T.x, T.y, T.n).map(p => poly(p, `stroke:#b9bec6;stroke-width:${f1((T.W + 3) * sc + 4)};stroke-linejoin:round`)).join('\n');
  body += '\n' + seg(T.x, T.y, T.n).map(p => poly(p, `stroke:#2a2e35;stroke-width:${f1((T.W + 3) * sc)};stroke-linejoin:round`)).join('\n');
  body += '\n' + seg(ln.x, ln.y, ln.n).map(p => poly(p, 'stroke:#ffffff;stroke-width:1.6;stroke-dasharray:6 5;opacity:.7')).join('\n');
  // the car's path, one polyline per colour run, with a label at the middle of each named run
  let i = 0; const labels = [];
  while (i < pts.length) { let j = i; while (j + 1 < pts.length && pts[j + 1][2] === pts[i][2]) j++; const run = pts.slice(i, Math.min(pts.length, j + 2));
    body += '\n' + poly(run.map(p => [X(p[0]), Y(p[1])]), `stroke:${col[pts[i][2]]};stroke-width:4;stroke-linecap:round;stroke-linejoin:round`);
    if (lab[pts[i][2]] && j - i > 3) { const m = pts[Math.floor((i + j) / 2)]; labels.push([X(m[0]), Y(m[1]), lab[pts[i][2]], col[pts[i][2]]]); }
    i = j + 1; }
  for (const [x, y, s, c] of labels) body += `\n<rect x="${f1(x + 10)}" y="${f1(y - 12)}" width="${s.length * 7.6 + 14}" height="22" rx="6" fill="#0e1118" opacity=".85"/>` + `<circle cx="${f1(x + 19)}" cy="${f1(y - 1)}" r="4" fill="${c}"/>` + text(x + 28, y + 3.5, s, { style: 'fill:#eef1f4', size: 13 });
  return svg(W, H, 'A car spins at a corner: the slide is red, the spin is pink, it carries straight on onto the grass, and the way back to the line is light blue', body);
}

const out = path.join(root, 'docs', 'img');
fs.mkdirSync(out, { recursive: true });
const files = { 'v7-spin-path.svg': spinPath(), 'v7-return.svg': returnPlot(), 'v7-grip.svg': gripPlot(), 'updates-spin.svg': playerSpin() };
for (const [f, s] of Object.entries(files)) { fs.writeFileSync(path.join(out, f), s); console.log('wrote docs/img/' + f); }
