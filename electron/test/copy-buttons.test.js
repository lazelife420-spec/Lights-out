'use strict';
// Every Copy button was dead from 11.1.3 to 11.9.0's first candidate: the app
// denies its pages all web permissions, and navigator.clipboard needs one.
// Copies go through main's write-only copy-text instead.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(dir, f), 'utf8');

test('no page uses the web clipboard, which the app denies', () => {
  assert.match(read('main.js'), /setPermissionCheckHandler\(\(\) => false\)/);
  for (const f of fs.readdirSync(dir).filter(n => /^renderer.*\.js$|\.html$/.test(n))) assert.doesNotMatch(read(f), /navigator\.clipboard/, f);
});

test('copy-text writes what it is given, from the main window only, and rejects otherwise', async () => {
  const main = read('main.js');
  const start = main.indexOf("ipcMain.handle('copy-text'");
  const body = main.slice(start, main.indexOf('});', start) + 3);
  let handler = null; const wrote = [];
  new Function('ipcMain', 'fromPrimaryWindow', 'clipboard', body)({ handle: (_c, fn) => { handler = fn; } }, e => e.primary, { writeText: t => wrote.push(t) });
  assert.deepEqual(await handler({ primary: true }, 'Receipt'), { success: true });
  await assert.rejects(handler({ primary: false }, 'x'));
  for (const bad of ['', null, 5, 'x'.repeat(2000001)]) await assert.rejects(handler({ primary: true }, bad));
  assert.deepEqual(wrote, ['Receipt']);
  assert.match(read('preload.js'), /copyText: text => ipcRenderer\.invoke\('copy-text', text\)/);
  assert.doesNotMatch(read('preload.js'), /readText/);
});
