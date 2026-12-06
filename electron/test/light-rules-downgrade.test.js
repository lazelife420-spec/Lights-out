'use strict';
// Light rules and older builds (docs/LIGHT_CONTROL_V1.md, step 4).
//
// v11.5.2 turns every entry of calendar.builtin.rules into a timer rule that
// defaults to Shutdown after 60 minutes. Light rules therefore live in
// calendar.lightRules, which v11.5.2 never reads. These tests load the real
// v11.5.2 loader and scheduler (test/fixtures/v11.5.2, unchanged copies of the
// published files) with a settings file a newer build wrote, and check that
// nothing can start: no calendar event, no timer rule, on load, after a save
// and after an import. The current build refuses a light rule as a timer
// rule even if one were found in builtin.rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const OLD = path.join(__dirname, 'fixtures', 'v11.5.2');
const NOW = path.join(__dirname, '..');

const LIGHT_RULES = [
  { id: 'light-wake', label: 'Wake light', repeat: 'weekly', time: '07:00', days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    enabled: true, change: { mode: 'on', level: 60, white: 3000, lights: { scope: 'all' } } },
  { id: 'light-off', label: 'Lights off', repeat: 'monthly', time: '23:00', monthDays: [-1], enabled: true,
    change: { mode: 'off', lights: { scope: 'room', room: 'Bedroom' } } },
  { id: 'light-once', label: 'Party', repeat: 'once', date: '2026-12-31', time: '20:00', enabled: true,
    change: { mode: 'on', scene: 'evening-reading' } }
];

// Loads a settings.js (old or current) against a temp profile.
function loadSettings(dir, file) {
  const m = new Module(file, module);
  m.filename = file;
  m.paths = module.paths;
  m.require = request => request === 'electron' ? { app: { getPath: () => dir }, safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: text => Buffer.from('fixture:' + text),
    decryptString: bytes => bytes.toString().slice(8)
  } } : require(request.startsWith('.') ? path.resolve(path.dirname(file), request) : request);
  m._compile(fs.readFileSync(file, 'utf8'), file);
  return m.exports;
}

function profile(t, calendar) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-light-rules-downgrade-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ calendar }, null, 2));
  return dir;
}

const oldProviders = () => require(path.join(OLD, 'calendarProviders.js'));
const FROM = new Date(2026, 11, 1, 0, 0);   // 1 December 2026, local time

test('the v11.5.2 fixture is the published code, unchanged', () => {
  const readme = fs.readFileSync(path.join(OLD, 'README.md'), 'utf8');
  const files = ['calendar.js', 'calendarProviders.js', 'calendarRecurrence.js', 'clockFaces.js', 'routineModel.js', 'settings.js'];
  for (const file of files) {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(OLD, file))).digest('hex');
    assert.ok(readme.includes(`| ${file} | ${hash} |`), `${file} matches its recorded SHA-256`);
  }
});

test('v11.5.2 loads a file with light rules and schedules nothing from them', t => {
  const dir = profile(t, { enabled: true, autoStartFromEvents: true, builtin: { enabled: true, rules: [] }, lightRules: LIGHT_RULES });
  const old = loadSettings(dir, path.join(OLD, 'settings.js'));
  const calendar = old.getSection('calendar');
  assert.deepEqual(calendar.builtin.rules, [], 'no timer rule appears');
  assert.deepEqual(oldProviders().getDefaultCalendarEvents(calendar.builtin, FROM, 60), [], 'no calendar event in the next 60 days');
});

test('v11.5.2 keeps its own timer rules exactly; light rules add no event to them', t => {
  const timer = { id: 'bed', label: 'Bedtime', time: '22:30', days: ['mon'], action: 'sleep', durationMinutes: 30, enabled: true };
  const dir = profile(t, { enabled: true, autoStartFromEvents: true, builtin: { enabled: true, rules: [timer] }, lightRules: LIGHT_RULES });
  const old = loadSettings(dir, path.join(OLD, 'settings.js'));
  const events = oldProviders().getDefaultCalendarEvents(old.getSection('calendar').builtin, FROM, 31);
  assert.ok(events.length > 0);
  for (const event of events) {
    assert.equal(event.action, 'sleep', 'only the timer rule, with its own action');
    assert.equal(event.start.getHours() * 60 + event.start.getMinutes(), 22 * 60 + 30);
  }
  assert.ok(!events.some(e => /Wake light|Lights off|Party/.test(JSON.stringify(e))), 'no event comes from a light rule');
});

test('a v11.5.2 save and an import start nothing; a newer build reads what is left', t => {
  const dir = profile(t, { enabled: true, autoStartFromEvents: true, builtin: { enabled: true, rules: [] }, lightRules: LIGHT_RULES });
  const old = loadSettings(dir, path.join(OLD, 'settings.js'));
  // A save on the old build, as Schedule does when a timer rule changes.
  old.updateSection('calendar', { builtin: { enabled: true, rules: [] } }, { requireSave: true });
  const savedFile = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  assert.deepEqual(savedFile.calendar.builtin.rules, []);
  assert.deepEqual(savedFile.calendar.lightRules, LIGHT_RULES, 'v11.5.2 keeps the light rules as they are, so an upgrade gets them back');
  // An import of a backup a newer build wrote.
  const imported = old.importableSection('calendar', { builtin: { enabled: true, rules: [] }, lightRules: LIGHT_RULES });
  assert.deepEqual(oldProviders().getDefaultCalendarEvents(imported.builtin || { rules: [] }, FROM, 60), []);
  old.updateSection('calendar', imported, { requireSave: true });
  assert.deepEqual(oldProviders().getDefaultCalendarEvents(old.getSection('calendar').builtin, FROM, 60), []);
  // Back on a newer build: the light rules are there and no timer rule is.
  const now = loadSettings(dir, path.join(NOW, 'settings.js'));
  assert.deepEqual(now.getSection('calendar').builtin.rules, []);
  assert.deepEqual(now.getSection('calendar').lightRules, LIGHT_RULES);
});

test('even misplaced in builtin.rules, the current build never reads a light rule as a timer', () => {
  const current = require(path.join(NOW, 'calendarProviders.js'));
  const model = require(path.join(NOW, 'routineModel.js'));
  assert.deepEqual(current.getDefaultCalendarEvents({ rules: LIGHT_RULES }, FROM, 60), []);
  for (const rule of LIGHT_RULES) assert.throws(() => model.fromWindowsRule(rule), /not a timer rule/);
  for (const rule of LIGHT_RULES) assert.equal(model.fromWindowsLightRule(rule).actions[0].type, 'lights.set');
});
