// End-to-end checks of the built page: time trial, race, zooming during a run, markers, challenge codes.
const { test, expect } = require('@playwright/test');
const path = require('path');
const URL = 'file://' + path.join(__dirname, '..', 'dist', 'index.html');

// Screen position of centerline sample `i` at the default (fit) zoom. Mirrors bounds()/camera in src/app.html.
async function trackPoint(page, i) {
  return page.evaluate((i) => {
    const c = CORE.center; let a = 1e9, b = 1e9, cc = -1e9, d = -1e9;
    for (let k = 0; k < c.n; k++) { a = Math.min(a, c.x[k]); b = Math.min(b, c.y[k]); cc = Math.max(cc, c.x[k]); d = Math.max(d, c.y[k]); }
    const m = CORE.W + 14; a -= m; b -= m; cc += m; d += m;
    const r = document.getElementById('cv').getBoundingClientRect(), sc = Math.min(r.width / (cc - a), r.height / (d - b));
    return { x: r.left + (c.x[i] - (a + cc) / 2) * sc + r.width / 2, y: r.top + (c.y[i] - (b + d) / 2) * sc + r.height / 2 };
  }, i);
}
function watchErrors(page) {
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.addInitScript(() => addEventListener('error', e => { (window.__errs = window.__errs || []).push(e.message); }));
  return async () => [...errs, ...(await page.evaluate(() => window.__errs || []))];
}
async function press(page, sel) { const t = test.info().project.name === 'phone'; t ? await page.tap(sel) : await page.click(sel); }

test('loads and draws the circuit', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
  await expect(page.locator('#stats')).toContainText('Potential');
  const drawn = await page.evaluate(() => { const c = document.getElementById('cv'); return c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data[3] > 0; });
  expect(drawn).toBe(true);
  expect(await errors()).toEqual([]);
});

test('every visit opens on the daily, and the other tracks keep their saved lines', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
  await expect(page.locator('[data-trk=daily]')).toHaveAttribute('aria-pressed', 'true');
  await press(page, '[data-trk=ardena]');
  await expect(page.locator('[data-trk=ardena]')).toHaveAttribute('aria-pressed', 'true');
  // a returning player who last edited Ardena: their line is saved and Ardena was their last track
  const mine = await page.evaluate(() => {
    const p = JSON.parse(RLL_TEST.ctrl()); p[3][0] += 2;
    const s = JSON.parse(localStorage.getItem('racing-line-lab-v1'));
    s.track = 'ardena'; s.plans.ardena = { ctrl: p, marks: [] };
    localStorage.setItem('racing-line-lab-v1', JSON.stringify(s));
    return JSON.stringify(p);
  });
  await page.reload();
  await expect(page.locator('[data-trk=daily]')).toHaveAttribute('aria-pressed', 'true');
  await press(page, '[data-trk=ardena]');
  expect(JSON.parse(await page.evaluate(() => RLL_TEST.ctrl()))[3]).toEqual(JSON.parse(mine)[3]);   // the edited node came back
  expect(await errors()).toEqual([]);
});

test('medal times: the page and tools/medal-refs.js (what the server stores for an open daily) agree exactly', async ({ page }) => {
  test.skip(test.info().project.name === 'phone', 'same maths on any screen');
  const C = require('../src/core.js'), D = require('../src/daily-pro.js'), { medalRefs } = require('../tools/medal-refs.js');
  await page.goto(URL);
  for (const car of ['gt', 'formula', 'hatch']) {
    await page.click(`[data-car=${car}]`);
    const got = await page.evaluate(() => RLL_TEST.medals());
    const code = D.days[got.day - D.first], t = C.dailyTrack(got.day, C.dailyHint(code)), R = medalRefs(t, C.dailyDecode(t, code))[car];
    expect(got.times).toEqual([1.04, 1.10, 1.18].map(f => +(R.t * f).toFixed(1)));
    expect(got.sec).toEqual(R.sec);
  }
});

test('time trial lap runs to a result', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
  await press(page, '[data-spd="4"]'); await press(page, '#go');
  await expect(page.locator('#result')).toHaveClass(/on/, { timeout: 45_000 });
  await expect(page.locator('#rT')).toContainText(/s$|DNF/);
  expect(await errors()).toEqual([]);
});

