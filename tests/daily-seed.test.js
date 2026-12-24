// Server-held dailies: a secret seed gives valid tracks nobody can generate without the secret, and the public
// built-in daily is unchanged.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core.js');
const { dailySeed, opensAt } = require('../tools/daily-seed.js');

const A = 'a'.repeat(64), B = 'b'.repeat(64);

test('the public daily is unchanged when no seed is given', () => {
  for (const n of [1, 2, 30]) assert.deepStrictEqual(C.dailyTrack(n, undefined, undefined), C.dailyTrack(n));
});

test('a secret seed gives a valid, repeatable track that differs per secret and per day', () => {
  for (let n = 1; n <= 12; n++) {
    const t = C.dailyTrack(n, undefined, dailySeed(A, n));
    assert.ok(t && t.pts.length >= 9, `day ${n} has a track`);
    assert.deepStrictEqual(C.dailyTrack(n, undefined, dailySeed(A, n)).pts, t.pts, 'repeatable');
    assert.notDeepStrictEqual(C.dailyTrack(n, undefined, dailySeed(B, n)).pts, t.pts, 'other secret, other track');
    assert.notDeepStrictEqual(C.dailyTrack(n).pts, t.pts, 'not the public track');
    // the stored try lets the track be regenerated without searching again
    assert.deepStrictEqual(C.dailyTrack(n, t.try, dailySeed(A, n)).pts, t.pts);
  }
});

test('seeds are per day and need a real secret', () => {
  assert.notStrictEqual(dailySeed(A, 1), dailySeed(A, 2));
  assert.throws(() => dailySeed('', 1), /RLL_DAILY_SECRET/);
  assert.throws(() => dailySeed('short', 1), /RLL_DAILY_SECRET/);
});

test('dailies open at midnight in New York, EST or EDT', () => {
  assert.strictEqual(opensAt(1), '2026-12-23T05:00:00.000Z');          // EST
  assert.strictEqual(opensAt(2), '2026-12-24T05:00:00.000Z');
  assert.strictEqual(opensAt(1 + 191), '2027-07-02T04:00:00.000Z');    // EDT
  // DST starts at 02:00 on 14 Mar 2027, so that day's midnight is still EST and the next day's is EDT
  assert.strictEqual(opensAt(82), '2027-03-14T05:00:00.000Z');
  assert.strictEqual(opensAt(83), '2027-03-15T04:00:00.000Z');
});
