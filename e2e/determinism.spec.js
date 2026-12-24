// The physics must give bit-identical results in every browser engine, or the same plan scores differently on
// different devices. Runs the battery from tests/fingerprint.js in the browser and compares it with Node.
// Engine: RLL_BROWSER=chromium|firefox|webkit (default chromium). Real Safari: tools/safari-fingerprint.js.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { pageHTML, reference, diff } = require('../tools/fingerprint-page.js');

const engine = process.env.RLL_BROWSER || 'chromium';
if (engine !== 'chromium') test.use({ browserName: engine, launchOptions: {} });

test(`${engine} gives exactly the same lap times as Node`, async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one run per engine is enough');
  await page.setContent(pageHTML());
  const res = JSON.parse(await page.evaluate(() => window.rllRun()));
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync(`test-results/fingerprint-${engine}.json`, JSON.stringify(res, null, 1));
  const d = diff(reference(), res.fp);
  console.log(`${res.ua}\n${res.fp.length} values: ${d.count} game results and ${d.mathCount} maths probes differ from Node`);
  if (d.mathCount) console.log(d.mathText);
  expect(d.count, d.text).toBe(0);
});