test('line history: laps are kept with their times, saved lines keep their name, and loading one brings it back', async ({ page }) => {
  const errors = watchErrors(page), phone = test.info().project.name === 'phone';
  await page.goto(URL);
  // save the untouched line by name, without running it
  await press(page, '#linesBtn');
  await expect(page.locator('#lnList')).toContainText('No lines yet');
  await page.fill('#lnName', 'plain'); await press(page, '#lnKeep');
  await expect(page.locator('.lnrow')).toHaveCount(1);
  await expect(page.locator('.lnrow').first()).toContainText('Not run');
  await press(page, '#ln [data-close]');
  // add a corner marker and run that line
  await press(page, '[data-mode=corner]');
  const p = await trackPoint(page, 960);
  phone ? await page.touchscreen.tap(p.x, p.y) : await page.mouse.click(p.x, p.y);
  await expect.poll(() => page.evaluate(() => RLL_TEST.marks().length)).toBe(1);
  await page.keyboard.press('Escape');
  await press(page, '[data-spd="4"]'); await press(page, '#go');
  await expect(page.locator('#result')).toHaveClass(/on/, { timeout: 45_000 });
  const shown = (await page.locator('#rT').textContent()).replace(' s', '');
  await press(page, '#rClose');
  await press(page, '#linesBtn');
  await expect(page.locator('.lnrow')).toHaveCount(2);
  const ran = page.locator('.lnrow.cur');
  await expect(ran).toContainText('on the map now');
  if (/^\d/.test(shown)) expect(parseFloat(await ran.locator('.tm').textContent()).toFixed(2)).toBe(shown);
  // history survives a reload, then load the saved line: the marker goes again
  await page.reload();
  await press(page, '#linesBtn');
  await expect(page.locator('.lnrow')).toHaveCount(2);
  await press(page, '.lnrow:has-text("plain") [data-a=load]');
  await expect(page.locator('#ln')).toBeHidden();
  expect(await page.evaluate(() => RLL_TEST.marks().length)).toBe(0);
  expect(await errors()).toEqual([]);
});

test('race mode and pass markers are hidden', async ({ page }) => {
  await page.goto(URL);
  for (const sel of ['[data-gm=race]', '[data-gm=tt]', '[data-mode=pass]']) await expect(page.locator(sel)).toBeHidden();
  await expect(page.locator('[data-mode=corner]')).toBeVisible();
});

// Race mode is hidden (RACE_ON = false) but kept working: this unhides it for the test.
test('one-lap race finishes with a results table', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
  await page.evaluate(() => document.body.classList.remove('no-race'));
  await press(page, '[data-gm=race]'); await press(page, '[data-laps="1"]'); await press(page, '[data-spd="4"]'); await press(page, '#go');
  await expect(page.locator('#tower')).toHaveClass(/on/);
  await expect(page.locator('#result')).toHaveClass(/on/, { timeout: 45_000 });
  await expect(page.locator('#rTable tr')).toHaveCount(4);
  expect(await errors()).toEqual([]);
});

test('zooming in and then starting a run keeps the map drawn correctly', async ({ page }) => {
  test.skip(test.info().project.name === 'phone', 'uses the mouse wheel');
  const errors = watchErrors(page);
  await page.goto(URL);
  await page.locator('#stage').scrollIntoViewIfNeeded();
  const p = await trackPoint(page, 1040); await page.mouse.move(p.x, p.y);
  for (let k = 0; k < 4; k++) await page.mouse.wheel(0, -250);
  await page.click('#go'); await page.waitForTimeout(600);
  // the camera must stay valid while it follows the car (it once went NaN and shrank the map)
  const cam = await page.evaluate(() => RLL_TEST.camera());
  expect(Object.values(cam).every(Number.isFinite)).toBe(true);
  expect(cam.z).toBeGreaterThan(1.15);
  const before = cam;
  await page.click('#zOut'); await page.waitForTimeout(200);
  expect((await page.evaluate(() => RLL_TEST.camera())).z).toBeLessThan(before.z);
  await page.click('#go');
  expect(await errors()).toEqual([]);
});

test('tapping the line in corner mode opens the corner editor with projected speeds', async ({ page }) => {
  await page.goto(URL);
  await press(page, '[data-mode=corner]');
  const p = await trackPoint(page, 960);
  test.info().project.name === 'phone' ? await page.touchscreen.tap(p.x, p.y) : await page.mouse.click(p.x, p.y);
  const editor = test.info().project.name === 'phone' ? page.locator('#sheet') : page.locator('#insp');
  await expect(editor).toContainText('Arrive');
  await expect(page.locator('#pL')).not.toHaveText('–');
});

