// Pro ghost: turns a track's pro line into a real, drivable plan (corner markers on the pro line) for one car and
// downforce, so the leaderboard can show a "Pro" reference lap and, once a daily closes, reveal its challenge code.
// Deterministic: same track, car and downforce give the same plan, code and time. Uses only the shared core.
'use strict';
const C = require('../src/core.js');

// t: a track object (with .pro) or a track id. Returns { plan, d, m, time, splits, spins } or null.
function proGhost(t, car, aero) {
  const track = typeof t === 'object' ? t : C.TRACKS[t];
  const ctrl = track.pro.map(p => p.slice());
  C.setTrack(track); C.setCar(car); C.setAero(aero);
  const ln = C.buildLine(ctrl), id = C.ideal(ln), n = ln.n, L = ln.L, ds = ln.ds;
  // braking zones of the ideal profile: from where the speed starts falling to its minimum
  const zones = [];
  for (let i = 1; i < n; i++) {
    if (id.v[i] < id.v[i - 1] - 1e-6 && (i === 1 || id.v[i - 1] >= id.v[i - 2] - 1e-6)) {
      let j = i; while (j + 1 < n && id.v[j + 1] <= id.v[j] + 1e-6) j++;
      if ((id.v[i - 1] - id.v[j]) * 3.6 >= 4) zones.push({ i0: i - 1, i1: j });
      i = j;
    }
  }
  const mk = (z, v) => ({ type: 'corner', u: Math.round(z.i0 * ds / L * 1e4) / 1e4, v,
    len: Math.max(10, Math.min(250, Math.round(((z.i1 - z.i0) * ds + 15) / 5) * 5)) });
  const vs = zones.map(z => Math.max(20, Math.floor(id.v[z.i1] * 3.6 / 5) * 5));
  // raw: the plan as drawn, which is what gets encoded (like the game's codes); plan: what that code decodes to and
  // what the lap checker scores. Encoding an already-decoded plan would round the start handle twice.
  const run = v => { const raw = { ctrl, marks: zones.map((z, k) => mk(z, v[k])) }, plan = C.canonPlan(track, raw); return { raw, plan, r: C.scorePlan(track, car, aero, plan) }; };
  const ok = x => !x.r.dnf && !x.r.limits && x.r.spins === 0;
  // start from the ideal corner speeds, back off everywhere until it's clean, then raise each corner while it helps
  let cur = run(vs), off = 0;
  while (!ok(cur) && off < 60) { off += 5; cur = run(vs.map(v => Math.max(20, v - off))); }
  if (!ok(cur)) return null;
  let v = vs.map(x => Math.max(20, x - off));
  for (let pass = 0; pass < 3; pass++) {
    let better = false;
    for (let k = 0; k < v.length; k++) for (const dv of [5, -5]) {
      const w = v.slice(); w[k] = Math.max(20, w[k] + dv); const x = run(w);
      if (ok(x) && x.r.time < cur.r.time - 1e-9) { v = w; cur = x; better = true; break; }
    }
    if (!better) break;
  }
  const code = C.encodePlan(track, cur.raw);
  return { plan: cur.plan, d: code.d, m: code.m, time: cur.r.time, splits: cur.r.splits, spins: 0 };
}

// Every board of a track: { 'gt|medium': { time, code }, ... }; code is the game's RLL1 challenge code.
function proGhosts(t, day) {
  const out = {};
  for (const car of Object.keys(C.CARS)) for (const aero of Object.keys(C.AERO)) {
    const g = proGhost(t, car, aero); if (!g) continue;
    const o = { n: 'Pro', tr: day ? 'daily' : t, dn: day || undefined, c: car, a: aero, d: g.d, m: g.m };
    out[car + '|' + aero] = { time: String(g.time), code: 'RLL1-' + Buffer.from(JSON.stringify(o)).toString('base64url') };
  }
  return out;
}

module.exports = { proGhost, proGhosts };
