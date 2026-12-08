'use strict';
// scheduleWatermark.js: the time the Schedule checks reached, kept for the
// next launch. A damaged or odd file reads as null (nothing to catch up).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWatermarkStore, createFileWatermarkStore } = require('../scheduleWatermark');

function memory(initial = null, { fail = false } = {}) {
  const box = { data: initial, writes: 0, fail };
  const store = createWatermarkStore({ read: () => box.data, write: data => { if (box.fail) return false; box.writes++; box.data = structuredClone(data); return true; } });
  return { box, store };
}

test('values round-trip per kind, and an unchanged value is not written again', () => {
  const { box, store } = memory();
  assert.equal(store.get('timer'), null);
  assert.equal(store.set('timer', 1700000000000), true);
  assert.equal(store.set('timer', 1700000000000), true);
  assert.equal(box.writes, 1);
  assert.equal(store.set('lights', null), true);
  assert.equal(box.writes, 1, 'null over null is no change');
  assert.deepEqual(box.data, { schemaVersion: 1, timer: 1700000000000, lights: null, wifi: null });
  assert.equal(createWatermarkStore({ read: () => box.data, write: () => true }).get('timer'), 1700000000000);
});

test('odd, damaged or foreign data reads as null', () => {
  for (const data of [null, 'x', { schemaVersion: 2, timer: 5 }, { schemaVersion: 1, timer: -1, lights: 1.5 },
    { schemaVersion: 1, timer: '1700000000000' }, { schemaVersion: 1, timer: Infinity }]) {
    const { store } = memory(data);
    assert.equal(store.get('timer'), null);
    assert.equal(store.get('lights'), null);
  }
  const throwing = createWatermarkStore({ read: () => { throw new Error('unreadable'); }, write: () => true });
  assert.equal(throwing.get('timer'), null);
  assert.equal(memory().store.get('__proto__'), null);
  assert.equal(memory().store.set('constructor', 5), false);
});

test('a failed write returns false and keeps the last saved value', () => {
  const { box, store } = memory({ schemaVersion: 1, timer: 1000, lights: null });
  box.fail = true;
  assert.equal(store.set('timer', 2000), false);
  assert.equal(store.get('timer'), 1000);
  box.fail = false;
  assert.equal(store.set('timer', 2000), true);
  assert.equal(store.get('timer'), 2000);
});

test('the file store writes a small file of times only and reads it back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-watermark-'));
  try {
    const file = path.join(dir, 'schedule-checked-through.json');
    const store = createFileWatermarkStore(() => file);
    assert.equal(store.get('timer'), null, 'no file yet');
    assert.equal(store.set('timer', 1765000000000), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { schemaVersion: 1, timer: 1765000000000, lights: null, wifi: null });
    assert.equal(createFileWatermarkStore(() => file).get('timer'), 1765000000000);
    fs.writeFileSync(file, '{not json');
    assert.equal(createFileWatermarkStore(() => file).get('timer'), null);
    assert.deepEqual(fs.readdirSync(dir), ['schedule-checked-through.json'], 'no temp file left behind');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