test('phone corner editing: the marker stays above the sheet, a wobbly tap does not move it, delete needs two taps and can be undone', async ({ page }) => {
  test.skip(test.info().project.name !== 'phone', 'touch editor');
  const errors = watchErrors(page);
  await page.goto(URL);
  await press(page, '[data-mode=corner]');
  const p = await trackPoint(page, 0);                    // the start straight runs along the bottom of the map
  await page.touchscreen.tap(p.x, p.y);
  await expect(page.locator('#sheet')).toContainText('Arrive');
  await page.waitForTimeout(300);
  const sheetTop = (await page.locator('#sheet').boundingBox()).y;
  let m = await page.evaluate(() => RLL_TEST.markXY(0));
  expect(m.y).toBeLessThan(sheetTop - 12);                // the map scrolled so the marker isn't hidden under the sheet
  // a tap that drifts a few pixels selects the marker without moving it
  await press(page, '#done');
  m = await page.evaluate(() => RLL_TEST.markXY(0));
  const u0 = (await page.evaluate(() => RLL_TEST.marks()))[0].u;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', m.x + 6, m.y - 6); await touch('touchMove', m.x + 9, m.y - 4); await touch('touchEnd');
  await expect(page.locator('#sheet')).toHaveClass(/on/);
  expect((await page.evaluate(() => RLL_TEST.marks()))[0].u).toBe(u0);
  // delete: the first tap only arms it (taps within 450 ms of a map touch are ignored as ghost clicks)
  await page.waitForTimeout(500);
  await press(page, '#del');
  await expect(page.locator('#del')).toContainText('Tap again');
  expect(await page.evaluate(() => RLL_TEST.marks().length)).toBe(1);
  await press(page, '#del');
  expect(await page.evaluate(() => RLL_TEST.marks().length)).toBe(0);
  await expect(page.locator('#toast')).toContainText('Corner deleted');
  await press(page, '#toastUndo');
  expect(await page.evaluate(() => RLL_TEST.marks().length)).toBe(1);
  expect(await errors()).toEqual([]);
});

test('phone full screen: the map fills the screen with the tools on it, the speed trace toggles, and exit puts everything back', async ({ page }) => {
  test.skip(test.info().project.name !== 'phone', 'phone layout');
  const errors = watchErrors(page);
  await page.goto(URL);
  await press(page, '#fsBtn');
  const vp = page.viewportSize(), box = await page.locator('#stage').boundingBox();
  expect(Math.round(box.width)).toBe(vp.width); expect(Math.round(box.height)).toBe(vp.height);
  expect(await page.locator('#stage .ctl #go').count()).toBe(1);               // Run lap is on the map
  await expect(page.locator('#fsName')).toContainText('Daily');
  await expect(page.locator('#trace')).toBeHidden();
  await press(page, '#fsMore'); await press(page, '#fsGr');
  await expect(page.locator('#trace')).toBeVisible();
  await press(page, '#fsExit');
  expect(await page.locator('#stage .ctl').count()).toBe(0);
  expect((await page.locator('#stage').boundingBox()).height).toBeLessThan(vp.height);
  expect(await errors()).toEqual([]);
});

