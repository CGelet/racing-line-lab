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
  await expect(page.locator('#stats')).toContainText('Line potential');
  const drawn = await page.evaluate(() => { const c = document.getElementById('cv'); return c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data[3] > 0; });
  expect(drawn).toBe(true);
  expect(await errors()).toEqual([]);
});

test('time trial lap runs to a result', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
  await press(page, '[data-spd="4"]'); await press(page, '#go');
  await expect(page.locator('#result')).toHaveClass(/on/, { timeout: 45_000 });
  await expect(page.locator('#rT')).toContainText(/s$|DNF/);
  expect(await errors()).toEqual([]);
});

test('one-lap race finishes with a results table', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(URL);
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
  await expect(page.locator('#fsName')).toContainText('Ardena');
  await expect(page.locator('#trace')).toBeHidden();
  await press(page, '#fsGr');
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
  expect(code.startsWith('RLL2-')).toBe(true);
  const b = await browser.newContext(); const pb = await b.newPage(); await pb.goto(URL);
  await pb.fill('#codeIn', 'not a code'); await pb.click('#loadCode');
  await expect(pb.locator('#codeMsg')).toContainText('RLL2-');
  await pb.fill('#codeIn', code); await pb.click('#loadCode');
  await expect(pb.locator('#chal')).toContainText("Sam <b>'s ghost");          // shown as text, never as markup
  await expect(pb.locator('[data-car=hatch]')).toHaveAttribute('aria-pressed', 'true');
  await a.close(); await b.close();
});

test('corner handles: every corner has turn-in, apex and exit; dragging slides a handle across and along the track', async ({ page }) => {
  test.skip(test.info().project.name === 'phone', 'mouse drag');
  const errors = watchErrors(page);
  await page.goto(URL);
  const info = await page.evaluate(() => ({ turns: CORE.turns.map(t => t.n), handles: RLL_TEST.handles() }));
  for (const n of info.turns) expect(info.handles.filter(h => h.turn === n).map(h => h.name).sort()).toEqual([`T${n} apex`, `T${n} exit`, `T${n} turn-in`]);   // a corner across the start line lists its exit first
  await page.locator('#stage').scrollIntoViewIfNeeded();
  const k = info.handles.findIndex(h => h.kind === 'apex');
  const before = JSON.parse(await page.evaluate(() => RLL_TEST.ctrl()));
  const h = await page.evaluate(k => RLL_TEST.ctrlXY(k), k);
  await page.mouse.move(h.x, h.y); await page.mouse.down();
  for (let s = 1; s <= 6; s++) await page.mouse.move(h.x + s * 2, h.y + s * 2);
  await page.mouse.up();
  const after = JSON.parse(await page.evaluate(() => RLL_TEST.ctrl()));
  expect(after[k]).not.toEqual(before[k]);
  expect(after[k][0]).toBeGreaterThan(after[k - 1][0]); expect(after[k][0]).toBeLessThan(after[k + 1][0]);
  after.forEach((p, j) => { if (j !== k) expect(p).toEqual(before[j]); });
  expect(await errors()).toEqual([]);
});

test('old saves and RLL1 codes (before corner handles) load as corner-handle plans', async ({ page }) => {
  test.skip(test.info().project.name === 'phone', 'same on every device');
  const errors = watchErrors(page);
  // a save from the previous version: the Ardena line as offsets of the track's own points, all 2 m to the right
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1');
    const pts = [[80, 362], [200, 368], [320, 362], [392, 340], [414, 282], [402, 210], [350, 176], [298, 196], [248, 236], [196, 226], [176, 170], [218, 120], [300, 104], [376, 84],
      [404, 42], [352, 16], [250, 20], [150, 28], [82, 40], [42, 88], [62, 150], [112, 192], [102, 252], [52, 290], [40, 336]];
    localStorage.setItem('racing-line-lab-v1', JSON.stringify({ ver: 4, track: 'ardena', plans: { ardena: { ctrl: pts.map(p => [p[0], p[1] + 2]), marks: [{ id: 'a', type: 'thr', u: 0.5, val: 70 }] } }, best: {} }));
  });
  await page.goto(URL);
  const plan = await page.evaluate(() => ({ ctrl: JSON.parse(RLL_TEST.ctrl()), n: CORE.handles.length, marks: RLL_TEST.marks() }));
  expect(plan.ctrl.length).toBe(plan.n);
  expect(plan.ctrl[0][0]).toBe(0);
  expect(plan.ctrl.some(q => q[1] !== 0)).toBe(true);
  expect(plan.marks).toEqual([{ type: 'thr', u: 0.5 }]);
  // an RLL1 code: offsets from the track's points
  const code = await page.evaluate(() => {
    const d = CORE.TRACKS.ardena.pts.map((p, i) => [0, i % 2 ? 1.5 : -1.5]), b64 = s => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return 'RLL1-' + b64(JSON.stringify({ n: 'Old', tr: 'ardena', c: 'gt', a: 'medium', d, m: [['t', 0.25, 60]] }));
  });
  await page.fill('#codeIn', code); await page.click('#loadCode');
  await expect(page.locator('#chal')).toContainText("Old's ghost");
  const again = await page.evaluate(() => RLL_TEST.code());
  expect(again.startsWith('RLL2-')).toBe(true);
  expect(await errors()).toEqual([]);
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
  expect(share).toMatch(/^Racing Line Lab · Ardena Circuit · GT3\n.+ · \d+\.\d\d s\nS1 \S+ \d+\.\d\d {2}S2 \S+ \d+\.\d\d {2}S3 \S+ \d+\.\d\d\n🟩🟨🟧 = gold\/silver\/bronze pace\nhttps?:\/\//u);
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
  await expect(page.locator('.itile')).toHaveCount(8);
  await expect(page.locator('.itile b').nth(6)).toHaveText(/^Daily #\d+$/);
  await press(page, '#introGo');
  await expect(page.locator('#intro')).toBeHidden();
  await press(page, '#helpBtn'); await page.keyboard.press('Escape');
  await expect(page.locator('#intro')).toBeHidden();
  expect(await errors()).toEqual([]);
});
