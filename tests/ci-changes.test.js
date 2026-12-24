// The CI path filter: a change must never skip a job whose tests read the changed file.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { groupsFor } = require('../tools/ci-changes.js');

const none = { unit: false, browser: false, determinism: false };
const all = { unit: true, browser: true, determinism: true };

test('docs-only changes run nothing', () => {
  assert.deepStrictEqual(groupsFor(['README.md', 'docs/leaderboard.md', 'CLAUDE.md']), none);
});

test('physics changes run everything', () => {
  assert.deepStrictEqual(groupsFor(['src/core.js']), all);
  assert.deepStrictEqual(groupsFor(['src/daily-pro.js']), all);
});

test('UI-only changes skip unit and determinism', () => {
  assert.deepStrictEqual(groupsFor(['src/app.html']), { unit: false, browser: true, determinism: false });
  assert.deepStrictEqual(groupsFor(['e2e/app.spec.js']), { unit: false, browser: true, determinism: false });
});

test('test and tool changes', () => {
  assert.deepStrictEqual(groupsFor(['tests/race.test.js']), { unit: true, browser: false, determinism: false });
  assert.deepStrictEqual(groupsFor(['tests/fingerprint.js']), { unit: true, browser: false, determinism: true });
  assert.deepStrictEqual(groupsFor(['tools/safari-fingerprint.js']), { unit: true, browser: false, determinism: true });
  assert.deepStrictEqual(groupsFor(['e2e/determinism.spec.js']), { unit: false, browser: true, determinism: true });
});

test('workflows, dependencies, the filter itself and unknown ranges run everything', () => {
  for (const f of ['.github/workflows/ci.yml', 'package.json', 'package-lock.json', 'tools/ci-changes.js']) assert.deepStrictEqual(groupsFor([f]), all, f);
  assert.deepStrictEqual(groupsFor(null), all);
});

test('every file the unit tests load is in the unit group', () => {
  const dir = path.join(__dirname);
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/require\('(\.\.?\/[^']+)'\)/g)) {
      const rel = path.relative(path.join(__dirname, '..'), path.resolve(dir, m[1])).replace(/\\/g, '/');
      const file = rel.endsWith('.js') ? rel : rel + '.js';
      assert.ok(groupsFor([file]).unit, `${f} loads ${file}, which must trigger the unit tests`);
    }
  }
});