test('phone line handles: dragging near a handle pans the map; a handle moves only after a tap picks it', async ({ page }) => {
  test.skip(test.info().project.name !== 'phone', 'touch editing');
  const errors = watchErrors(page);
  await page.goto(URL);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const swipe = async (x, y) => { await touch('touchStart', x, y); for (let s = 1; s <= 6; s++) await touch('touchMove', x + s * 8, y + s * 4); await touch('touchEnd'); };
  await page.locator('#stage').scrollIntoViewIfNeeded();
  // a handle that's on screen with nothing over it (header height, and so the map's position, depends on fonts)
  const k = await page.evaluate(() => { const n = JSON.parse(RLL_TEST.ctrl()).length;
    for (let j = 1; j < n; j++) { const h = RLL_TEST.ctrlXY(j); if (h.y > 40 && h.y < innerHeight - 40 && h.x > 30 && h.x < innerWidth - 30 && [[0, 0], [60, 30]].every(([dx, dy]) => document.elementFromPoint(h.x + dx, h.y + dy) === document.getElementById('cv'))) return j; }
    return -1; });
  expect(k).toBeGreaterThan(0);
  const before = await page.evaluate(() => RLL_TEST.ctrl());
  let h = await page.evaluate(k => RLL_TEST.ctrlXY(k), k);
  await swipe(h.x + 4, h.y + 3);                                   // right on the handle, but not picked: pans
  expect(await page.evaluate(() => RLL_TEST.ctrl())).toBe(before);
  await page.locator('#zFit').tap(); await page.waitForTimeout(300);
  h = await page.evaluate(k => RLL_TEST.ctrlXY(k), k);
  await page.touchscreen.tap(h.x, h.y); await page.waitForTimeout(400);   // pick it
  await swipe(h.x, h.y);                                           // now it drags
  const after = JSON.parse(await page.evaluate(() => RLL_TEST.ctrl())), was = JSON.parse(before);
  expect(Math.hypot(after[k][0] - was[k][0], after[k][1] - was[k][1])).toBeGreaterThan(5);
  after.forEach((p, j) => { if (j !== k) expect(p).toEqual(was[j]); });
  expect(await errors()).toEqual([]);
});

test('a challenge code made in one browser loads as a ghost in another', async ({ browser }) => {
  test.skip(test.info().project.name === 'phone', 'clipboard flow is desktop-only in this test');
  const a = await browser.newContext(); await a.grantPermissions(['clipboard-read', 'clipboard-write']);
  const pa = await a.newPage(); await pa.goto(URL);
  await pa.click('[data-car=hatch]'); await pa.fill('#pname', 'Sam <b>'); await pa.click('#copyCode');
  const code = await pa.evaluate(() => navigator.clipboard.readText());
  expect(code.startsWith('RLL1-')).toBe(true);
  const b = await browser.newContext(); const pb = await b.newPage(); await pb.goto(URL);
  await pb.fill('#codeIn', 'not a code'); await pb.click('#loadCode');
  await expect(pb.locator('#codeMsg')).toContainText('RLL1-');
  await pb.fill('#codeIn', code); await pb.click('#loadCode');
  await expect(pb.locator('#chal')).toContainText("Sam <b>'s ghost");          // shown as text, never as markup
  await expect(pb.locator('[data-car=hatch]')).toHaveAttribute('aria-pressed', 'true');
  await a.close(); await b.close();
});

test('camera modes: follow zooms in, chase turns with the car, whole track fits, stop restores the plan view', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
  const cam = () => page.evaluate(() => RLL_TEST.camera());
  const finite = c => Object.values(c).every(Number.isFinite);
  await press(page, '[data-spd="1"]'); await press(page, '#go'); await page.waitForTimeout(2500);
  let c = await cam(); expect(finite(c)).toBe(true); expect(c.z).toBeGreaterThan(1.5); expect(Math.abs(c.rot)).toBeLessThan(1e-6);
  await expect(page.locator('#mm')).toHaveClass(/on/);
  await press(page, '#camBtn'); await page.waitForTimeout(2500);            // chase
  c = await cam(); expect(finite(c)).toBe(true); expect(Math.abs(c.rot)).toBeGreaterThan(0.05);
  await press(page, '#camBtn'); await page.waitForTimeout(2500);            // whole track
  c = await cam(); expect(c.z).toBeLessThan(1.1); expect(Math.abs(Math.sin(c.rot))).toBeLessThan(0.05);
  await press(page, '#camBtn');                                             // back to follow for later tests
  await press(page, '#go');
  c = await cam(); expect(c.rot).toBe(0); expect(finite(c)).toBe(true);
  await expect(page.locator('#mm')).not.toHaveClass(/on/);
  expect(await errors()).toEqual([]);
});

