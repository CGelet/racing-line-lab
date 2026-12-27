// The update logs: each HTML page is generated from its Markdown and must not drift from it, and the newest
// "What's new" entry in the game must be in the full player-facing log.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { build } = require('../tools/changelog.js');

const root = path.join(__dirname, '..');

test('docs/changelog.html and src/updates.html are up to date with their Markdown (run node tools/changelog.js)', () => {
  for (const p of build()) assert.equal(fs.readFileSync(path.join(root, p.out), 'utf8'), p.html, `${p.out} is stale`);
});

test('the newest "What\'s new" entry is in the full update log', () => {
  const app = fs.readFileSync(path.join(root, 'src', 'app.html'), 'utf8'), md = fs.readFileSync(path.join(root, 'docs', 'updates.md'), 'utf8');
  const sec = /<div class="wnlist">\s*<section><h3>([^<]+)<\/h3><ul>([\s\S]*?)<\/ul><\/section>/.exec(app);
  assert.ok(sec, 'found the newest What\'s new section');
  assert.ok(md.includes(`## ${sec[1]}`), `updates.md has a "${sec[1]}" section`);
  for (const li of sec[2].matchAll(/<li>([\s\S]*?)<\/li>/g)) assert.ok(md.includes(`- ${li[1]}`), `updates.md has: ${li[1]}`);
});

test('the update logs never mention how the physics works', () => {
  const md = fs.readFileSync(path.join(root, 'docs', 'updates.md'), 'utf8');
  for (const w of ['SLIP', 'SLIDE_MU', 'friction circle', 'm/s²', 'core.js', 'smu', 'RUNOFF']) assert.ok(!md.includes(w), `updates.md mentions ${w}`);
});
