// Medal reference times for a server daily, worked out on the server so the browser never needs the day's pro line
// while the day is open (the pro line is the near-optimal route; it's revealed once the day closes).
// Mirrors medals() in src/app.html exactly: for each car, the fastest ideal lap on the pro line over the three downforce
// settings, with that lap's three sector times. The page applies the medal factors (gold 1.04, silver 1.10, bronze 1.18).
//   medalRefs(track, pro) -> { gt: { t, sec: [s1, s2, s3] }, formula: {…}, hatch: {…} }
// `pro` is the decoded pro line (C.dailyDecode of the stored code), as the page would have it.
'use strict';
const C = require('../src/core.js');

function medalRefs(track, pro) {
  const t = { ...track, pro: pro.map(p => p.slice()) };
  C.setTrack(t);
  t.pro[0] = C.snapStart(t.pro[0]);   // the page snaps the pro line's first handle onto the start line (dailyPro)
  const pl = C.buildLine(t.pro), out = {};
  for (const car of Object.keys(C.CARS)) {
    C.setCar(car);
    let best = 1e9, sec = null;
    for (const a of ['low', 'medium', 'high']) {
      C.setAero(a); const id = C.ideal(pl);
      if (id.time < best) {
        best = id.time; const cut = C.sectorS(pl).map(s => Math.round(s / pl.ds)), T = [0]; let tt = 0;
        for (let i = 0; i < pl.n; i++) { tt += 2 * pl.ds / Math.max(0.5, id.v[i] + id.v[i + 1]); T.push(tt); }
        sec = [T[cut[0]], T[cut[1]] - T[cut[0]], tt - T[cut[1]]];
      }
    }
    out[car] = { t: best, sec };
  }
  C.setCar('gt'); C.setAero('medium');
  return out;
}

module.exports = { medalRefs };
