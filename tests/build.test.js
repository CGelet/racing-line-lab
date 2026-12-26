// The built page and its security headers (scripts/build.js): the CSP must allow exactly the page's inline scripts,
// and the page must load nothing from other sites (fonts are self-hosted).
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.join(__dirname, '..'), dist = path.join(root, 'dist');

function build(env) {
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build.js')], { env: { PATH: process.env.PATH, ...env }, stdio: 'pipe' });
  return { html: fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), headers: fs.readFileSync(path.join(dist, '_headers'), 'utf8') };
}
const cspOf = h => (/Content-Security-Policy: (.*)/.exec(h) || [])[1] || '';

test('CSP hashes match the inline scripts, with no unsafe-inline or eval for scripts (only Cloudflare\'s analytics beacon besides)', () => {
  const { html, headers } = build({});
  const csp = cspOf(headers), scriptSrc = /script-src ([^;]*)/.exec(csp)[1];
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.ok(scripts.length >= 1);
  for (const s of scripts) assert.ok(scriptSrc.includes(`'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`), 'script hash missing from CSP');
  assert.ok(!/unsafe-inline|unsafe-eval/.test(scriptSrc));
  for (const d of ["default-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "object-src 'none'", "connect-src 'self' https://cloudflareinsights.com;"]) assert.ok((csp + ';').includes(d), d);
  assert.match(headers, /X-Frame-Options: DENY/);
  assert.ok(!/<script[^>]+src=/.test(html), 'no external scripts');
});

test('the leaderboard build may connect to its Supabase project and nowhere else', () => {
  const url = 'https://abcdefghijklmnop.supabase.co';
  const { headers } = build({ RLL_SUPABASE_URL: url, RLL_SUPABASE_ANON: 'x' });
  assert.match(cspOf(headers), new RegExp(`connect-src 'self' https://cloudflareinsights\\.com ${url.replace(/\./g, '\\.')};`));
  build({});   // leave dist as the default build
});

test('the page loads no third-party resources and ships its fonts', () => {
  const { html } = build({});
  const ext = [...html.matchAll(/(?:src|href)=["']?(https?:\/\/[^"' >]+)/g)].map(m => m[1]);
  assert.deepStrictEqual(ext, [], 'external resource: ' + ext.join(', '));
  assert.ok(!/fonts\.googleapis|fonts\.gstatic/.test(html));
  for (const f of html.matchAll(/url\(fonts\/([^)]+)\)/g)) assert.ok(fs.existsSync(path.join(dist, 'fonts', f[1])), f[1]);
});

test('link previews: Open Graph tags point at the preview image, which the build ships at 1200x630', () => {
  const { html } = build({});
  assert.match(html, /<meta property="og:image" content="https:\/\/playracingline\.com\/og\.png">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  for (const k of ['og:title', 'og:description', 'og:url']) assert.match(html, new RegExp(`<meta property="${k}" content="[^"]+">`), k);
  const png = fs.readFileSync(path.join(dist, 'og.png'));
  assert.strictEqual(png.readUInt32BE(16), 1200); assert.strictEqual(png.readUInt32BE(20), 630);
  assert.ok(png.length < 600 * 1024, 'small enough for chat apps');
});
