'use strict';
// Builds docs/trust.html from docs/TRUST.md (headings, paragraphs, lists, tables,
// bold, code, links). --check fails when the page is out of date.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
// --page compare builds docs/compare.html from docs/COMPARE.md the same way.
const PAGES = {
  trust: { md: 'TRUST.md', html: 'trust.html',
    title: 'What Lights Out does to your network and power | Proof Foundry',
    desc: 'Every connection Lights Out can make and every power action it can take, checked against the source. No account, no telemetry.' },
  compare: { md: 'COMPARE.md', html: 'compare.html',
    title: 'Lights Out compared with timers, smart-home apps and router controls | Proof Foundry',
    desc: 'What Lights Out does, what other tools do better, and what each costs, with prices checked on a stated date.' }
};
const pageArg = process.argv.indexOf('--page');
const pageName = pageArg > -1 ? process.argv[pageArg + 1] : 'trust';
if (!PAGES[pageName]) { console.error(`Unknown page: ${pageName}`); process.exit(2); }
const P = PAGES[pageName];
const src = path.join(root, 'docs', P.md);
const out = path.join(root, 'docs', P.html);
const title = P.title;
const desc = P.desc;
const check = process.argv.includes('--check');
const md = fs.readFileSync(src, 'utf8').split(/\r?\n/);
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>').replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
let html = []; let i = 0;
while (i < md.length) {
  const l = md[i];
  if (!l.trim()) { i++; continue; }
  let m;
  if ((m = l.match(/^(#{1,3}) (.*)/))) { const n = m[1].length; const id = m[2].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); html.push(`<h${n} id="${id}">${inline(m[2])}</h${n}>`); i++; continue; }
  if (l.startsWith('|')) { const rows = []; while (i < md.length && md[i].startsWith('|')) rows.push(md[i++]); const cells = r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim()); const head = cells(rows[0]); html.push('<div class="table"><table><thead><tr>' + head.map(c => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' + rows.slice(2).map(r => '<tr>' + cells(r).map(c => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>'); continue; }
  if (/^(- |\d+\. )/.test(l)) { const ordered = /^\d+\. /.test(l); const items = []; while (i < md.length && (/^(- |\d+\. )/.test(md[i]) || /^ {2,}\S/.test(md[i]))) { if (/^(- |\d+\. )/.test(md[i])) items.push(md[i].replace(/^(- |\d+\. )/, '')); else items[items.length - 1] += ' ' + md[i].trim(); i++; } const t = ordered ? 'ol' : 'ul'; html.push(`<${t}>` + items.map(x => `<li>${inline(x)}</li>`).join('') + `</${t}>`); continue; }
  const para = []; while (i < md.length && md[i].trim() && !/^(#|\||- |\d+\. )/.test(md[i])) para.push(md[i++]); html.push(`<p>${inline(para.join(' '))}</p>`);
}
const page = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#06090D">
  <link rel="canonical" href="https://theprooffoundry.com/lights-out/${P.html}">
  <link rel="icon" type="image/svg+xml" href="assets/brand/lights-out-icon.svg">
  <style>
    :root { --bg: #06090d; --panel: #0d1219; --line: #1d2733; --text: #e2ecf5; --muted: #9fb0c2; --accent: #3df5da; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
    main { max-width: 860px; margin: 0 auto; padding: 48px 22px 80px; }
    .back { color: var(--muted); text-decoration: none; font-size: 14px; }
    .back:hover { color: var(--accent); }
    h1 { font-size: clamp(28px, 4vw, 40px); line-height: 1.15; margin: 18px 0 18px; }
    h2 { margin-top: 44px; padding-top: 18px; border-top: 1px solid var(--line); font-size: 22px; }
    h3 { margin-top: 28px; font-size: 17px; color: var(--accent); }
    p, li { color: var(--text); }
    a { color: var(--accent); }
    code { font: 0.88em ui-monospace, "Cascadia Code", Consolas, monospace; background: #111924; border: 1px solid var(--line); padding: 1px 5px; border-radius: 5px; }
    .table { overflow-x: auto; margin: 14px 0; border: 1px solid var(--line); border-radius: 12px; }
    table { border-collapse: collapse; width: 100%; font-size: 14.5px; }
    th, td { text-align: left; vertical-align: top; padding: 10px 12px; border-bottom: 1px solid var(--line); }
    th { background: var(--panel); color: var(--muted); font-weight: 600; }
    tr:last-child td { border-bottom: 0; }
    li { margin: 6px 0; }
    footer { margin-top: 56px; color: var(--muted); font-size: 14px; }
  </style>
</head>
<body>
  <main>
    <a class="back" href="./">&larr; Lights Out</a>
    ${html.join('\n    ')}
    <footer>Source of this page: <a href="https://github.com/lazelife420-spec/Lights-out/blob/main/docs/${P.md}">docs/${P.md}</a>. MIT licensed. Generated from the Markdown so the two never drift.</footer>
  </main>
</body>
</html>
`;
if (check) {
  if (fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n') !== page) { console.error(`docs/${P.html} is out of date: run node electron/scripts/build-trust-page.js${pageName === 'trust' ? '' : ` --page ${pageName}`}`); process.exit(1); }
  console.log(`docs/${P.html} matches docs/${P.md}`);
} else {
  fs.writeFileSync(out, page);
}
