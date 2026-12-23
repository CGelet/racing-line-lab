// Fingerprint page and comparison helpers for the cross-browser determinism check (see tests/fingerprint.js).
// node tools/fingerprint-page.js <out.html>   writes a standalone page that runs the battery in a browser.
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// One page with the exact core and daily data the game ships, plus the battery. window.rllRun() returns JSON.
function pageHTML() {
  const js = [read('src/core.js'), read('src/daily-pro.js'), read('tests/fingerprint.js'),
    'window.rllRun = () => JSON.stringify({ ua: navigator.userAgent, fp: rllFingerprint(CORE, DAILY_PRO) });'];
  return '<!DOCTYPE html><meta charset="utf-8"><title>fingerprint</title>' + js.map(s => '<script>' + s.replace(/<\/script/g, '<\\/script') + '</script>').join('');
}

// The reference: the same battery in Node (V8), which is where the daily pro lines were made.
function reference() {
  return require('../tests/fingerprint.js')(require('../src/core.js'), require('../src/daily-pro.js'));
}

// Lines that differ, readable. count covers game results only (laps, races, dailies) and must be 0. The raw "math"
// probes are reported apart in mathText: engines may round Math.cos etc. differently in the last bit (even Node and
// Chrome do), which only matters if it reaches a game result.
function diff(ref, got, max = 25) {
  const m = new Map(got), out = [], maths = [];
  for (const [k, v] of ref) if (m.get(k) !== v) (k.startsWith('math ') ? maths : out).push(`${k}\n    node:    ${v}\n    browser: ${m.get(k)}`);
  if (got.length !== ref.length) out.push(`entry count: node ${ref.length}, browser ${got.length}`);
  return { count: out.length, text: out.slice(0, max).join('\n') + (out.length > max ? `\n... and ${out.length - max} more` : ''),
    mathCount: maths.length, mathText: maths.join('\n') };
}

if (require.main === module) fs.writeFileSync(process.argv[2], pageHTML());
module.exports = { pageHTML, reference, diff };
