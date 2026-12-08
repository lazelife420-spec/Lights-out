'use strict';

// Schedule page: the one-time missed-rule note, and each imported calendar's
// own auto-start choice (Test Mode countdown, real countdown or list only).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const os = require('node:os');

const source = fs.readFileSync(path.join(__dirname, '..', 'renderer-calendar.js'), 'utf8');
const between = (from, to) => {
  const a = source.indexOf(from);
  const b = source.indexOf(to, a);
  assert.ok(a >= 0 && b > a, `block ${from} found`);
  return source.slice(a, b);
};
const MISSED_BLOCK = between('const MISSED_ANNOUNCED_KEY', '// Saves everything EXCEPT builtin.rules');
const IMPORT_BLOCK = between('const CAL_IMPORT_SOURCES', 'function showProviderPanel(');

function fakeElement(tag) {
  const el = {
    tagName: tag.toUpperCase(), children: [], dataset: {}, hidden: false, disabled: false, textContent: '', value: '', listeners: {},
    append(...kids) { for (const k of kids) { k.parentNode = el; el.children.push(k); if (tag === 'select' && el.value === '' && k.tagName === 'OPTION') el.value = k.value; } },
    insertBefore(kid, ref) { kid.parentNode = el; const i = ref ? el.children.indexOf(ref) : -1; if (i < 0) el.children.push(kid); else el.children.splice(i, 0, kid); },
    addEventListener(type, fn) { (el.listeners[type] ||= []).push(fn); },
    querySelector(selector) {
      const walk = node => {
        for (const kid of node.children) {
          if (selector.startsWith('.') ? String(kid.className || '').split(' ').includes(selector.slice(1)) : kid.tagName === selector.toUpperCase()) return kid;
          const found = walk(kid);
          if (found) return found;
        }
        return null;
      };
      return walk(el);
    }
  };
  return el;
}

