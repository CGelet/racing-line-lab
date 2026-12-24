// Determinism fingerprint: runs a fixed battery of laps, races and daily tracks and returns every result as an exact
// string (String(number) round-trips a double). Node and each browser engine must produce identical lists, or the
// same plan would give different times on different devices (unfair dailies, rejected leaderboard submissions).
// Plain function with no imports, so e2e/determinism.spec.js can inject it into a page next to the built core.
function rllFingerprint(C, D, opt = {}) {
  const out = [], put = (k, v) => out.push([k, typeof v === 'number' ? String(v) : JSON.stringify(v)]);
  const sum = a => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  const plan = (ln, margin = 6) => {
    const v = C.ideal(ln).v, mk = [];
    for (let i = 2; i < ln.n; i++) if (v[i] < v[i - 1] - 1e-3 && !(v[i - 1] < v[i - 2] - 1e-3)) {
      let j = i; while (j < ln.n && v[j + 1] < v[j]) j++;
      mk.push({ s: i * ln.ds - margin, type: 'brake', val: Math.floor(v[j] * 3.6 / 5) * 5 }, { s: j * ln.ds, type: 'throttle', val: 100 });
    }
    return mk;
  };
  const lap = (key, ln, mk) => {
    const r = C.simulate(ln, mk, false, { splits: C.sectorS(ln) });
    put(key + ' time', r.time); put(key + ' splits', r.splits.map(String)); put(key + ' spins', r.spins);
    put(key + ' slides', r.slides); put(key + ' slideT', r.slideT); put(key + ' grassT', r.grassT); put(key + ' speedsum', sum(r.speed));
  };

  // Low-level maths the physics leans on, so a mismatch can be traced to a function.
  const xs = [0.1, 0.5, 1, 1.5, 2.7, 3.14159, 10.3, 123.456, -0.75, 1e-7];
  for (const f of ['sin', 'cos', 'tan', 'atan2', 'exp', 'hypot', 'acos', 'cbrt', 'sqrt', 'pow'])
    put('math ' + f, xs.map(x => String(f === 'atan2' || f === 'hypot' || f === 'pow' ? Math[f](x, 1.3) : f === 'acos' ? Math.acos(Math.max(-1, Math.min(1, x / 4))) : Math[f](x))));

  // The core's own maths (CORE.DM) must match exactly: it is what the physics uses.
  for (const f of ['sin', 'cos', 'tan', 'atan2', 'exp', 'hypot', 'acos', 'cbrt'])
    put('dm ' + f, xs.map(x => String(f === 'atan2' || f === 'hypot' ? C.DM[f](x, 1.3) : f === 'acos' ? C.DM.acos(Math.max(-1, Math.min(1, x / 4))) : C.DM[f](x))));

  C.setDT(1 / 120);
  for (const id of Object.keys(C.TRACKS)) for (const car of Object.keys(C.CARS)) for (const aero of Object.keys(C.AERO)) {
    C.setTrack(id); C.setCar(car); C.setAero(aero);
    const ln = C.buildLine(C.pro), k = `${id}/${car}/${aero}`;
    put(k + ' L', ln.L); put(k + ' ideal', C.ideal(ln).time);
    lap(k + ' auto', ln, plan(ln));
    lap(k + ' late', ln, plan(ln, -4));            // brakes too late: exercises sliding, grass and spins
  }
  // A short race with AI on the medium GT, the most common setup.
  C.setTrack(Object.keys(C.TRACKS)[0]); C.setCar('gt'); C.setAero('medium');
  { const ln = C.buildLine(C.pro), t = C.ideal(ln).time;
    const r = C.race({ line: ln, marks: plan(ln), laps: 2, ai: [1.02, 1.05, 1.09].map((f, j) => ({ line: ln, gs: C.gsForLap(ln, t * f), name: 'AI' + j })) });
    put('race t', r.t); r.cars.forEach((c, j) => put('race car' + j, [String(c.finishT), c.lapTimes.map(String), c.pos, c.spins])); }

  // Daily tracks: generator output, stored pro line still matching, and lap times on it.
  C.setCar('gt'); C.setAero('medium');
  for (let n = 1; n <= (opt.days || 40); n++) {
    const code = D && D.days[n - D.first], t = C.dailyTrack(n, C.dailyHint(code));
    put(`daily ${n} pts`, t.pts); put(`daily ${n} try`, t.try);
    t.pro = C.dailyDecode(t, code); put(`daily ${n} pro ok`, !!t.pro);
    C.setTrack(t);
    const ln = C.buildLine(C.pro);
    put(`daily ${n} ideal`, C.ideal(ln).time); lap(`daily ${n}`, ln, plan(ln));
  }
  // Leaderboard path: a plan as a code carries it, decoded and scored by the shared core functions (the server runs
  // exactly these). Markers come from the auto plan, turned into corner markers with fractional values to round.
  if (C.scorePlan) for (const id of Object.keys(C.TRACKS)) {
    C.setTrack(id); C.setCar('gt'); C.setAero('medium');
    const ln = C.buildLine(C.pro), ev = plan(ln), marks = [];
    for (let i = 0; i + 1 < ev.length; i += 2) marks.push({ type: 'corner', u: ev[i].s / ln.L + 1e-6, v: ev[i].val + 0.4, len: ev[i + 1].s - ev[i].s + 0.3 });
    const code = C.encodePlan(id, { ctrl: C.pro.map(q => [q[0] + 0.3, q[1] - 0.2]), marks });
    for (const car of Object.keys(C.CARS)) put(`score ${id}/${car}`, C.scorePlan(id, car, 'medium', C.decodePlan(id, code.d, code.m)));
  }
  return out;
}
if (typeof module !== 'undefined') module.exports = rllFingerprint;
