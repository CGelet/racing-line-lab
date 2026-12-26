// Medal reference times the server stores for an open daily (tools/medal-refs.js), so the page needn't get its pro line.
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core.js');
const { medalRefs } = require('../tools/medal-refs.js');
const { serverDaily } = require('../tools/daily-seed.js');

test('medal refs: every car, a lap time and three sectors that add up to it, deterministic', () => {
  const row = serverDaily('test-secret-test-secret-test-secret!', 3, 300);
  const pro = C.dailyDecode(row.track, row.pro), a = medalRefs(row.track, pro), b = medalRefs(row.track, pro);
  assert.deepStrictEqual(Object.keys(a).sort(), Object.keys(C.CARS).sort());
  for (const k in a) {
    assert.ok(Number.isFinite(a[k].t) && a[k].t > 20 && a[k].t < 200, k);
    assert.strictEqual(a[k].sec.length, 3);
    assert.ok(Math.abs(a[k].sec.reduce((x, y) => x + y) - a[k].t) < 1e-9, k + ' sectors add up');
  }
  assert.ok(a.formula.t < a.gt.t && a.gt.t < a.hatch.t, 'faster cars, lower targets');
  assert.deepStrictEqual(a, b);
  assert.ok(JSON.stringify(a).length < 600, 'small enough to send with the day');
});