function sandbox(extra = {}) {
  const ids = {};
  const store = new Map();
  const notices = [];
  const document = {
    getElementById: id => ids[id] || null,
    createElement: tag => fakeElement(tag)
  };
  const register = node => {
    if (node.id) ids[node.id] = node;
    for (const kid of node.children || []) register(kid);
  };
  const context = {
    console, JSON, Date, Set, Object, Array, String, Number, Promise,
    document,
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    notify: (text, tone, duration) => notices.push({ text, tone, duration }),
    schClock: d => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() >= 12 ? 'PM' : 'AM'}`,
    actionLabel: a => ({ shutdown: 'Shutdown', sleep: 'Sleep', hibernate: 'Hibernate' }[a] || a),
    ...extra
  };
  vm.createContext(context);
  return { context, ids, store, notices, register };
}

// The missed-rule wording depends on the calendar day ("at 9:14 PM" today,
// "yesterday at 11:34 PM" before midnight), so the note runs on a fixed clock:
// today at local noon. On the real clock these tests failed whenever they ran
// in the hour after midnight.
const NOON = (() => { const d = new Date(); d.setHours(12, 0, 0, 0); return d.getTime(); })();
class NoonDate extends Date {
  constructor(...args) { if (args.length) super(...args); else super(NOON); }
  static now() { return NOON; }
}

function missedPage() {
  const box = sandbox({ Date: NoonDate });
  vm.runInContext(`${MISSED_BLOCK}
this.render = renderMissedNotice; this.dismiss = dismissMissedNotice; this.text = missedNoticeText;`, box.context);
  box.ids['sch-missed-note'] = { hidden: true };
  box.ids['sch-missed-text'] = { textContent: '' };
  return box;
}

const at = (minutesAgo, now = NOON) => new Date(now - minutesAgo * 60000).toISOString();
const missed = (key, minutesAgo, extra = {}) => ({ occurrenceKey: key, name: 'Bedtime', status: 'missed', reason: 'missed-late', scheduledFor: at(minutesAgo), at: at(minutesAgo - 1), ...extra });

test('a new missed rule is announced once (toast and bell) and noted until Dismiss', () => {
  const page = missedPage();
  const entries = [missed('k1', 30), { occurrenceKey: 'k0', name: 'Done', status: 'simulated', at: at(60) }];
  page.context.render(entries);
  assert.equal(page.notices.length, 1, 'announced');
  assert.equal(page.notices[0].tone, 'warning');
  assert.match(page.notices[0].text, /^“Bedtime” at \d+:\d\d [AP]M was missed: the PC was asleep or Lights Out was busy\. Missed rules never run late\.$/);
  assert.equal(page.ids['sch-missed-note'].hidden, false);
  assert.equal(page.ids['sch-missed-text'].textContent, page.notices[0].text);

  page.context.render(entries);
  assert.equal(page.notices.length, 1, 'never announced twice');
  assert.equal(page.ids['sch-missed-note'].hidden, false, 'the note stays until Dismiss');

  page.context.dismiss();
  assert.equal(page.ids['sch-missed-note'].hidden, true);
  page.context.render(entries);
  assert.equal(page.ids['sch-missed-note'].hidden, true, 'a dismissed miss stays dismissed');
  assert.equal(page.notices.length, 1);
});

test('a later miss is told and noted again, alone', () => {
  const page = missedPage();
  page.context.render([missed('k1', 30)]);
  page.context.dismiss();
  page.context.render([missed('k2', 5, { name: 'Lamp off', reason: 'Lights Out was not running at that time' }), missed('k1', 30)]);
  assert.equal(page.notices.length, 2);
  assert.match(page.notices[1].text, /^“Lamp off” at .* was missed: Lights Out was not running\./);
  assert.equal(page.ids['sch-missed-note'].hidden, false);
  assert.doesNotMatch(page.ids['sch-missed-text'].textContent, /Bedtime/, 'the dismissed one is not repeated');
});

test('a timer that turns missed after a newer miss was told is still told', () => {
  // A countdown the PC slept through becomes missed at wake, keeping its
  // earlier claim time; a time mark would have skipped it.
  const page = missedPage();
  page.context.render([missed('rule-late', 10)]);
  page.context.render([missed('rule-late', 10), missed('timer-old', 120, { reason: null, at: at(119) })]);
  assert.equal(page.notices.length, 2);
  assert.match(page.notices[1].text, /“Bedtime”/);
});

test('misses older than 7 days are never announced (an update does not tell old history)', () => {
  const page = missedPage();
  page.context.render([missed('old', 8 * 24 * 60), { occurrenceKey: 'no-time', name: 'X', status: 'missed' }]);
  assert.equal(page.notices.length, 0);
  assert.equal(page.ids['sch-missed-note'].hidden, true);
});

test('several misses are summed up with at most three named', () => {
  const page = missedPage();
  const list = [1, 2, 3, 4, 5].map(i => missed(`k${i}`, i * 10, { name: `Rule ${i}` }));
  page.context.render(list);
  assert.match(page.notices[0].text, /^5 rules were missed: “Rule 1” at .*, “Rule 2” at .*, “Rule 3” at .* and 2 more\. Missed rules never run late\.$/);
});

test('a miss before midnight says yesterday; an older one names its day', () => {
  const page = missedPage();
  const lateYesterday = new Date(NOON);
  lateYesterday.setDate(lateYesterday.getDate() - 1);
  lateYesterday.setHours(23, 30, 0, 0);
  page.context.render([missed('late', 0, { scheduledFor: lateYesterday.toISOString(), at: new Date(NOON).toISOString() })]);
  assert.equal(page.notices.length, 1);
  assert.match(page.notices[0].text, /^“Bedtime” yesterday at 11:30 PM was missed: /);

  const older = page.context.text([missed('older', 3 * 24 * 60)]);
  assert.doesNotMatch(older, /yesterday|“Bedtime” at /, 'three days back is neither today nor yesterday');
  assert.match(older, /^“Bedtime” .+ at \d+:\d\d [AP]M was missed: /);
});

test('remembered occurrences are capped and damaged storage reads as none', () => {
  const page = missedPage();
  page.store.set('lightsout.missedAnnounced', '{not json');
  page.context.render([missed('k1', 30)]);
  assert.equal(page.notices.length, 1, 'damaged storage: told again rather than never');
  const many = Array.from({ length: 80 }, (_, i) => missed(`m${i}`, 5));
  page.context.render(many);
  assert.equal(JSON.parse(page.store.get('lightsout.missedAnnounced')).length, 64);
});

test('the note is plain text: a rule name is never markup', () => {
  const page = missedPage();
  page.context.render([missed('k1', 30, { name: '<img src=x onerror=alert(1)>' })]);
  assert.match(page.ids['sch-missed-text'].textContent, /“<img src=x onerror=alert\(1\)>”/);
  assert.match(source, /if \(text\) text\.textContent = missedNoticeText\(missedPending\);/);
});

// ── Imported calendars ──────────────────────────────────────────────────────

function importPage(api) {
  const box = sandbox({ api, fetchAndRenderEvents: async () => { box.fetches = (box.fetches || 0) + 1; } });
  vm.runInContext(`${IMPORT_BLOCK}
this.policy = calImportPolicy; this.help = calImportHelp; this.setup = setupImportPolicies; this.render = renderImportPolicies; this.save = saveImportPolicy;`, box.context);
  for (const src of ['ical', 'google', 'outlook', 'calendly']) {
    const panel = fakeElement('div');
    panel.id = `cal-cfg-${src}`;
    const check = fakeElement('button');
    panel.append(fakeElement('input'), check);
    box.ids[panel.id] = panel;
  }
  return box;
}

test('each imported calendar reads as a Test Mode countdown unless the user chose otherwise', () => {
  const page = importPage({});
  const p = (cal, src) => JSON.parse(JSON.stringify(page.context.policy(cal, src)));
  assert.deepEqual(p({}, 'ical'), { mode: 'test', action: 'shutdown', offsetMinutes: 0 });
  assert.deepEqual(p(null, 'ical'), { mode: 'test', action: 'shutdown', offsetMinutes: 0 });
  assert.deepEqual(p({ builtin: { action: 'sleep' } }, 'google'), { mode: 'test', action: 'sleep', offsetMinutes: 0 }, 'the legacy ending carries over');
  assert.deepEqual(p({ importedEvents: { google: { mode: 'real', action: 'hibernate' } } }, 'google'), { mode: 'real', action: 'hibernate', offsetMinutes: 0 });
  assert.deepEqual(p({ importedEvents: { google: { mode: 'real' } } }, 'ical'), { mode: 'test', action: 'shutdown', offsetMinutes: 0 }, 'one calendar never sets another');
  assert.deepEqual(p({ importedEvents: { ical: { mode: 'REAL', action: 'reboot' } } }, 'ical'), { mode: 'test', action: 'shutdown', offsetMinutes: 0 });
  assert.deepEqual(p({ importedEvents: { ical: { mode: 'list', action: 'none' } } }, 'ical'), { mode: 'list', action: 'none', offsetMinutes: 0 });
  assert.deepEqual(p({ importedEvents: Object.create({ ical: { mode: 'real' } }) }, 'ical'), { mode: 'test', action: 'shutdown', offsetMinutes: 0 }, 'an inherited key is not a choice');
});

test('renderer and main read the same choice for every stored value', () => {
  const cp = require('../calendarProviders');
  const page = importPage({});
  const values = [undefined, null, 'real', ['real'], {}, { mode: 'real' }, { mode: 'list' }, { mode: 'test', action: 'sleep' },
    { mode: 'real', action: 'none' }, { mode: 'force', action: 'hibernate' }, { action: 'logoff' }, { mode: 1, action: true }, { mode: 'real', offsetMinutes: -30 }, { offsetMinutes: 45 }, { offsetMinutes: '15' }];
  for (const legacy of [undefined, 'sleep', 'reboot']) {
    for (const value of values) {
      const cal = { builtin: legacy ? { action: legacy } : {}, importedEvents: { ical: value } };
      assert.deepEqual(JSON.parse(JSON.stringify(page.context.policy(cal, 'ical'))), cp.importedEventPolicy(cal, 'ical'), JSON.stringify(cal));
    }
  }
});

test('the help line says what will really happen', () => {
  const page = importPage({});
  assert.equal(page.context.help('list', 'shutdown'), 'Events are listed here and never start a countdown.');
  assert.match(page.context.help('test', 'sleep'), /^Test Mode: .* simulates sleep\. Nothing powers off\.$/);
  assert.match(page.context.help('real', 'hibernate'), /^Real: .* a real countdown that ends in hibernate\.$/);
  assert.match(page.context.help('real', 'none'), /ends in no PC action\.$/);
  assert.match(page.context.help('test', 'sleep', -30), /Nothing powers off\. It starts 30 min before the event and runs to the event's end\.$/);
  assert.match(page.context.help('real', 'sleep', 30), /It starts 30 min after the event starts and runs/);
});

test('each provider panel gets its own labelled choice, built once, and shows the stored values', () => {
  const page = importPage({});
  page.context.setup();
  page.context.setup();
  for (const src of ['ical', 'google', 'outlook', 'calendly']) {
    const panel = page.ids[`cal-cfg-${src}`];
    const boxes = panel.children.filter(c => c.className === 'cal-import-policy');
    assert.equal(boxes.length, 1, `${src}: built once`);
    assert.equal(panel.children.indexOf(boxes[0]), 1, `${src}: before the Check button`);
    page.register(boxes[0]);
    const labels = boxes[0].children.flatMap(c => c.children || []).filter(c => c.tagName === 'LABEL');
    assert.deepEqual(labels.map(l => l.htmlFor), [`cal-mode-${src}`, `cal-ending-${src}`, `cal-offset-${src}`], 'every select has a label');
  }
  page.context.render({ importedEvents: { google: { mode: 'real', action: 'sleep' }, outlook: { mode: 'list' } } });
  assert.equal(page.ids['cal-mode-ical'].value, 'test');
  assert.equal(page.ids['cal-import-help-ical'].dataset.tone, 'test');
  assert.equal(page.ids['cal-mode-google'].value, 'real');
  assert.equal(page.ids['cal-ending-google'].value, 'sleep');
  assert.equal(page.ids['cal-import-help-google'].dataset.tone, 'real');
  assert.equal(page.ids['cal-mode-outlook'].value, 'list');
  assert.equal(page.ids['cal-ending-outlook'].disabled, true, 'list only has no ending');
  assert.equal(page.ids['cal-offset-outlook'].disabled, true, 'list only has no start offset');
  assert.equal(page.ids['cal-offset-google'].value, '0');
  assert.equal(page.ids['cal-ending-ical'].disabled, false);
});

test('a change saves only that calendar, says so, and re-reads main', async () => {
  const saves = [];
  const page = importPage({
    saveCalendarSettings: async patch => { saves.push(JSON.parse(JSON.stringify(patch))); return {}; },
    getCalendarSettings: async () => ({ importedEvents: { google: { mode: 'real', action: 'sleep' } } })
  });
  page.context.setup();
  for (const src of ['ical', 'google', 'outlook', 'calendly']) page.register(page.ids[`cal-cfg-${src}`]);
  page.ids['cal-mode-google'].value = 'real';
  page.ids['cal-ending-google'].value = 'sleep';
  await page.context.save('google');
  assert.deepEqual(saves, [{ importedEvents: { google: { mode: 'real', action: 'sleep', offsetMinutes: 0 } } }]);
  assert.equal(page.notices[0].tone, 'warning', 'a real countdown is said as a warning');
  assert.match(page.notices[0].text, /real countdowns/);
  assert.equal(page.fetches, 1, 'the pills and hero are re-read from main');
  assert.equal(page.ids['cal-import-help-google'].dataset.tone, 'real');

  page.context.api.saveCalendarSettings = async () => { throw new Error('disk full'); };
  page.context.api.getCalendarSettings = async () => ({ importedEvents: {} });
  page.ids['cal-mode-ical'].value = 'real';
  await page.context.save('ical');
  assert.equal(page.notices[1].tone, 'error');
  assert.match(page.notices[1].text, /could not save/);
  assert.equal(page.ids['cal-mode-ical'].value, 'test', 'the select goes back to what main holds');
});

test('the change listener saves through the queue, one at a time', async () => {
  let inFlight = 0;
  let most = 0;
  const page = importPage({
    saveCalendarSettings: async () => { inFlight++; most = Math.max(most, inFlight); await new Promise(r => setTimeout(r, 5)); inFlight--; return {}; },
    getCalendarSettings: async () => ({})
  });
  page.context.setup();
  page.register(page.ids['cal-cfg-ical']);
  const select = page.ids['cal-mode-ical'];
  select.listeners.change[0]();
  select.listeners.change[0]();
  await page.context.save('ical');
  assert.equal(most, 1);
});

// ── Settings: an import can make a calendar safer, never real ────────────────

function loadSettings(dir) {
  const file = path.join(__dirname, '..', 'settings.js');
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

test('an import brings Test Mode, list only and endings in, but never a real countdown', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-imported-cal-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const settings = loadSettings(dir);
  assert.deepEqual(settings.getSection('calendar').importedEvents, {}, 'default: no choice, so Test Mode');
  settings.updateSection('calendar', { importedEvents: { google: { mode: 'real', action: 'hibernate' } } });

  const value = settings.importableSection('calendar', { importedEvents: {
    ical: { mode: 'real', action: 'sleep' }, google: { mode: 'test' }, outlook: { mode: 'list' },
    calendly: { mode: 'real' }, evil: { mode: 'real' }, __proto__: { mode: 'real' }
  } });
  assert.deepEqual(JSON.parse(JSON.stringify(value.importedEvents)), { ical: { action: 'sleep' }, google: { mode: 'test' }, outlook: { mode: 'list' } });
  assert.equal(value.runLightRules, false);

  settings.updateSection('calendar', value);
  const after = settings.getSection('calendar').importedEvents;
  assert.deepEqual(after.ical, { action: 'sleep' }, 'a file’s real countdown is not taken');
  assert.deepEqual(after.google, { mode: 'test', action: 'hibernate' }, 'a safer choice comes in; this PC keeps its ending');
  assert.deepEqual(after.outlook, { mode: 'list' });
  assert.equal(after.calendly, undefined);

  // A file that says real for a calendar this PC set to real keeps this PC's.
  settings.updateSection('calendar', { importedEvents: { outlook: { mode: 'real' } } });
  settings.updateSection('calendar', settings.importableSection('calendar', { importedEvents: { outlook: { mode: 'real', action: 'sleep' } } }));
  assert.deepEqual(settings.getSection('calendar').importedEvents.outlook, { mode: 'real', action: 'sleep' });
});
