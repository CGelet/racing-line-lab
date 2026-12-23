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
const out = shell.replace(MARK, () => core).replace('/*DAILY*/', () => daily);
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'index.html'), out);
console.log(`dist/index.html written (${(out.length / 1024).toFixed(1)} KB)`);
