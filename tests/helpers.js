// Shared helpers for the physics and race tests.
const C = require('../src/core.js');

// A "careful" plan derived from the ideal speed profile: brake where the ideal starts slowing,
// target the apex speed rounded down to 5 km/h, full throttle from the apex.
function autoPlan(ln, margin = 6, round = 5) {
  const v = C.ideal(ln).v, mk = [];
  for (let i = 2; i < ln.n; i++) {
    if (v[i] < v[i - 1] - 1e-3 && !(v[i - 1] < v[i - 2] - 1e-3)) {
      let j = i; while (j < ln.n && v[j + 1] < v[j]) j++;
      mk.push({ s: i * ln.ds - margin, type: 'brake', val: Math.floor(v[j] * 3.6 / round) * round });
      mk.push({ s: j * ln.ds, type: 'throttle', val: 100 });
    }
  }
  return mk;
}

// Points on a circle, for steady-state cornering tests.
function circle(R, n = 40) {
  const p = [];
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; p.push([300 + R * Math.cos(a), 300 + R * Math.sin(a)]); }
  return p;
}

// Same medal formula as the app: from the best ideal lap on the pro line over all downforce settings.
function medals() {
  let best = 1e9; const keep = C.CAR.aero;
  for (const a of ['low', 'medium', 'high']) { C.setAero(a); best = Math.min(best, C.ideal(C.buildLine(C.pro)).time); }
  C.setAero(keep);
  return { gold: best * 1.04, silver: best * 1.10, bronze: best * 1.18, best };
}

function reset() { C.setTrack('ardena'); C.setCar('gt'); C.setAero('medium'); C.setDT(1 / 120); }

module.exports = { C, autoPlan, circle, medals, reset };
