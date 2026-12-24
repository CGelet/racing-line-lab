// The physics must be bit-identical on every device: same plan, same spins, same time. Browsers may round
// Math.hypot/sin/cos/... differently in the last bit, so the core uses its own arithmetic-only versions (CORE.DM).
// The cross-engine comparison itself runs in e2e/determinism.spec.js and .github/workflows/determinism.yml.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');
const { DM } = C;

test('the core never calls engine-dependent Math functions', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/core.js'), 'utf8')
    .split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
  const bad = src.match(/Math\.(hypot|sin|cos|tan|atan|atan2|asin|acos|sinh|cosh|tanh|exp|expm1|log|log1p|log2|log10|pow|cbrt)\b/g);
  assert.strictEqual(bad, null, `use DM.* instead of ${bad && [...new Set(bad)].join(', ')} in src/core.js`);
  assert.ok(!/\*\*/.test(src.split('const DM')[1] || ''), 'no ** in the core either (it is Math.pow)');
});

// Accuracy against Math (whichever engine runs the test): a few units in the last place.
const ulp = x => { const b = new Float64Array([Math.abs(x)]), u = new BigUint64Array(b.buffer); u[0] += 1n; return b[0] - Math.abs(x) || 5e-324; };
test('deterministic maths is as accurate as Math to within 4 ulp', () => {
  let seed = 11; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cases = [
    ['sin', x => DM.sin(x), Math.sin, () => (r() - 0.5) * 80, 1],
    ['cos', x => DM.cos(x), Math.cos, () => (r() - 0.5) * 80, 1],
    ['tan', DM.tan, Math.tan, () => (r() - 0.5) * 3, 3],
    ['atan2', a => DM.atan2(a[0], a[1]), a => Math.atan2(a[0], a[1]), () => [(r() - 0.5) * 900, (r() - 0.5) * 900], 4],
    ['acos', DM.acos, Math.acos, () => r() * 2 - 1, 4],
    ['exp', DM.exp, Math.exp, () => (r() - 0.5) * 40, 1],
    ['cbrt', DM.cbrt, Math.cbrt, () => r() ** 3 * 1e6, 1],
    ['hypot', a => DM.hypot(a[0], a[1]), a => Math.hypot(a[0], a[1]), () => [(r() - 0.5) * 900, (r() - 0.5) * 900], 2]
  ];
  for (const [name, f, g, gen, lim] of cases) for (let i = 0; i < 20000; i++) {
    const x = gen(), a = f(x), b = g(x);
    assert.ok(Math.abs(a - b) <= (lim + 1) * ulp(b), `${name}(${x}) = ${a}, Math gives ${b}`);   // +1: Math's own error
  }
  for (const [x, y] of [[0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [-1, -1], [0, 0]]) assert.ok(Math.abs(DM.atan2(y, x) - Math.atan2(y, x)) < 1e-15);
  assert.strictEqual(DM.cbrt(27), 3); assert.strictEqual(DM.exp(0), 1); assert.strictEqual(DM.acos(1), 0);
});

// Exact outputs, written down once. A different engine, or an edit that changes the maths, fails here first.
test('deterministic maths gives the recorded bits', () => {
  const got = [DM.sin(1), DM.cos(2.7), DM.tan(0.4), DM.atan2(3, -7), DM.acos(0.3), DM.exp(-1 / 40), DM.cbrt(1e5), DM.hypot(3.1, 4.7)].map(String);
  assert.deepStrictEqual(got, GOLDEN);
});
const GOLDEN = ['0.8414709848078965', '-0.9040721420170612', '0.42279321873816184', '2.7367008673047097', '1.266103672779499', '0.9753099120283326',
  '46.41588833612779', '5.630275304103699'];