test('daily track: its own tab, numbered, drives a lap and shares a code', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
  await expect(page.locator('#segDaily button')).toHaveText(/^Daily #\d+$/);
  await press(page, '#segDaily button');
  await expect(page.locator('#sub')).toContainText(/Daily #\d+ · \d\.\d\d km/);
  await expect(page.locator('#segDaily button')).toHaveAttribute('aria-pressed', 'true');
  await press(page, '[data-spd="4"]'); await press(page, '#go');
  await expect(page.locator('#result')).toHaveClass(/on/, { timeout: 45_000 });
  await press(page, '#rClose');
  // a code made on the daily loads back onto the daily
  const code = await page.evaluate(() => RLL_TEST.code());
  await page.fill('#codeIn', code); await press(page, '#loadCode');
  await expect(page.locator('#codeMsg')).toContainText('Ready');
  expect(await errors()).toEqual([]);
});

test('random track: rolls a new circuit, drives a lap, and its code brings the same track to another browser', async ({ browser }) => {
  const a = await browser.newContext(), pa = await a.newPage(), errors = watchErrors(pa);
  await pa.goto(URL);
  await press(pa, '#segRand [data-trk=random]');
  await expect(pa.locator('#segRand [data-trk=random]')).toHaveAttribute('aria-pressed', 'true');
  const name1 = await pa.locator('#segRand [data-trk=random]').textContent();
  await expect(pa.locator('#sub')).toContainText('Random ' + name1);
  await press(pa, '#roll');
  await expect(pa.locator('#roll')).toHaveText(/New track/, { timeout: 30_000 });
  const name2 = await pa.locator('#segRand [data-trk=random]').textContent();
  expect(name2).not.toBe(name1);
  await expect(pa.locator('#sub')).toContainText('Random ' + name2);
  await press(pa, '[data-spd="4"]'); await press(pa, '#go');
  await expect(pa.locator('#result')).toHaveClass(/on/, { timeout: 45_000 });
  await expect(pa.locator('#rPost')).toBeHidden();                       // no leaderboard for random tracks
  await press(pa, '#rClose');
  const code = await pa.evaluate(() => RLL_TEST.code());
  // a fresh browser has its own random track; the code replaces it with this one
  const b = await browser.newContext(), pb = await b.newPage(); await pb.goto(URL);
  await press(pb, '#segRand [data-trk=random]');
  await pb.fill('#codeIn', code); await press(pb, '#loadCode');
  await expect(pb.locator('#codeMsg')).toContainText('Ready');
  await expect(pb.locator('#segRand [data-trk=random]')).toHaveText(name2);
  await expect(pb.locator('#sub')).toContainText('Random ' + name2);
  // and it is still there after a reload
  await pb.reload(); await expect(pb.locator('#segRand [data-trk=random]')).toHaveText(name2);
  expect(await errors()).toEqual([]);
  await a.close(); await b.close();
});

test('desktop full screen: the map fills the window, the corner editor floats on it, F and Esc toggle it', async ({ page }) => {
  test.skip(test.info().project.name === 'phone', 'desktop layout');
  const errors = watchErrors(page);
  await page.goto(URL);
  await expect(page.locator('#fsBtn')).toBeVisible();
  await page.click('#fsBtn');
  const vp = page.viewportSize(), box = await page.locator('#stage').boundingBox();
  expect(Math.round(box.width)).toBe(vp.width); expect(Math.round(box.height)).toBe(vp.height);
  await page.click('[data-mode=corner]');
  // a point on the line that nothing floats over (which one depends on the day's track)
  const p = await page.evaluate(() => { const cv = document.querySelector('#stage canvas'), n = JSON.parse(RLL_TEST.ctrl()).length;
    for (let j = 1; j < n; j++) { const h = RLL_TEST.ctrlXY(j); if (document.elementFromPoint(h.x, h.y) === cv && h.y > 120 && h.y < innerHeight - 120) return h; } });
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('#sheet')).toContainText('Arrive');
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/\bfs\b/);
  await expect(page.locator('#insp')).toContainText('Arrive');      // back in the side panel
  await page.keyboard.press('f');
  await expect(page.locator('body')).toHaveClass(/\bfs\b/);
  await page.keyboard.press('f');
  await expect(page.locator('body')).not.toHaveClass(/\bfs\b/);
  expect(await errors()).toEqual([]);
});

