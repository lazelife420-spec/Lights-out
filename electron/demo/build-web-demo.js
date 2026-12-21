'use strict';
// Builds the browser demo of the real app for theprooffoundry.com/lights-out/demo/.
//
//   TZ=UTC node demo/seed.js            (only when the seed should change)
//   node demo/build-web-demo.js [out]   (default: dist-demo)
//
// out/index.html   the demo page: a bar, then the app in a frame
// out/app.html     electron/index.html, unchanged apart from noindex and the
//                  demo bridge (demo/demo-api.js) loaded before renderer.js
// out/...          the renderer's own scripts, styles and pictures, as shipped
// out/SHA256SUMS   every file's hash
//
// renderer.js gets two lines changed in the copy: it hands its browser-preview
// API (fallbackApi) to the demo bridge, and it always counts as the browser
// preview (so it opens in Test Mode). Nothing else in the app is changed.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'dist-demo'));
const SKIP_ASSETS = new Set(['icon.ico', 'taskbar']);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const copy = (rel, to = rel) => { fs.mkdirSync(path.dirname(path.join(OUT, to)), { recursive: true }); fs.copyFileSync(path.join(ROOT, rel), path.join(OUT, to)); };
const must = (cond, what) => { if (!cond) throw new Error(`build-web-demo: ${what}`); };

// The app page.
let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const refs = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="([^"]+)"/g)].map(m => m[1]).filter(r => !/^(https?:|data:|#)/.test(r));
for (const rel of new Set(refs)) {
  must(fs.existsSync(path.join(ROOT, rel)), `index.html names ${rel}, which is missing`);
  if (rel === 'renderer.js') continue;
  copy(rel);
}
const ANCHOR = 'const api = window.electronAPI || fallbackApi;';
const renderer = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
const PREVIEW = 'const previewMode = !window.electronAPI;';
must(renderer.split(ANCHOR).length === 2, 'renderer.js no longer has its api line');
must(renderer.split(PREVIEW).length === 2, 'renderer.js no longer has its previewMode line');
// The demo is the browser preview (Test Mode, no native menu) with a bridge.
fs.writeFileSync(path.join(OUT, 'renderer.js'), renderer
  .replace(ANCHOR, `window.__loFallbackApi = fallbackApi; // web demo only (demo/build-web-demo.js)\n${ANCHOR}`)
  .replace(PREVIEW, 'const previewMode = true; // web demo only: always the browser preview (Test Mode)'));

const firstScript = html.indexOf('<script src=');
must(firstScript > 0, 'index.html has no script');
html = html.slice(0, firstScript)
  + '<script src="demo/seed-data.js"></script>\n  <script src="demo/demo-boot.js"></script>\n  <script src="demo/demo-api.js"></script>\n  '
  + html.slice(firstScript);
must(html.includes('<meta charset'), 'index.html has no charset line');
html = html.replace(/(<meta charset[^>]*>)/, '$1\n  <meta name="robots" content="noindex">');
must(html.includes('</head>'), 'index.html has no </head>');
html = html.replace('</head>', '  <link rel="stylesheet" href="demo/demo.css">\n</head>');
fs.writeFileSync(path.join(OUT, 'app.html'), html);

// The pictures the styles and scripts use.
(function walk(dir) {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (dir === 'assets' && SKIP_ASSETS.has(entry.name)) continue;
    if (entry.isDirectory()) walk(rel); else copy(rel);
  }
})('assets');

// The demo bridge, its seed and the page around the app.
const seed = fs.readFileSync(path.join(__dirname, 'seed.json'), 'utf8');
JSON.parse(seed);
fs.mkdirSync(path.join(OUT, 'demo'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'demo', 'seed-data.js'), `window.LO_DEMO_SEED = ${seed.trim()};\n`);
for (const f of ['demo-api.js', 'demo-boot.js', 'demo.css']) copy(path.join('demo', f));
for (const f of ['index.html', 'shell.css', 'shell.js']) copy(path.join('demo', 'shell', f), f);
copy('assets/brand/lights-out-icon-small.svg', 'demo-icon.svg');

// Hashes.
const files = [];
(function list(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) list(p); else files.push(p);
  }
})(OUT);
files.sort();
const sums = files.map(f => `${crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')}  ${path.relative(OUT, f).split(path.sep).join('/')}`);
fs.writeFileSync(path.join(OUT, 'SHA256SUMS'), sums.join('\n') + '\n');
const bytes = files.reduce((n, f) => n + fs.statSync(f).size, 0);
console.log(`web demo: ${files.length} files, ${(bytes / 1048576).toFixed(1)} MB in ${OUT}`);
