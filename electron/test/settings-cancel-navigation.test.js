'use strict';
// Settings › Back and Cancel leave Settings immediately and then reload the
// hidden form from saved values. Awaiting the reload first made Back lag
// (CI: past the packaged lane's 300 ms) and let a late close bounce a user who
// had already navigated away (installed layout proof: Night Modes -> Tonight).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8').replace(/\r\n/g, '\n');

function handlerBody(el) {
  const start = src.indexOf(`els.${el}.addEventListener('click', () => {`);
  if (start < 0) return null;
  const end = src.indexOf('\n  });', start);
  return src.slice(start, end);
}

test('Settings Back closes first, then writes what is left without awaiting', () => {
  const body = handlerBody('modalClose');
  assert.ok(body, 'Back handler found');
  const closeAt = body.indexOf('closeSettingsPanel()');
  const flushAt = body.indexOf('flushSettingsSave()');
  assert.ok(closeAt >= 0 && flushAt > closeAt, 'closes before writing');
  assert.doesNotMatch(body, /await |discardSettingsPanelChanges/, 'nothing delays leaving Settings, and nothing is thrown away');
});

test('Settings has no Save or Cancel: each change queues one quiet save', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /btn-save-opt|btn-cancel-opt|set-live-tag/);
  const start = src.indexOf("const SETTINGS_SAVE_NOTE");
  const block = src.slice(start, src.indexOf('// Persist everything currently shown', start));
  const saves = [];
  let release;
  const timers = new Map(); let nextTimer = 0;
  const box = {
    els: { panelSet: { classList: { add() {} } }, setDirtyNote: { textContent: '' } },
    setTimeout: fn => { timers.set(++nextTimer, fn); return nextTimer; },
    clearTimeout: id => timers.delete(id),
    saveSettingsPanel: opts => { saves.push(opts); return new Promise(resolve => { release = resolve; }); }
  };
  require('node:vm').runInNewContext(`${block}\nthis.queue = queueSettingsSave; this.run = runSettingsSave; this.flush = flushSettingsSave;`, box);
  box.queue(); box.queue(); box.queue();
  assert.equal(timers.size, 1, 'a burst of changes is one write');
  const leaving = box.flush();
  assert.equal(timers.size, 0);
  assert.equal(saves.length, 1);
  assert.equal(saves[0].quiet, true);
  const second = box.run();
  assert.equal(saves.length, 1, 'never two writes at once');
  release(true); await new Promise(setImmediate);
  assert.equal(saves.length, 2, 'a change made during a write is written next');
  release(true); await Promise.all([leaving, second]);
  assert.equal(box.els.setDirtyNote.textContent, 'Saved');
  box.queue(); const failing = box.flush(); release(false); await failing;
  assert.match(box.els.setDirtyNote.textContent, /^Not saved/, 'a failed write is said');
});

// v11.3.3 audit follow-up: reopening Settings while the discard reload is
// still in flight makes the panel inert until it lands.
test('a reopened Settings panel is inert until the late discard reload lands', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(src, /function openSettingsPanel\(\) \{\n\s+if \(typeof settingsDiscardInFlight !== 'undefined' && settingsDiscardInFlight && els\.panelSet\) els\.panelSet\.inert = true;/);
  assert.match(src, /settingsDiscardInFlight === discardToken\) \{\n\s+settingsDiscardInFlight = null;\n\s+if \(els\.panelSet\) els\.panelSet\.inert = false;/);
});
