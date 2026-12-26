// Stores today's and tomorrow's server dailies in Supabase (the days table), if missing, with their pro ghosts
// (tools/pro-ghost.js) and medal reference times (tools/medal-refs.js); adds ghosts or medals to any stored day
// without them; redoes both for today's and later days stored by an older core (a physics change moves their times);
// then runs the cleanup.
// Run by .github/workflows/supabase.yml after a deploy and by nightly.yml at midnight New York. Needs, from the
// environment only: SUPABASE_PROJECT_REF, SUPABASE_SERVICE_ROLE_KEY, RLL_DAILY_SECRET. Prints no secret values.
//   node tools/publish-days.js [--iters 4000] [--ahead 1]
'use strict';
const { serverDaily, coreHash } = require('./daily-seed.js');
const { proGhosts } = require('./pro-ghost.js');
const { medalRefs } = require('./medal-refs.js');
const C = require('../src/core.js');

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const { SUPABASE_PROJECT_REF: ref, SUPABASE_SERVICE_ROLE_KEY: key, RLL_DAILY_SECRET: secret } = process.env;
if (!ref || !key || !secret) throw new Error('SUPABASE_PROJECT_REF, SUPABASE_SERVICE_ROLE_KEY and RLL_DAILY_SECRET must be set');
const base = `https://${ref}.supabase.co/rest/v1/`;
const h = { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };

// today's daily number: days since Daily #1 (23 Dec 2026) by the date in New York
function todayET() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date()).map(x => [x.type, +x.value]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day) - Date.UTC(2026, 11, 23)) / 864e5) + 1;
}

// the pro ghosts of a stored day: its track with the pro line the row carries
function ghostsOf(row) {
  const t = { ...row.track }; t.pro = C.dailyDecode(t, row.pro) || t.pts.map(p => p.slice());
  return proGhosts(t, row.day);
}
// the medal reference times of a stored day, from the same decoded pro line the page used to work them out from
function medalsOf(row) {
  const pro = C.dailyDecode(row.track, row.pro);
  return pro ? medalRefs(row.track, pro) : null;
}

async function call(method, path, body, extra = {}) {
  const r = await fetch(base + path, { method, headers: { ...h, ...extra }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} ${path.split('?')[0]}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

(async () => {
  const today = Math.max(1, todayET()), ahead = +arg('--ahead', 1), iters = +arg('--iters', 4000);
  const have = new Set((await call('GET', `days?select=day&day=gte.${today}`)).map(r => r.day));
  for (let d = today; d <= today + ahead; d++) {
    if (have.has(d)) { console.log(`Daily #${d}: already stored`); continue; }
    const t0 = Date.now(), row = serverDaily(secret, d, iters);
    row.ghosts = ghostsOf(row); row.medals = medalsOf(row);
    await call('POST', 'days', row, { Prefer: 'resolution=ignore-duplicates,return=minimal' });
    console.log(`Daily #${d}: stored, opens ${row.opens_at}, ${row.track.pts.length} points, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  for (const r of await call('GET', 'days?select=day,track,pro&ghosts=is.null&order=day')) {
    await call('PATCH', `days?day=eq.${r.day}`, { ghosts: ghostsOf(r) }, { Prefer: 'return=minimal' });
    console.log(`Daily #${r.day}: pro ghosts added`);
  }
  for (const r of await call('GET', 'days?select=day,track,pro&medals=is.null&order=day')) {
    await call('PATCH', `days?day=eq.${r.day}`, { medals: medalsOf(r) }, { Prefer: 'return=minimal' });
    console.log(`Daily #${r.day}: medal times added`);
  }
  // A closed day keeps its ghosts (its board was run on the old core). Only the ghosts are redone: the pro line is
  // optimised on the ideal lap, which slide physics doesn't touch; a change to the track generator or the ideal lap
  // would need those days stored again instead.
  const core = coreHash();
  for (const r of await call('GET', `days?select=day,track,pro,core&day=gte.${today}&core=neq.${core}&order=day`)) {
    await call('PATCH', `days?day=eq.${r.day}`, { ghosts: ghostsOf(r), medals: medalsOf(r), core }, { Prefer: 'return=minimal' });
    console.log(`Daily #${r.day}: pro ghosts and medal times redone for core ${core} (was ${r.core})`);
  }
  await call('POST', 'rpc/cleanup', {});
  console.log('cleanup done');
})().catch(e => { console.error(e.message); process.exit(1); });
