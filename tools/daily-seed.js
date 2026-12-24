// Server-held daily tracks for the leaderboard (docs/leaderboard.md, "Daily tracks from a secret seed").
// Each day's seed is HMAC-SHA256(secret, "rll-daily:" + day), cut to 32 bits. A per-day HMAC matters: a 32-bit seed can
// be brute-forced from a published track, but that only reveals that day's seed, never the secret or tomorrow's.
//
//   RLL_DAILY_SECRET=... node tools/daily-seed.js --day 15 [--iters 4000] [--out day15.json]
// prints (or writes) the row the nightly job stores in the days table:
//   { day, opens_at, track: { name, blurb, width, pts, day, try }, pro, core }
// The secret is read from the environment only, never from an argument (arguments show up in process lists and logs).
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const C = require('../src/core.js');

const EPOCH = Date.UTC(2026, 11, 23);   // Daily #1

function dailySeed(secret, day) {
  if (!secret || secret.length < 32) throw new Error('RLL_DAILY_SECRET must be set (at least 32 characters, e.g. openssl rand -hex 32)');
  return crypto.createHmac('sha256', secret).update('rll-daily:' + day).digest().readUInt32BE(0);
}

// 00:00 America/New_York on the date of Daily #day, as an ISO string (EST or EDT, whichever applies that day)
function opensAt(day) {
  const d = new Date(EPOCH + (day - 1) * 864e5), y = d.getUTCFullYear(), m = d.getUTCMonth(), dd = d.getUTCDate();
  for (const off of [5, 4]) {   // EST is UTC-5, EDT UTC-4: pick the one that is midnight in New York
    const t = new Date(Date.UTC(y, m, dd, off));
    const hm = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);
    if (hm === '00:00') return t.toISOString();
  }
  throw new Error('no New York midnight for day ' + day);
}

// short hash of the core that made the row; the Edge Function refuses plans from a different core
const coreHash = () => crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', 'src', 'core.js'))).digest('hex').slice(0, 12);

function serverDaily(secret, day, iters = 4000) {
  const track = C.dailyTrack(day, undefined, dailySeed(secret, day));
  if (!track) throw new Error('no valid track for day ' + day);
  C.setTrack(track); C.setCar('gt'); C.setAero('medium');
  const pro = C.optimizeLine(C.defaultCtrl(), iters);
  return { day, opens_at: opensAt(day), track, pro: C.dailyEncode(track, pro), core: coreHash() };
}

if (require.main === module) {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const day = +arg('--day'), out = arg('--out');
  if (!Number.isInteger(day) || day < 1) throw new Error('--day N is required');
  const row = JSON.stringify(serverDaily(process.env.RLL_DAILY_SECRET, day, +arg('--iters', 4000)));
  if (out) fs.writeFileSync(out, row); else console.log(row);
}

module.exports = { dailySeed, opensAt, serverDaily, coreHash };