test('sectors: three timed sectors on the result that add up to the lap, kept as personal bests, and a share text', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
  await press(page, '[data-spd="4"]'); await press(page, '#go');
  await expect(page.locator('#secflash')).toHaveClass(/on/, { timeout: 30_000 });
  await expect(page.locator('#sfL')).toHaveText('S1');
  await expect(page.locator('#result')).toHaveClass(/on/, { timeout: 45_000 });
  const secs = await page.locator('#rSec b').allTextContents();
  expect(secs).toHaveLength(3);
  const lap = parseFloat(await page.locator('#rT').textContent());
  expect(Math.abs(secs.reduce((a, b) => a + parseFloat(b), 0) - lap)).toBeLessThan(0.02);
  const pb = await page.evaluate(() => RLL_TEST.pbSectors());
  pb.forEach((v, j) => expect(Math.abs(v - parseFloat(secs[j]))).toBeLessThan(0.006));
  const share = await page.evaluate(() => RLL_TEST.share());
  expect(share).toMatch(/^Racing Line Lab · Daily #\d+ · GT3\n.+ · \d+\.\d\d s\nS1 \S+ \d+\.\d\d {2}S2 \S+ \d+\.\d\d {2}S3 \S+ \d+\.\d\d\n🟩🟨🟧 = gold\/silver\/bronze pace\nhttps?:\/\//u);
  await expect(page.locator('#rShare')).toBeVisible();
  // in-game colours follow your own bests: the first lap has nothing to beat (grey, or purple at gold pace)
  const cols = () => page.locator('#rSec > div').evaluateAll(ds => ds.map(d => d.style.getPropertyValue('--c')));
  for (const c of await cols()) expect(['#6b7380', '#b46cff']).toContain(c);
  // a second lap shows each sector against the first
  await press(page, '#rClose'); await press(page, '#go');
  await expect(page.locator('#result')).toHaveClass(/on/, { timeout: 45_000 });
  await expect(page.locator('#rSec i').first()).toHaveText(/^[+−]\d+\.\d\d$/);
  expect(await cols()).toEqual(['#ffd400', '#ffd400', '#ffd400']);   // the same plan ties its best, which doesn't beat it
  expect(await errors()).toEqual([]);
});

test('intro: the ? button opens every action in a grid, and it closes with the button or Escape', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
  await expect(page.locator('#intro')).toBeHidden();          // automated browsers skip the first-visit intro
  await press(page, '#helpBtn');
  await expect(page.locator('#intro')).toBeVisible();
  // a 2x4 grid: race tiles are hidden, and Car & downforce stands in for Leaderboard when there's no backend
  await expect(page.locator('#intro .itile:visible')).toHaveCount(8);
  await expect(page.locator('#intro .itile:visible b').nth(5)).toHaveText(/^Daily #\d+$/);
  await expect(page.locator('#intro .itile:visible b').nth(6)).toHaveText('Car & downforce');
  const box = await page.locator('#intro .introcard').evaluate(c => c.scrollHeight - c.clientHeight);
  expect(box).toBeLessThanOrEqual(1);   // the card itself never scrolls
  await press(page, '#introGo');
  await expect(page.locator('#intro')).toBeHidden();
  await press(page, '#helpBtn'); await page.keyboard.press('Escape');
  await expect(page.locator('#intro')).toBeHidden();
  expect(await errors()).toEqual([]);
});

// Leaderboard: hidden without a backend; with the preview backend (the build's RLL_LB_MOCK) a lap can be posted.
test('full screen: history and the leaderboard open on top of the map, and Esc closes them without leaving full screen', async ({ page }) => {
  const fs = require('fs'), html = fs.readFileSync(path.join(__dirname, '..', 'dist', 'index.html'), 'utf8');
  fs.mkdirSync(path.join(__dirname, '..', 'test-results'), { recursive: true });
  const f = path.join(__dirname, '..', 'test-results', 'lb-fs-' + test.info().project.name + '.html');
  fs.writeFileSync(f, html.replace('const LB_CFG = null;', 'const LB_CFG = {"mock":true};'));
  const errors = watchErrors(page);
  await page.goto('file://' + f);
  await press(page, '#fsBtn');
  await expect(page.locator('#stage')).toHaveClass(/fs/);
  const onTop = id => page.evaluate(id => { const r = document.querySelector(id + ' .mcard').getBoundingClientRect(); return document.getElementById(id.slice(1)).contains(document.elementFromPoint(r.left + r.width / 2, r.top + 30)); }, id);
  for (const [btn, dlg] of [['#fsHist', '#ln'], ['#fsLb', '#lb']]) {
    await press(page, '#fsMore'); await press(page, btn);
    await expect(page.locator(dlg)).toBeVisible();
    expect(await onTop(dlg)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator(dlg)).toBeHidden();
    await expect(page.locator('#stage')).toHaveClass(/fs/);
  }
  expect(await errors()).toEqual([]);
});

