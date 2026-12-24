// Runs the determinism battery (tests/fingerprint.js) in Deno, the runtime of the leaderboard's Supabase Edge Function,
// so a posted lap is checked with exactly the numbers the player's browser produced.
//   deno run --allow-read --allow-write tools/deno-fingerprint.js test-results/fingerprint-deno.json
//   node tools/fingerprint-compare.js test-results/fingerprint-deno.json
// The scripts are evaluated together as a browser page does (no module system), which is how the core is shipped.
const root = new URL('..', import.meta.url);
const read = f => Deno.readTextFileSync(new URL(f, root));
const run = new Function([read('src/core.js'), read('src/daily-pro.js'), read('tests/fingerprint.js'), 'return rllFingerprint(CORE, DAILY_PRO);'].join('\n;\n'));
const fp = run();
const out = Deno.args[0] || 'fingerprint-deno.json';
Deno.writeTextFileSync(out, JSON.stringify({ ua: `Deno ${Deno.version.deno} (V8 ${Deno.version.v8})`, fp }, null, 1));
console.log(`${fp.length} values written to ${out}`);
