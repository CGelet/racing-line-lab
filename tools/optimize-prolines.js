// Re-optimizes each track's "pro" racing line: the line AI drivers use and medal targets are based on.
// Starts from the stored line (or, the first time, from the old point-based `pro:` line), then optimizes the
// handles (GT3, medium downforce) with CORE.optimizeLine, keeping the car on the track.
// Usage: node tools/optimize-prolines.js [--write] [--iters 20000]
// Run it after changing a track's shape, its handles or the physics; --write stores `line:` in src/core.js.
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');

const write = process.argv.includes('--write');
const ii = process.argv.indexOf('--iters'), ITERS = ii > 0 ? +process.argv[ii + 1] : 20000;
C.setCar('gt'); C.setAero('medium');
const res = {};
for (const id of Object.keys(C.TRACKS)) {
  const T = C.TRACKS[id];
  C.setTrack(id);
  const seed = T.line ? C.pro : T.pro ? C.planFromPoints(T.pro) : C.defaultPlan();
  const start = C.ideal(C.planLine(seed)).time;
  let best = seed, bt = start;
  for (const sd of [11, 23, 37]) {          // a few restarts; keep the fastest
    const p = C.optimizeLine(seed, ITERS, sd), t = C.ideal(C.planLine(p)).time;
    if (t < bt) { bt = t; best = p; }
  }
  res[id] = C.planToLine(best);
  console.log(`${id}: ideal lap ${start.toFixed(2)} -> ${bt.toFixed(2)} s (${best.length} handles)`);
}
if (write) {
  const file = path.join(__dirname, '..', 'src', 'core.js');
  let s = fs.readFileSync(file, 'utf8');
  for (const [id, line] of Object.entries(res)) {
    const at = s.indexOf(`${id}: { name:`); if (at < 0) throw new Error(`track ${id} not found in core.js`);
    const key = s.indexOf('line: [', at) > 0 && s.indexOf('line: [', at) < s.indexOf('pts:', at) ? 'line: [' : 'pro: [';
    const j = s.indexOf(key, at), k = s.indexOf(']],', j) + 2;
    s = s.slice(0, j) + 'line: ' + JSON.stringify(line) + s.slice(k);
  }
  fs.writeFileSync(file, s);
  console.log('src/core.js updated. Run npm test and npm run calibrate.');
} else console.log(JSON.stringify(res));
