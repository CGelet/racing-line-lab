#!/usr/bin/env node
// Decides which CI jobs a change needs, so a private repo's Actions minutes go on tests that can actually fail.
// Each group lists the files its tests read; a job runs only if one of them changed. Skipped jobs count as passed,
// so the midnight release (nightly.yml) still sees green checks on a docs-only PR.
//
// In a workflow:  node tools/ci-changes.js   (reads CI_BASE / CI_HEAD, writes unit=, browser=, determinism= to $GITHUB_OUTPUT)
// By hand:        node tools/ci-changes.js src/core.js README.md
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');

// Changing any of these can change what every job does, so everything runs.
const EVERYTHING = [/^\.github\/workflows\//, /^tools\/ci-changes\.js$/, /^package(-lock)?\.json$/];

const GROUPS = {
  // npm test: node --test tests/*.test.js, which loads src/core.js, src/daily-pro.js and tests/helpers.js
  unit: [/^src\/core\.js$/, /^src\/daily-pro\.js$/, /^src\/fonts\//, /^src\/og\.png$/, /^scripts\/build\.js$/, /^tests\//, /^tools\//,
    /^docs\/(changelog|updates)\.(md|html)$/, /^src\/updates\.html$/],   // tests/build.test.js: fonts, headers; tests/changelog.test.js: update logs
  // npm run build + Playwright on the built page
  browser: [/^src\//, /^e2e\//, /^scripts\//, /^playwright\.config\.js$/],
  // the same plan must give bit-identical results in every engine (Linux browsers + macOS Safari)
  determinism: [/^src\/core\.js$/, /^src\/daily-pro\.js$/, /^tests\/fingerprint\.js$/, /^tools\/[^/]*fingerprint[^/]*\.js$/,
    /^e2e\/determinism\.spec\.js$/, /^playwright\.config\.js$/, /^scripts\/build\.js$/],
};

function groupsFor(files) {
  const all = files === null || files.some(f => EVERYTHING.some(r => r.test(f)));
  const out = {};
  for (const [name, rules] of Object.entries(GROUPS)) out[name] = all || files.some(f => rules.some(r => r.test(f)));
  return out;
}

// Files changed between CI_BASE and CI_HEAD, or null meaning "unknown: run everything"
// (manual and scheduled runs, a brand-new branch, or a base commit the clone doesn't have).
function changedFiles() {
  const base = process.env.CI_BASE || '', head = process.env.CI_HEAD || 'HEAD';
  if (!base || /^0+$/.test(base)) return null;
  const range = process.env.CI_MERGE_BASE === 'true' ? [`${base}...${head}`] : [base, head];
  try {
    return execFileSync('git', ['diff', '--name-only', ...range], { encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch (e) {
    console.log(`git diff failed (${e.message.split('\n')[0]}), running everything`);
    return null;
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const files = args.length ? args : changedFiles();
  console.log(files === null ? 'Changed files: unknown, running everything' : `Changed files (${files.length}):\n  ${files.join('\n  ')}`);
  const g = groupsFor(files);
  const lines = Object.entries(g).map(([k, v]) => `${k}=${v}`);
  console.log(lines.join('\n'));
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, lines.join('\n') + '\n');
}

module.exports = { groupsFor, GROUPS, EVERYTHING };
