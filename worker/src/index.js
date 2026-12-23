// Daily leaderboard Worker: design sketch for docs/leaderboard.md. Not built, tested or deployed.
// Assumes src/core.js exports scorePlan(track, car, aero, plan) and decodePlan(fmt, code) (prerequisite 3 in the doc)
// and that the build bundles it as ./core.js together with CORE_HASH, the short hash of that file.
import { CORE, CORE_HASH } from './core.js';

const CARS = ['gt', 'formula', 'hatch'], AEROS = ['low', 'medium', 'high'];
const DAY0 = Date.UTC(2026, 11, 23);                         // Daily #1, as DAILY_EPOCH in src/app.html
// Day N is somebody's "today" from 00:00 at UTC+14 to 24:00 at UTC-12.
const opensAt = n => DAY0 + (n - 1) * 864e5 - 14 * 36e5, closesAt = n => DAY0 + n * 864e5 + 12 * 36e5;

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin');
    const cors = origin === env.ALLOWED_ORIGIN ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {};
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...cors } });
    if (req.method === 'OPTIONS') return new Response(null, { status: cors['Access-Control-Allow-Origin'] ? 204 : 403,
      headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Max-Age': '86400' } });
    const url = new URL(req.url);
    try {
      if (req.method === 'POST' && url.pathname === '/v1/runs') return json(await submit(req, env));
      if (req.method === 'GET' && url.pathname === '/v1/board') return json(await board(url, env));
      if (req.method === 'GET' && url.pathname === '/v1/me') return json(await me(url, env));
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: e.expose ? e.message : 'server error' }, e.status || 500);
    }
  },
  async scheduled(_ev, env) {                                  // daily cleanup
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM runs WHERE created_at < ?').bind(now - 90 * 864e5),
      env.DB.prepare('DELETE FROM rate WHERE hour < ?').bind(Math.floor(now / 36e5) - 48)
    ]);
  }
};

const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });

async function hmac(keyText, msg) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(keyText), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg)))].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function rateLimit(req, env) {
  const ip = req.headers.get('CF-Connecting-IP') || '';
  const salt = await hmac(env.RLL_SECRET, new Date().toISOString().slice(0, 10));    // new every UTC day
  const key = (await hmac(salt, ip)).slice(0, 32), hour = Math.floor(Date.now() / 36e5);
  const row = await env.DB.prepare('INSERT INTO rate (key, hour, count) VALUES (?, ?, 1) ON CONFLICT (key, hour) DO UPDATE SET count = count + 1 RETURNING count')
    .bind(key, hour).first();
  if (row.count > 30) throw fail(429, 'Too many submissions, try again in an hour.');
}

const cleanName = s => String(s || '').replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 18) || 'Driver';

async function submit(req, env) {
  const raw = await req.text();
  if (raw.length > 8192) throw fail(413, 'Plan too large.');
  let b; try { b = JSON.parse(raw); } catch (e) { throw fail(400, 'Bad JSON.'); }
  const day = b.day | 0, now = Date.now();
  if (!(day >= 1) || now < opensAt(day) || now > closesAt(day)) throw fail(400, `Daily #${day} isn't open.`);
  if (!CARS.includes(b.car) || !AEROS.includes(b.aero)) throw fail(400, 'Unknown car or downforce.');
  if (b.core !== CORE_HASH) throw fail(409, 'The game was updated. Reload the page and run the lap again.');   // sketch: the real one keeps the previous core too
  if (typeof b.player !== 'string' || !/^[A-Za-z0-9_-]{8,32}$/.test(b.player)) throw fail(400, 'Bad player id.');
  await rateLimit(req, env);

  const plan = CORE.decodePlan(b.fmt, b.code, day);            // throws on a malformed plan; applies the game's clamps
  const r = CORE.scorePlan({ day }, b.car, b.aero, plan);      // the same function the game ran
  if (r.dnf) throw fail(422, 'That plan doesn\'t finish the lap.');
  const official = { time: String(r.time), splits: r.splits.map(String), spins: r.spins };
  const c = b.claimed || {};
  const same = c.time === official.time && c.spins === official.spins && JSON.stringify(c.splits) === JSON.stringify(official.splits);
  const status = same ? 'ok' : 'mismatch';

  await env.DB.prepare(`INSERT INTO runs (day, car, aero, player, name, fmt, core, code, time, time_ms, splits, spins, status, detail, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
      ON CONFLICT (day, car, player) DO UPDATE SET aero = ?3, name = ?5, fmt = ?6, core = ?7, code = ?8, time = ?9, time_ms = ?10, splits = ?11,
        spins = ?12, status = ?13, detail = ?14, created_at = ?15
      WHERE ?10 < runs.time_ms OR (?10 = runs.time_ms AND CAST(?9 AS REAL) < CAST(runs.time AS REAL))`)
    .bind(day, b.car, b.aero, b.player, cleanName(b.name), b.fmt, CORE_HASH, b.code, official.time, Math.round(r.time * 1000),
      JSON.stringify(official.splits), official.spins, status, same ? null : JSON.stringify(c), now).run();
  if (!same) console.log(JSON.stringify({ mismatch: true, day, car: b.car, core: CORE_HASH, claimed: c, official }));   // shows in Workers logs
  return { status, official, ...(await rankOf(env, day, b.car, b.player)) };
}

async function board(url, env) {
  const day = +url.searchParams.get('day') | 0, car = url.searchParams.get('car'), limit = Math.min(100, Math.max(1, +url.searchParams.get('limit') || 50));
  if (!CARS.includes(car)) throw fail(400, 'Unknown car.');
  const { results } = await env.DB.prepare(`SELECT name, time, splits, aero FROM runs WHERE day = ? AND car = ? AND status IN ('ok','mismatch')
      ORDER BY time_ms, time, created_at LIMIT ?`).bind(day, car, limit).all();
  return { day, car, closes_at: closesAt(day), rows: results.map((x, i) => ({ rank: i + 1, ...x, splits: JSON.parse(x.splits) })) };
}

async function rankOf(env, day, car, player) {
  const mine = await env.DB.prepare('SELECT time, time_ms, splits, created_at FROM runs WHERE day = ? AND car = ? AND player = ?').bind(day, car, player).first();
  if (!mine) return { rank: null, of: null };
  const n = await env.DB.prepare(`SELECT
      (SELECT COUNT(*) FROM runs WHERE day = ?1 AND car = ?2 AND status IN ('ok','mismatch') AND (time_ms < ?3 OR (time_ms = ?3 AND created_at < ?4))) AS ahead,
      (SELECT COUNT(*) FROM runs WHERE day = ?1 AND car = ?2 AND status IN ('ok','mismatch')) AS total`).bind(day, car, mine.time_ms, mine.created_at).first();
  return { rank: n.ahead + 1, of: n.total, best: { time: mine.time, splits: JSON.parse(mine.splits) } };
}

async function me(url, env) {
  const day = +url.searchParams.get('day') | 0, car = url.searchParams.get('car'), player = url.searchParams.get('player') || '';
  if (!CARS.includes(car)) throw fail(400, 'Unknown car.');
  return rankOf(env, day, car, player);
}
