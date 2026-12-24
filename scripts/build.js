// Builds dist/index.html: one self-contained page with the physics core inlined into the app shell.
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
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'index.html'), out);
console.log(`dist/index.html written (${(out.length / 1024).toFixed(1)} KB, leaderboard: ${lbCfg ? (lbCfg.mock ? 'preview data' : lbCfg.url) : 'off'})`);
