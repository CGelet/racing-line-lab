// Re-optimizes each track's "pro" racing line: the line AI drivers use and medal targets are based on.
// Random-search over the handles minimizing the ideal lap (GT3, medium downforce), keeping the car on the track.
// Usage: node tools/optimize-prolines.js [--write] [--iters 9000]
// Run it after changing a track's shape or the physics; --write updates the `pro:` arrays in src/core.js.
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');

const write = process.argv.includes('--write');
const ii = process.argv.indexOf('--iters'), ITERS = ii > 0 ? +process.argv[ii + 1] : 9000;
C.setCar('gt'); C.setAero('medium');
const res = {};
for (const id of Object.keys(C.TRACKS)) {
  C.setTrack(id);
  let ctrl = C.pro.map(p => p.slice());
  const score = c => {
    const ln = C.buildLine(c); let pen = 0;
    for (let i = 0; i < ln.n; i++) if (ln.cd[i] > C.W / 2 - 1) pen += ln.cd[i] - (C.W / 2 - 1);
    return C.ideal(ln).time + pen * 0.5;
  };
  let best = score(ctrl); const start = best; let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let it = 0; it < ITERS; it++) {
    const c = ctrl.map(p => p.slice()), k = it % 5 === 0 ? 0 : Math.floor(rnd() * c.length);
    const sc = it < ITERS * 0.45 ? 3 : it < ITERS * 0.78 ? 1.2 : 0.5;
    c[k] = [c[k][0] + (rnd() - 0.5) * sc * 2, c[k][1] + (rnd() - 0.5) * sc * 2];
    if (k === 0) c[0] = C.snapStart(c[0]);          // the first handle stays on the start line
    const s = score(c); if (s < best) { best = s; ctrl = c; }
  }
  res[id] = ctrl.map(p => p.map(v => +v.toFixed(1)));
  res[id][0] = C.snapStart(res[id][0]).map(v => +v.toFixed(2));
  console.log(`${id}: ideal lap ${start.toFixed(2)} -> ${best.toFixed(2)} s`);
}
if (write) {
  const file = path.join(__dirname, '..', 'src', 'core.js');
  let s = fs.readFileSync(file, 'utf8');
  for (const [id, pts] of Object.entries(res)) {
    const at = s.indexOf(`${id}: { name:`); if (at < 0) throw new Error(`track ${id} not found in core.js`);
    const j = s.indexOf('pro: [', at), k = s.indexOf(']],', j) + 2;
    s = s.slice(0, j) + 'pro: ' + JSON.stringify(pts) + s.slice(k);
  }
  fs.writeFileSync(file, s);
  console.log('src/core.js updated. Run npm test and npm run calibrate.');
} else console.log(JSON.stringify(res));
