// Prints medal targets and how a careful plan and each AI difficulty fare on every track and car.
// Use it after physics, track or AI changes to check medals are reachable and races are balanced.
const { C, autoPlan, medals } = require('../tests/helpers');
const DIFF = { easy: [2, [1.0, 0.985, 0.97]], medium: [1, [1.0, 0.985, 0.97]], hard: [0, [1.01, 0.995, 0.98]] };

for (const t of Object.keys(C.TRACKS)) {
  C.setTrack(t);
  for (const car of Object.keys(C.CARS)) {
    C.setCar(car); C.setAero('medium');
    const M = medals(), row = [];
    for (const a of ['low', 'medium', 'high']) { C.setAero(a); const pro = C.buildLine(C.pro), r = C.simulate(pro, autoPlan(pro), false); row.push(`${a}:${r.time.toFixed(1)}${r.slides ? '*' : ''}`); }
    console.log(`${t.padEnd(8)} ${car.padEnd(8)} gold ${M.gold.toFixed(1)}  silver ${M.silver.toFixed(1)}  bronze ${M.bronze.toFixed(1)} | careful plan on pro line ${row.join(' ')}  (* = slides)`);
  }
  C.setCar('gt'); C.setAero('high');
  const pro = C.buildLine(C.pro), M = medals();
  for (const [d, [mi, f]] of Object.entries(DIFF)) {
    const target = [M.gold, M.silver, M.bronze][mi], ai = f.map((x, j) => ({ line: pro, gs: C.gsForLap(pro, target * x * 0.97), name: 'AI' + (j + 1) }));
    const r = C.race({ line: pro, marks: autoPlan(pro), passes: [], laps: 3, ai, grid: [3, 0, 1, 2] });
    console.log(`   race ${d.padEnd(6)} gold-pace player finishes P${r.cars[0].pos}; AI lap 2: ${r.cars.slice(1).map(c => c.lapTimes[1].toFixed(1)).join(' / ')}; passes ${r.events.filter(e => e.type === 'pass').length}`);
  }
}
