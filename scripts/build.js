// Builds dist/index.html: one self-contained page with the physics core inlined into the app shell, plus
// dist/fonts (optional: the page falls back to system fonts) and dist/_headers (security headers for Cloudflare Pages).
// The single-file output is deliberate: it runs from file://, any static host, or as a Claude artifact.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const shell = fs.readFileSync(path.join(root, 'src', 'app.html'), 'utf8');
const core = fs.readFileSync(path.join(root, 'src', 'core.js'), 'utf8');

const MARK = '/*CORE*/';
if (shell.split(MARK).length !== 2) throw new Error(`src/app.html must contain exactly one ${MARK} placeholder`);
// Inline as-is. A literal "</script" inside core.js would end the script tag early.
if (/<\/script/i.test(core)) throw new Error('src/core.js must not contain "</script"');

// precomputed daily pro lines (tools/daily-lines.js); the game works without them, just slower on first open
const dailyFile = path.join(root, 'src', 'daily-pro.js');
const daily = fs.existsSync(dailyFile) ? fs.readFileSync(dailyFile, 'utf8') : '';
if (shell.split('/*DAILY*/').length !== 2) throw new Error('src/app.html must contain exactly one /*DAILY*/ placeholder');
// Leaderboard backend, from the environment (Cloudflare Pages build settings): RLL_SUPABASE_URL + RLL_SUPABASE_ANON
// (both public: the anon key only reaches what Row Level Security allows). RLL_LB_MOCK=1 builds a preview with made-up
// drivers instead. With neither, the leaderboard and feedback stay hidden.
const env = process.env;
const lbCfg = env.RLL_LB_MOCK === '1' ? { mock: true }
  : env.RLL_SUPABASE_URL && env.RLL_SUPABASE_ANON ? { url: env.RLL_SUPABASE_URL.replace(/\/+$/, ''), anon: env.RLL_SUPABASE_ANON } : null;
if (lbCfg && lbCfg.url && !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(lbCfg.url)) throw new Error('RLL_SUPABASE_URL must look like https://<ref>.supabase.co');
// short hash of the core: the leaderboard server refuses plans scored by a different version
const coreHash = require('crypto').createHash('sha256').update(core).digest('hex').slice(0, 12);
for (const m of ['/*LBCFG*/null', "/*COREHASH*/''"]) if (shell.split(m).length !== 2) throw new Error(`src/app.html must contain exactly one ${m}`);
const out = shell.replace(MARK, () => core).replace('/*DAILY*/', () => daily)
  .replace('/*LBCFG*/null', () => JSON.stringify(lbCfg)).replace("/*COREHASH*/''", () => JSON.stringify(coreHash));
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(path.join(dist, 'index.html'), out);
// Fonts are served next to the page (src/fonts/README.txt).
fs.cpSync(path.join(root, 'src', 'fonts'), path.join(dist, 'fonts'), { recursive: true });
// The link-preview image chat apps show for a pasted link (drawn by tools/og-image.js).
fs.copyFileSync(path.join(root, 'src', 'og.png'), path.join(dist, 'og.png'));
// The player-facing update log (generated from docs/updates.md by tools/changelog.js), at /updates.html.
fs.copyFileSync(path.join(root, 'src', 'updates.html'), path.join(dist, 'updates.html'));

// Security headers for Cloudflare Pages (dist/_headers; GitHub Pages ignores the file). The Content-Security-Policy
// allows exactly this build's two inline scripts (by hash, no 'unsafe-inline'), its own fonts, data: icons and, when
// the leaderboard is on, the Supabase project; nothing else loads or connects. It's sent as a header, not a <meta>
// tag, so the same page still runs where a host adds its own scripts (a Claude artifact). frame-ancestors stops other
// sites from framing the game (clickjacking). Cloudflare's bot-detection snippet (an inline script that changes on
// every request) stays blocked: allowing it would need 'unsafe-inline', and players don't need it.
const scripts = [...out.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
if (scripts.length !== 2) throw new Error(`expected 2 inline scripts, found ${scripts.length}: update the CSP in scripts/build.js`);
const hash = s => `'sha256-${require('crypto').createHash('sha256').update(s).digest('base64')}'`;
const csp = [
  "default-src 'none'",
  // Cloudflare Web Analytics (cookieless visitor counts): Cloudflare Pages adds its beacon script to the page.
  `script-src ${scripts.map(hash).join(' ')} https://static.cloudflareinsights.com`,
  "style-src 'self' 'unsafe-inline'",              // style="" attributes and the inline <style>; styles can't run code
  "font-src 'self'",
  "img-src 'self' data:",
  `connect-src 'self' https://cloudflareinsights.com${lbCfg && lbCfg.url ? ' ' + lbCfg.url : ''}`,
  "manifest-src 'self'",
  "base-uri 'none'", "form-action 'none'", "object-src 'none'", "frame-ancestors 'none'",
].join('; ');
fs.writeFileSync(path.join(dist, '_headers'), `/*
  Content-Security-Policy: ${csp}
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Cross-Origin-Opener-Policy: same-origin
  Strict-Transport-Security: max-age=31536000
/fonts/*
  Cache-Control: public, max-age=2592000
`);
console.log(`dist/index.html written (${(out.length / 1024).toFixed(1)} KB, leaderboard: ${lbCfg ? (lbCfg.mock ? 'preview data' : lbCfg.url) : 'off'})`);
