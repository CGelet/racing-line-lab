// Renders the link-preview image (src/og.png, 1200x630) that chat apps and social sites show when someone pastes a
// playracingline.com link. Drawn from the real game: Ardena's track and its Pro line, coloured by the speed the
// physics core gives it. Run by hand after a look change: node tools/og-image.js  (needs Playwright's Chromium; set
// CHROME_PATH to use a different browser binary). The PNG is committed; the build only copies it.
'use strict';
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const C = require('../src/core.js');

const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'src', 'og.png');
const W = 1200, H = 630;

C.setTrack('ardena'); C.setCar('gt'); C.setAero('medium');
const cl = C.center, ln = C.buildLine(C.pro), v = C.ideal(ln, { loop: true }).v;

// fit the circuit into the right-hand box
const box = { x: 610, y: 40, w: 550, h: 550 };
let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
for (let i = 0; i < cl.n; i++) { x0 = Math.min(x0, cl.x[i]); x1 = Math.max(x1, cl.x[i]); y0 = Math.min(y0, cl.y[i]); y1 = Math.max(y1, cl.y[i]); }
const pad = C.W, sc = Math.min(box.w / (x1 - x0 + 2 * pad), box.h / (y1 - y0 + 2 * pad));
const ox = box.x + (box.w - (x1 - x0) * sc) / 2 - x0 * sc, oy = box.y + (box.h - (y1 - y0) * sc) / 2 - y0 * sc;
const P = (x, y) => `${(ox + x * sc).toFixed(1)},${(oy + y * sc).toFixed(1)}`;
const loop = (xs, ys, n) => 'M' + Array.from({ length: n }, (_, i) => P(xs[i], ys[i])).join('L') + 'Z';

// speed colours: slow red, through orange and yellow, to fast green (the game's palette)
let vmin = 1e9, vmax = 0;
for (let i = 0; i < ln.n; i++) { vmin = Math.min(vmin, v[i]); vmax = Math.max(vmax, v[i]); }
const stops = [[255, 64, 64], [255, 154, 31], [255, 212, 0], [47, 208, 122]];
function col(s) {
  const t = Math.max(0, Math.min(1, (s - vmin) / (vmax - vmin))) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(t)), f = t - i;
  return 'rgb(' + stops[i].map((a, k) => Math.round(a + (stops[i + 1][k] - a) * f)).join(',') + ')';
}
const segs = [];
for (let i = 0; i < ln.n; i += 2) {
  const j = (i + 3) % ln.n;
  segs.push(`<path d="M${P(ln.x[i], ln.y[i])}L${P(ln.x[(i + 1) % ln.n], ln.y[(i + 1) % ln.n])}L${P(ln.x[j], ln.y[j])}" stroke="${col(v[i])}"/>`);
}
// the car, braking into the first hairpin area
const ci = Math.round(ln.n * 0.06), cx = ox + ln.x[ci] * sc, cy = oy + ln.y[ci] * sc;
const font = f => 'data:font/woff2;base64,' + fs.readFileSync(path.join(ROOT, 'src', 'fonts', f)).toString('base64');
const tw = C.W * sc;

const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@font-face{font-family:T;font-weight:700;src:url(${font('titillium-700-latin.woff2')})}
@font-face{font-family:T;font-weight:600;src:url(${font('titillium-600-latin.woff2')})}
@font-face{font-family:I;src:url(${font('inter-latin.woff2')})}
html,body{margin:0;width:${W}px;height:${H}px;background:#090b0e;overflow:hidden}
body{position:relative;font-family:I,sans-serif;color:#eef1f4}
.glow{position:absolute;inset:0;background:radial-gradient(700px 520px at 860px 320px,rgba(255,212,0,.10),transparent 70%),radial-gradient(500px 400px at 120px 600px,rgba(58,160,255,.07),transparent 70%)}
svg{position:absolute;left:0;top:0}
.txt{position:absolute;left:72px;top:0;bottom:0;width:520px;display:flex;flex-direction:column;justify-content:center}
.logo{width:64px;height:64px;border-radius:16px;background:#ffd400;display:grid;place-items:center;margin-bottom:28px}
h1{font-family:T;font-weight:700;font-size:84px;line-height:.95;margin:0;letter-spacing:-1px}
h1 b{color:#ffd400}
p{font-size:28px;line-height:1.35;color:#c7ced6;margin:26px 0 0}
.chips{display:flex;gap:9px;margin-top:34px;white-space:nowrap}
.chip{font-family:T;font-weight:600;font-size:19px;padding:6px 13px;border-radius:999px;border:1px solid #2c323c;background:#12151a;color:#eef1f4}
.url{font-family:T;font-weight:600;font-size:24px;color:#8e97a2;margin-top:34px;letter-spacing:.5px}
</style></head><body><div class="glow"></div>
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <path d="${loop(cl.x, cl.y, cl.n)}" fill="none" stroke="#3a414c" stroke-width="${(tw + 6).toFixed(1)}" stroke-linejoin="round"/>
  <path d="${loop(cl.x, cl.y, cl.n)}" fill="none" stroke="#1d2128" stroke-width="${tw.toFixed(1)}" stroke-linejoin="round"/>
  <path d="${loop(cl.x, cl.y, cl.n)}" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="1.5" stroke-dasharray="10 12"/>
  <g fill="none" stroke-width="${Math.max(4, tw * 0.34).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round">${segs.join('')}</g>
  <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="11" fill="#ff4040" stroke="#111" stroke-width="3.5"/>
</svg>
<div class="txt">
  <div class="logo"><svg width="46" height="46" viewBox="0 0 32 32" style="position:static"><path d="M6 23.5c5-.8 7.5-4.2 10-8.2S21 8.5 26 8.5" fill="none" stroke="#111" stroke-width="3.6" stroke-linecap="round"/><circle cx="16" cy="15.3" r="3.6" fill="#ff4040" stroke="#111" stroke-width="1.8"/></svg></div>
  <h1>Racing<br>Line <b>Lab</b></h1>
  <p>Draw the racing line, set your braking points, and chase the Pro lap.</p>
  <div class="chips"><span class="chip">New daily circuit</span><span class="chip">Leaderboards</span><span class="chip">Free in your browser</span></div>
  <div class="url">playracingline.com</div>
</div></body></html>`;

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: OUT, type: 'png' });
  await browser.close();
  console.log('wrote', path.relative(ROOT, OUT), (fs.statSync(OUT).size / 1024).toFixed(0) + ' KB');
})();
