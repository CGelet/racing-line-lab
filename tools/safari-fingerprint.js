// Runs the determinism battery in real Safari through safaridriver (macOS only) and compares it with Node.
// Setup once: sudo safaridriver --enable. Then: node tools/safari-fingerprint.js. Exits 1 on any difference.
const fs = require('fs'), path = require('path'), http = require('http'), { spawn } = require('child_process');
const { pageHTML, reference, diff } = require('./fingerprint-page.js');

(async () => {
  const html = pageHTML();
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(html); }).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const drv = spawn('safaridriver', ['-p', '4444'], { stdio: 'inherit' });
  const wd = async (method, p, body) => {
    const r = await fetch('http://127.0.0.1:4444' + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const j = await r.json(); if (!r.ok) throw new Error(`${method} ${p}: ${JSON.stringify(j)}`); return j.value;
  };
  let sid;
  try {
    for (let i = 0; ; i++) { try { await fetch('http://127.0.0.1:4444/status'); break; } catch (e) { if (i > 50) throw e; await new Promise(r => setTimeout(r, 200)); } }
    sid = (await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } })).sessionId;
    await wd('POST', `/session/${sid}/timeouts`, { script: 120000 });
    await wd('POST', `/session/${sid}/url`, { url: `http://127.0.0.1:${srv.address().port}/` });
    const res = JSON.parse(await wd('POST', `/session/${sid}/execute/sync`, { script: 'return window.rllRun();', args: [] }));
    fs.mkdirSync('test-results', { recursive: true });
    fs.writeFileSync(path.join('test-results', 'fingerprint-safari.json'), JSON.stringify(res, null, 1));
    const d = diff(reference(), res.fp);
    console.log(`${res.ua}\n${res.fp.length} values: ${d.count} game results and ${d.mathCount} maths probes differ from Node`);
    if (d.mathCount) console.log(d.mathText);
    if (d.count) { console.log(d.text); process.exitCode = 1; }
  } finally {
    if (sid) await wd('DELETE', `/session/${sid}`).catch(() => {});
    drv.kill(); srv.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
