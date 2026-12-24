// Supabase Edge Function (Deno): the in-game feedback form. Deployed by .github/workflows/supabase.yml.
// It only adds the daily-salted rate-limit key (the IP itself is never stored) and hands over to send_feedback().
import { createClient } from 'npm:@supabase/supabase-js@2';

const ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',');   // https://playracingline.com
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

async function hmac(key: string, msg: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)))].map(b => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async req => {
  const origin = req.headers.get('Origin') ?? '';
  const cors: Record<string, string> = ORIGINS.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' } : {};
  if (req.method === 'OPTIONS') return new Response(null, { status: cors['Access-Control-Allow-Origin'] ? 204 : 403, headers: cors });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...cors } });
  try {
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
    const raw = await req.text();
    if (raw.length > 12000) return json({ error: 'Too large' }, 413);
    const f = JSON.parse(raw);
    if (!['bug', 'idea', 'other'].includes(f.kind)) return json({ error: 'Pick bug, idea or other' }, 400);
    const message = String(f.message ?? '').trim();
    if (message.length < 10 || message.length > 1000) return json({ error: 'Messages are 10 to 1,000 characters' }, 400);
    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
    const salt = await hmac(Deno.env.get('RLL_SECRET')!, new Date().toISOString().slice(0, 10));
    const key = (await hmac(salt, ip)).slice(0, 32);
    const ctx = f.context && typeof f.context === 'object' ? f.context : {};
    const { error } = await db.rpc('send_feedback', { k: key, f: {
      kind: f.kind, message, name: String(f.name ?? '').replace(/\p{C}/gu, '').slice(0, 18), plan: String(f.plan ?? '').slice(0, 8192),
      context: { core: String(ctx.core ?? '').slice(0, 16), screen: String(ctx.screen ?? '').slice(0, 20), track: String(ctx.track ?? '').slice(0, 32),
        car: String(ctx.car ?? '').slice(0, 10), aero: String(ctx.aero ?? '').slice(0, 10), viewport: String(ctx.viewport ?? '').slice(0, 20), browser: String(ctx.browser ?? '').slice(0, 160) } } });
    if (error) return json({ error: /rate limited/.test(error.message) ? 'Thanks! That is plenty for this hour.' : 'Could not send, try again later' }, /rate limited/.test(error.message) ? 429 : 500);
    return json({ ok: true });
  } catch {
    return json({ error: 'Could not send, try again later' }, 500);
  }
});
