'use strict';
// The browser demo (demo/build-web-demo.js): the real app page with the demo
// bridge in front, nothing else changed, and Test Mode from the start.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

test('the web demo is the app page with the demo bridge loaded first', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-demo-'));
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'demo', 'build-web-demo.js'), out], { stdio: 'pipe' });
    const app = fs.readFileSync(path.join(out, 'app.html'), 'utf8');
    assert.match(app, /<meta name="robots" content="noindex">/);
    const first = app.indexOf('<script src=');
    assert.equal(app.slice(first, app.indexOf('</script>', first)), '<script src="demo/seed-data.js">');
    assert.ok(app.indexOf('demo/demo-api.js') < app.indexOf('src="renderer.js"'));
    // The app page is otherwise the shipped one.
    const shipped = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const strip = s => s.replace(/\s*<meta name="robots"[^>]*>/, '').replace(/<script src="demo\/[^"]+"><\/script>\s*/g, '').replace(/ {2}<link rel="stylesheet" href="demo\/demo\.css">\n/, '');
    assert.equal(strip(app), shipped);
    const renderer = fs.readFileSync(path.join(out, 'renderer.js'), 'utf8');
    const original = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
    assert.match(renderer, /window\.__loFallbackApi = fallbackApi;/);
    assert.match(renderer, /const previewMode = true;/);
    assert.equal(renderer.split('\n').length, original.split('\n').length + 1);
    const sums = fs.readFileSync(path.join(out, 'SHA256SUMS'), 'utf8').trim().split('\n');
    assert.ok(sums.some(l => l.endsWith('  index.html')) && sums.some(l => l.endsWith('  demo/seed-data.js')));
    // Free and Pro are labelled, and no unopened checkout address ships in the demo.
    assert.match(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), /Demo: Free \+ Pro features shown/);
    assert.match(fs.readFileSync(path.join(out, 'demo', 'demo.css'), 'utf8'), /\.pro-tag \{ display: inline !important; \}/);
    assert.doesNotMatch(fs.readFileSync(path.join(out, 'demo', 'seed-data.js'), 'utf8'), /cachevault\.theprooffoundry\.com/);
    assert.ok(!fs.existsSync(path.join(out, 'main.js')) && !fs.existsSync(path.join(out, 'preload.js')));
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('the demo seed was made by the app code and holds no real PC data', () => {
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'demo', 'seed.json'), 'utf8'));
  assert.equal(seed.proofVerify.ok, true);
  assert.equal(seed.windowsCheck.didNotHappen, 1);
  assert.ok(seed.grid.nights.some(n => n.state === 'confirmed'));
  assert.equal(seed.wakeView.wake.kind, 'timer');
  assert.equal(seed.proStatus.license.to, 'Demo visitor');
  assert.doesNotMatch(JSON.stringify(seed), /C:\\\\Users\\\\|KickA|@gmail/i);
});
