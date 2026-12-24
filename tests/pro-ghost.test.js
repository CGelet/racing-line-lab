// Pro ghosts: the leaderboard's "Pro" reference lap must be a real plan that the lap checker scores to the same time.
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core.js');
const { proGhost, proGhosts } = require('../tools/pro-ghost.js');
const { serverDaily } = require('../tools/daily-seed.js');

test('a pro ghost is a clean lap and is deterministic', () => {
  const a = proGhost('kestrel', 'gt', 'medium'), b = proGhost('kestrel', 'gt', 'medium');
  assert.ok(a && a.spins === 0 && a.time > 0);
  assert.strictEqual(a.time, b.time);
  assert.deepStrictEqual(a.d, b.d);
});

test('a daily pro ghost code scores like the lap checker scores it', () => {
  // a server daily, as tools/publish-days.js makes and stores it (test secret, short pro-line search)
  const row = serverDaily('test-secret-test-secret-test-secret!', 3, 300);
  const t = { ...row.track }; t.pro = C.dailyDecode(t, row.pro);
  const g = proGhosts(t, 3)['formula|high'];
  const o = JSON.parse(Buffer.from(g.code.slice(5), 'base64url').toString());
  assert.deepStrictEqual([o.tr, o.dn, o.c, o.a], ['daily', 3, 'formula', 'high']);
  const r = C.scorePlan(t, 'formula', 'high', C.decodePlan(t, o.d, o.m));   // what supabase/functions/submit does
  assert.strictEqual(String(r.time), g.time);
  assert.strictEqual(r.spins, 0);
});