test('leaderboard and feedback stay hidden without a backend', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'layout-independent');
  await page.goto(URL);
  await expect(page.locator('#lbBtn')).toBeHidden();
  await expect(page.locator('#fbOpen')).toBeHidden();
});
test('posting a lap and opening the board with the preview backend', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'one run is enough');
  test.setTimeout(120000);
  const fs = require('fs');
  const html = fs.readFileSync(path.join(__dirname, '..', 'dist', 'index.html'), 'utf8');
  expect(html).toContain('const LB_CFG = null;');
  fs.mkdirSync(path.join(__dirname, '..', 'test-results'), { recursive: true });
  const f = path.join(__dirname, '..', 'test-results', 'lb-preview.html');
  fs.writeFileSync(f, html.replace('const LB_CFG = null;', 'const LB_CFG = {"mock":true};'));
  const errors = watchErrors(page);
  await page.goto('file://' + f);
  await page.click('#lbBtn');
  await expect(page.locator('#lbList .lbrow').first()).toBeVisible();
  await expect(page.locator('#lbStat')).toContainText('drivers');
  await page.keyboard.press('Escape');
  await page.click('#go');
  await expect(page.locator('#result')).toHaveClass(/on/, { timeout: 90000 });
  await page.fill('#rpName', 'Tester');
  await page.click('#rpGo');
  await expect(page.locator('#rPost')).toContainText('Posted');
  await page.click('#rpView');
  await expect(page.locator('#lbList .lbrow.me')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.click('#fbOpen');
  await page.fill('#fbMsg', 'Short');
  await page.click('#fbSend');
  await expect(page.locator('#fbMsgOut')).toContainText('at least 10');
  await page.fill('#fbMsg', 'A longer message about the game.');
  await page.click('#fbSend');
  await expect(page.locator('#fbMsgOut')).toContainText('sent');
  expect(await errors()).toEqual([]);
});

test("What's new opens from the footer and closes with Esc", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
  await page.click('#wnOpen');
  await expect(page.locator('#wn')).toBeVisible();
  await expect(page.locator('#wn')).toContainText('realistic sliding');
  await page.keyboard.press('Escape');
  await expect(page.locator('#wn')).toBeHidden();
  expect(await errors()).toEqual([]);
});

test('new-player tip: shown on a fresh track, gone once a lap is run, and remembered', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  await page.goto(URL);
  if (await page.locator('#intro').isVisible()) await page.click('#introGo');
  await expect(page.locator('#hint')).toBeVisible();
  await page.locator('#hintX').click();
  await expect(page.locator('#hint')).toBeHidden();
  await page.reload();
  if (await page.locator('#intro').isVisible()) await page.click('#introGo');
  await expect(page.locator('#hint')).toBeHidden();
});

test('legend colours open an animated explanation, and the light-blue tip shows once', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }));
  await page.goto(URL);
  if (await page.locator('#intro').isVisible()) await press(page, '#introGo');
  // the default plan has no brake markers, so it slides and spins and shows light blue: its tip follows the braking tip
  if (await page.locator('#hint').isVisible()) await press(page, '#hintX');
  {
    await expect(page.locator('#hintRj')).toBeVisible();
    await press(page, '#hintRjGo');
    await expect(page.locator('#cl')).toBeVisible();
    await expect(page.locator('#clT')).toHaveText('Back to line');
    await page.keyboard.press('Escape');
    await expect(page.locator('#cl')).toBeHidden();
    await expect(page.locator('#hintRj')).toBeHidden();
  }
  await page.locator('.legend:not(.cltabs) [data-cl="spin"]').first().click();
  await expect(page.locator('#cl')).toBeVisible();
  await expect(page.locator('#clT')).toHaveText('Spin');
  await expect(page.locator('#clFig svg')).toHaveCount(1);
  for (const [k, t] of [['atlim', 'At limit'], ['ideal', 'Ideal'], ['limit', 'Corner limit']]) {
    await page.locator(`#clTabs [data-cl="${k}"]`).click();
    await expect(page.locator('#clT')).toHaveText(t);
    await expect(page.locator(`#clTabs [data-cl="${k}"]`)).toHaveAttribute('aria-pressed', 'true');
  }
  await page.locator('#cl .mclose').click();
  await expect(page.locator('#cl')).toBeHidden();
  await page.reload();
  if (await page.locator('#intro').isVisible()) await press(page, '#introGo');
  await expect(page.locator('#hintRj')).toBeHidden();
});
