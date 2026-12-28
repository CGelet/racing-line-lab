// Builds the HTML update logs from their Markdown sources, so each pair always says the same thing:
//   docs/changelog.md -> docs/changelog.html   internal, technical (styled like docs/physics)
//   docs/updates.md   -> src/updates.html      player-facing, served on the site at /updates.html
// Run: node tools/changelog.js        (tests/changelog.test.js fails if either HTML file is out of date)
// The Markdown is a small subset: # / ## / ### headings, paragraphs, - and 1. lists (with code blocks indented
// under an item), | tables |, > notes, ``` code blocks, **bold**, *italic*, `code`, [links](url), and figures:
// a paragraph that is only ![alt](img/name.svg "caption") inlines docs/img/name.svg; several such lines in a row make
// a row of tiles.
// A "**At a glance**" paragraph followed by a list becomes a summary box. Release headings get short ids:
// "physics version N" -> vN, otherwise the date (dec-26-2026); ### headings get <release id>-<first word>.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const slug = s => s.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function inline(s) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = esc(s)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => `<a href="${u.replace(/"/g, '%22')}">${t}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[+i])}</code>`);
}

function releaseId(text) {
  const v = /physics version (\d+)/i.exec(text);
  if (v) return 'v' + v[1];
  const d = /^([A-Z][a-z]{2}) (\d{1,2}),? (\d{4})/.exec(text);
  return d ? `${d[1].toLowerCase()}-${d[2]}-${d[3]}` : slug(text).slice(0, 40);
}

