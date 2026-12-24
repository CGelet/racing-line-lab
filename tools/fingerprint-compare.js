// Compares a fingerprint JSON file ({ ua, fp }) from another runtime with Node's. Exit code 1 if any game result differs.
//   node tools/fingerprint-compare.js test-results/fingerprint-deno.json
const fs = require('fs');
const { reference, diff } = require('./fingerprint-page.js');
const res = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const d = diff(reference(), res.fp);
console.log(`${res.ua}\n${res.fp.length} values: ${d.count} game results and ${d.mathCount} maths probes differ from Node`);
if (d.mathCount) console.log(d.mathText);
if (d.count) { console.log(d.text); process.exit(1); }