// Markdown -> { title, lede, releases: [{ id, title }], body }
function convert(md) {
  const lines = md.replace(/\r/g, '').split('\n');
  let i = 0, title = '', lede = '', rel = null, body = '';
  const releases = [], used = new Set();
  const uniq = id => { let u = id, n = 2; while (used.has(u)) u = `${id}-${n++}`; used.add(u); return u; };
  const isBlockStart = l => /^(#{1,3} |```|\| |> |\s*[-*] |\s*\d+\. )/.test(l) || l.trim() === '';
  const code = (indent) => {   // at a ``` line; returns <pre>
    const out = []; i++;
    while (i < lines.length && !lines[i].trim().startsWith('```')) { out.push(lines[i].slice(Math.min(indent, lines[i].search(/\S|$/)))); i++; }
    i++; return `<pre><code>${esc(out.join('\n'))}</code></pre>`;
  };
  const list = () => {
    const ordered = /^\s*\d+\. /.test(lines[i]), tag = ordered ? 'ol' : 'ul', items = [];
    while (i < lines.length) {
      const m = /^(\s*)(?:[-*]|\d+\.) (.*)$/.exec(lines[i]);
      if (!m) break;
      let item = inline(m[2]); i++;
      // continuation lines and indented code blocks belong to the item
      while (i < lines.length && lines[i].trim() !== '' && !/^\s*(?:[-*]|\d+\.) /.test(lines[i]) && !/^(#{1,3} |\| |> )/.test(lines[i])) {
        if (lines[i].trim().startsWith('```')) item += code(lines[i].search(/\S/));
        else { item += ' ' + inline(lines[i].trim()); i++; }
      }
      // a blank line followed by an indented code block also belongs to the item
      while (i + 1 < lines.length && lines[i].trim() === '' && /^\s{2,}```/.test(lines[i + 1])) { i++; item += code(lines[i].search(/\S/)); }
      items.push(`<li>${item}</li>`);
      if (i < lines.length && lines[i].trim() === '' && i + 1 < lines.length && /^\s*(?:[-*]|\d+\.) /.test(lines[i + 1]) && (/^\s*\d+\. /.test(lines[i + 1]) === ordered)) i++;
    }
    return `<${tag}>\n${items.join('\n')}\n</${tag}>`;
  };
  const table = () => {
    const rows = [];
    while (i < lines.length && lines[i].startsWith('|')) { rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())); i++; }
    const head = rows[0], align = (rows[1] || []).map(c => /^-+:$/.test(c) ? ' class="n"' : ''), data = rows.slice(2);
    return `<div class="scroll"><table class="stack">\n<thead><tr>${head.map((c, k) => `<th${align[k] || ''}>${inline(c)}</th>`).join('')}</tr></thead>\n<tbody>\n` +
      data.map(r => `<tr>${r.map((c, k) => `<td${align[k] || ''}>${inline(c)}</td>`).join('')}</tr>`).join('\n') + '\n</tbody>\n</table></div>';
  };
  while (i < lines.length) {
    const l = lines[i];
    if (l.trim() === '') { i++; continue; }
    let m;
    if ((m = /^# (.*)$/.exec(l))) {
      title = m[1]; i++;
      while (i < lines.length && lines[i].trim() === '') i++;
      const p = []; while (i < lines.length && !isBlockStart(lines[i])) p.push(lines[i++].trim());
      lede = inline(p.join(' '));
      continue;
    }
    if ((m = /^## (.*)$/.exec(l))) {
      rel = uniq(releaseId(m[1])); releases.push({ id: rel, title: m[1] });
      body += `\n<h2 id="${rel}">${inline(m[1])}</h2>\n`; i++; continue;
    }
    if ((m = /^### (.*)$/.exec(l))) {
      const id = uniq((rel ? rel + '-' : '') + (slug(m[1]).split('-')[0] || 'section'));
      body += `\n<h3 id="${id}">${inline(m[1])}</h3>\n`; i++; continue;
    }
    if (l.trim().startsWith('```')) { body += code(l.search(/\S/)) + '\n'; continue; }
    if (l.startsWith('|')) { body += table() + '\n'; continue; }
    if (/^\s*(?:[-*]|\d+\.) /.test(l)) { body += list() + '\n'; continue; }
    if (l.startsWith('> ')) {
      const p = []; while (i < lines.length && lines[i].startsWith('>')) p.push(lines[i++].replace(/^>\s?/, ''));
      body += `<div class="note">${inline(p.join(' '))}</div>\n`; continue;
    }
    const p = []; while (i < lines.length && !isBlockStart(lines[i])) p.push(lines[i++].trim());
    const text = p.join(' ');
    // ![alt](img/file.svg "caption") on its own: the SVG is inlined (pages stay self-contained), with the caption below.
    // Several on consecutive lines become a row of tiles.
    const figRe = /^!\[([^\]]*)\]\(([^)\s]+\.svg)(?: "([^"]*)")?\)$/, figs = p.map(l => figRe.exec(l));
    if (figs.every(Boolean)) {
      const html = figs.map(f => {
        const svg = fs.readFileSync(path.join(root, 'docs', f[2]), 'utf8').replace(/<\?xml[^>]*>\s*/, '').trim();
        return `<figure class="fig">${svg}${f[3] ? `<figcaption>${inline(f[3])}</figcaption>` : ''}</figure>`;
      }).join('\n');
      body += figs.length > 1 ? `<div class="tiles">\n${html}\n</div>\n` : html + '\n'; continue;
    }
    body += `<p>${inline(text)}</p>\n`;
  }
  return { title, lede, releases, body };
}

function internal(md) {
  const d = convert(md);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(d.title)}: Racing Line Lab</title>
<link rel="stylesheet" href="physics/style.css">
<style>.fig{margin:24px 0;--s1:light-dark(#257de0,#338ced);--s2:light-dark(#f47230,#e76624);--s3:light-dark(#00b894,#00a888);--track:var(--mute)}.fig svg{display:block;width:100%;height:auto}.fig figcaption{color:var(--mute);font-size:14px;margin-top:6px;max-width:70ch}</style>
</head>
<body>
<!-- Generated from docs/changelog.md by tools/changelog.js. Edit the Markdown, then run: node tools/changelog.js -->
<nav class="docnav" aria-label="Docs"><div><b>Racing Line Lab</b><a href="changelog.html" aria-current="page">Changelog</a><a href="physics/index.html">Physics docs</a><a href="physics/sliding.html">Sliding</a></div></nav>
<main>
<h1>${inline(d.title)}</h1>
<p class="lede">${d.lede}</p>

<nav class="scroll" aria-label="Releases">${d.releases.map(r => `<a href="#${r.id}">${inline(r.title.replace(/:.*$/, '').replace(/ \(.*\)$/, ''))}</a>`).join('')}</nav>
${d.body}
</main>
</body>
</html>
`;
}

function player(md) {
  const d = convert(md);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Updates: Racing Line Lab</title>
<meta name="description" content="What's changed in Racing Line Lab, release by release.">
<meta name="theme-color" content="#0b0d12">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='3' fill='%23ffd400'/%3E%3C/svg%3E">
<style>
@font-face{font-family:Inter;src:url(fonts/inter-latin.woff2) format('woff2');font-weight:400 600;font-display:swap}
@font-face{font-family:'Titillium Web';src:url(fonts/titillium-700-latin.woff2) format('woff2');font-weight:700;font-display:swap}
:root{color-scheme:dark;--bg:#0b0d12;--card:#141821;--line:#262c38;--txt:#e8ebf1;--mute:#9aa3b2;--acc:#ffd400}
*{box-sizing:border-box}
body{margin:0;background:radial-gradient(1200px 600px at 20% -10%,#1a2030 0,transparent 60%),var(--bg);color:var(--txt);font:16px/1.6 Inter,system-ui,sans-serif}
main{max-width:720px;margin:0 auto;padding:28px 18px 60px}
a{color:var(--acc)}
.top{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:12px;margin:-28px -18px 18px;padding:12px 18px;background:rgba(14,17,24,.86);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
.back{display:inline-flex;align-items:center;gap:6px;padding:7px 14px;border-radius:999px;background:#ffd400;color:#111;font-weight:600;font-size:14px;text-decoration:none}
.back:hover{filter:brightness(1.08)}
.back:focus-visible{outline:2px solid #fff;outline-offset:2px}
.end{text-align:center;margin:24px 0 0}
h1{font:700 34px/1.15 'Titillium Web',Inter,sans-serif;margin:0 0 6px}
.lede{color:var(--mute);margin:0 0 26px}
h2{font:700 20px/1.3 'Titillium Web',Inter,sans-serif;margin:0 0 8px;color:var(--acc)}
section{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px;margin:0 0 14px}
ul{margin:0;padding-left:20px}
li{margin:4px 0}
p{margin:6px 0}
code{font:14px ui-monospace,monospace;background:#0e1118;padding:1px 4px;border-radius:4px}
footer{color:var(--mute);font-size:13px;margin-top:26px}
.fig{margin:12px 0 6px}.fig svg{display:block;width:100%;height:auto;border-radius:10px}.fig figcaption{color:var(--mute);font-size:13px;line-height:1.35;margin-top:8px}.fig figcaption b{display:block;color:var(--txt);font-size:15px;margin-bottom:2px}
.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0 6px}.tiles .fig{margin:0;background:rgba(255,255,255,.035);border:1px solid rgba(255,255,255,.08);border-radius:16px;padding:10px 10px 12px}
@media(max-width:600px){.tiles{grid-template-columns:1fr}.tiles .fig{display:grid;grid-template-columns:44% 1fr;gap:12px;align-items:center}.tiles figcaption{margin:0}}
</style>
</head>
<body>
<!-- Generated from docs/updates.md by tools/changelog.js. Edit the Markdown, then run: node tools/changelog.js -->
<main>
<div class="top"><a class="back" href="./">← Back to the game</a></div>
<h1>${inline(d.title)}</h1>
<p class="lede">${d.lede}</p>
${d.body.split(/\n(?=<h2 )/).filter(s => s.trim()).map(s => s.trim().startsWith('<h2') ? `<section>\n${s.trim()}\n</section>` : s.trim()).join('\n')}
<p class="end"><a class="back" href="./">← Back to the game</a></p>
<footer>Racing Line Lab · <a href="./">playracingline.com</a></footer>
</main>
</body>
</html>
`;
}

const pairs = [
  { src: 'docs/changelog.md', out: 'docs/changelog.html', fn: internal },
  { src: 'docs/updates.md', out: 'src/updates.html', fn: player },
];
const build = () => pairs.map(p => ({ ...p, html: p.fn(fs.readFileSync(path.join(root, p.src), 'utf8')) }));

if (require.main === module) {
  for (const p of build()) { fs.writeFileSync(path.join(root, p.out), p.html); console.log(`${p.out} written from ${p.src}`); }
}
module.exports = { convert, build };
