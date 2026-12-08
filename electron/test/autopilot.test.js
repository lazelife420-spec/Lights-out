'use strict';

// Autopilot Bedtime: the learned pattern must actually be reachable and the
// schedule must re-arm after firing.
//
// schedule() used to pick `autopilotBedtime || app.bedtime || learned`, which
// made the learned bedtime dead code -- app.bedtime is always populated, so
// the learned value was unreachable and autopilot aimed at the generic
// reminder bedtime instead of the pattern it had learned (settings.js
// documents autopilotBedtime=null as "use learned bedtime or configured
// bedtime", i.e. learned first). The fire callback also never re-armed, so a
// single fire (or a refused start) left autopilot spent until the app
// restarted -- silently disabling the feature on any machine that stayed up.

const assert = require('node:assert/strict');
const test = require('node:test');

const settingsPath = require.resolve('../settings');
const streaksPath = require.resolve('../streaks');
const receiptsPath = require.resolve('../runReceipts');
const watchdogPath = require.resolve('../watchdog');
const autopilotPath = require.resolve('../autopilot');

let sections;
let weekDays;
let receipts;
let watchdogCalls;

function loadAutopilot(app = {}, days = []) {
  sections = { app: { autopilotEnabled: true, ...app } };
  weekDays = days;
  receipts = [];
  watchdogCalls = [];
  require.cache[settingsPath] = {
    id: settingsPath, filename: settingsPath, loaded: true,
    exports: {
      getSection: (name) => sections[name] || {},
      updateSection: (name, val) => { Object.assign(sections[name] = sections[name] || {}, val); }
    }
  };
  require.cache[streaksPath] = {
    id: streaksPath, filename: streaksPath, loaded: true,
    exports: { getSummary: () => ({ weekDays }) }
  };
  require.cache[receiptsPath] = {
    id: receiptsPath, filename: receiptsPath, loaded: true,
    exports: {
      createRunReceipt: (state) => {
        const r = { id: `r_${receipts.length}`, result: 'running', startedAt: new Date().toISOString(), endedAt: null, notes: null, ...state };
        receipts.push(r);
        return r;
      },
      updateRunReceipt: (id, updates) => {
        const r = receipts.find(x => x.id === id);
        if (r) Object.assign(r, updates);
        return r || null;
      }
    }
  };
  require.cache[watchdogPath] = {
    id: watchdogPath, filename: watchdogPath, loaded: true,
    exports: { sync: (target) => { watchdogCalls.push(target); } }
  };
  delete require.cache[autopilotPath];
  return require('../autopilot');
}

const daysAt = (...times) => times.map((bedTime, i) => ({ date: `2026-10-${10 + i}`, bedTime }));
const fakeWindow = () => ({ isDestroyed: () => false, webContents: { send: () => {} } });

function withFakeTimers(fn) {
  const realSet = global.setTimeout;
  const realClear = global.clearTimeout;
  const timers = [];
  global.setTimeout = (cb, ms) => { const t = { cb, ms }; timers.push(t); return t; };
  global.clearTimeout = (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };
  try {
    return fn(timers);
  } finally {
    global.setTimeout = realSet;
    global.clearTimeout = realClear;
  }
}

test('learned bedtime wins over the generic configured bedtime', () => {
  const autopilot = loadAutopilot({ bedtime: '22:00' }, daysAt('01:55', '02:00', '02:05'));
  const status = autopilot.schedule(() => ({ success: true }), fakeWindow());
  assert.equal(status.targetBedtime, '02:00');
  autopilot.cancel();
});

test('explicit autopilot override still wins over the learned bedtime', () => {
  const autopilot = loadAutopilot({ bedtime: '22:00', autopilotBedtime: '23:45' }, daysAt('02:00', '02:00', '02:00'));
  const status = autopilot.schedule(() => ({ success: true }), fakeWindow());
  assert.equal(status.targetBedtime, '23:45');
  autopilot.cancel();
});

test('configured bedtime is the fallback when there is nothing learned', () => {
  const autopilot = loadAutopilot({ bedtime: '23:15' }, daysAt('02:00', '02:00')); // <3 samples
  const status = autopilot.schedule(() => ({ success: true }), fakeWindow());
  assert.equal(status.targetBedtime, '23:15');
  autopilot.cancel();
});

test('hard default holds when neither learned nor configured exists', () => {
  const autopilot = loadAutopilot({ bedtime: null });
  const status = autopilot.schedule(() => ({ success: true }), fakeWindow());
  assert.equal(status.targetBedtime, '22:30');
  autopilot.cancel();
});

test('getStatus reports the same effective bedtime the schedule will use', () => {
  const autopilot = loadAutopilot({ bedtime: '22:00' }, daysAt('02:10', '02:00', '01:50'));
  const status = autopilot.getStatus();
  assert.equal(status.bedtime, '02:00');
  autopilot.cancel();
});

test('getStatus reports the ending, length and Test Mode the next fire will use', () => {
  const saved = loadAutopilot({ bedtime: '22:00', action: 'lock', durationSeconds: 600, dryRun: true });
  withFakeTimers((timers) => {
    const starts = [];
    saved.schedule((opts) => { starts.push(opts); return { success: true }; }, fakeWindow());
    const status = saved.getStatus();
    assert.equal(status.scheduled, true);
    assert.ok(status.nextFireAt, 'an armed autopilot reports when its countdown starts');
    assert.deepEqual({ action: status.action, durationSeconds: status.durationSeconds, dryRun: status.dryRun },
      { action: 'lock', durationSeconds: 600, dryRun: true });
    timers[timers.length - 1].cb();
    assert.deepEqual({ action: starts[0].action, durationSeconds: starts[0].durationSeconds, dryRun: starts[0].dryRun },
      { action: status.action, durationSeconds: status.durationSeconds, dryRun: status.dryRun },
      'the reported plan is exactly what the fire starts');
  });
  saved.cancel();

  const defaults = loadAutopilot({ bedtime: '22:00' }).getStatus();
  assert.deepEqual({ action: defaults.action, durationSeconds: defaults.durationSeconds, dryRun: defaults.dryRun },
    { action: 'shutdown', durationSeconds: 28 * 60, dryRun: false });
});

test('a fired autopilot re-arms for the next night instead of going spent', () => {
  const autopilot = loadAutopilot({ bedtime: '22:00', durationSeconds: 600 }, daysAt('02:00', '02:00', '02:00'));
  const starts = [];
  withFakeTimers((timers) => {
    autopilot.schedule((opts) => { starts.push(opts); return { success: true }; }, fakeWindow());
    assert.equal(timers.length, 2); // warning + fire
    const fire = timers[timers.length - 1];
    fire.cb();
    assert.equal(starts.length, 1);
    assert.equal(starts[0].origin, 'autopilot');
    assert.equal(timers.length, 2, 'fire must leave a fresh warning + fire pair armed');
    assert.ok(timers[timers.length - 1].ms > 0);
    assert.equal(autopilot.getStatus().scheduled, true);
  });
  autopilot.cancel();
});

test('a refused start also re-arms rather than disabling the feature', () => {
  const autopilot = loadAutopilot({ bedtime: '22:00' }, daysAt('02:00', '02:00', '02:00'));
  withFakeTimers((timers) => {
    autopilot.schedule(() => ({ success: false }), fakeWindow());
    timers[timers.length - 1].cb();
    assert.equal(timers.length, 2, 're-arm must happen even when the start was refused');
  });
  autopilot.cancel();
});

// ─────────────────────────────────────────────────────────────────────────────
// Persisted arm + missed-fire receipt: an in-process timer cannot fire while
// the app is dead, so the arm is written to settings at schedule time and the
// next launch turns a stale arm into an honest 'missed' receipt.
// ─────────────────────────────────────────────────────────────────────────────

test('scheduling persists the armed fire time and syncs the watchdog', () => {
  const autopilot = loadAutopilot({ bedtime: '23:59' });
  autopilot.schedule(() => ({ success: true }), fakeWindow());
  assert.ok(sections.app.autopilotNextFireAt, 'nextFireAt must be persisted');
  assert.equal(new Date(sections.app.autopilotNextFireAt).getHours(), 23);
  assert.equal(watchdogCalls.length >= 1, true);
  assert.ok(watchdogCalls[watchdogCalls.length - 1] instanceof Date, 'watchdog armed with the fire time');
  autopilot.cancel();
});

test('cancel clears the persisted arm and disarms the watchdog', () => {
  const autopilot = loadAutopilot({ bedtime: '23:59' });
  autopilot.schedule(() => ({ success: true }), fakeWindow());
  assert.ok(sections.app.autopilotNextFireAt);
  autopilot.cancel();
  assert.equal(sections.app.autopilotNextFireAt, null);
  assert.equal(watchdogCalls[watchdogCalls.length - 1], null, 'watchdog disarmed on cancel');
});

test('a fired autopilot clears its arm before re-arming (no false missed receipt)', () => {
  const autopilot = loadAutopilot({ bedtime: '23:59' }, daysAt('02:00', '02:00', '02:00'));
  withFakeTimers((timers) => {
    autopilot.schedule(() => ({ success: true }), fakeWindow());
    timers[timers.length - 1].cb(); // fire
    assert.ok(sections.app.autopilotNextFireAt, 're-arm writes a fresh fire time');
    assert.equal(receipts.filter(r => r.result === 'missed').length, 0, 'the just-fired night must not be recorded as missed');
  });
  autopilot.cancel();
});

test('a stale persisted arm at launch records an honest missed receipt', () => {
  const pastArm = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const autopilot = loadAutopilot({ bedtime: '23:59', autopilotNextFireAt: pastArm });
  const status = autopilot.schedule(() => ({ success: true }), fakeWindow());
  const missed = receipts.filter(r => r.result === 'missed');
  assert.equal(missed.length, 1);
  assert.equal(missed[0].startedAt, pastArm, 'receipt documents the armed fire time that was missed');
  assert.equal(missed[0].notes.includes('not running'), true);
  assert.equal(status.missedReceiptId, missed[0].id);
  autopilot.cancel();
});

test('a future persisted arm is not treated as missed', () => {
  const futureArm = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const autopilot = loadAutopilot({ bedtime: '23:59', autopilotNextFireAt: futureArm });
  autopilot.schedule(() => ({ success: true }), fakeWindow());
  assert.equal(receipts.filter(r => r.result === 'missed').length, 0);
  autopilot.cancel();
});

// Wake, clock and time zone changes. Node timers run on their own clock, so a
// start armed hours ahead could land at the wrong wall-clock time after sleep
// or a clock change; resync() puts it back on the wall clock.
function armed(autopilot, timers) {
  const targetMs = Date.parse(autopilot.getStatus().nextFireAt);
  return { targetMs, fire: timers[timers.length - 1] };
}

test('a wake re-arms the start against the wall clock, warning included', () => {
  const autopilot = loadAutopilot({ autopilotBedtime: '23:15' });
  withFakeTimers((timers) => {
    autopilot.schedule(() => ({ success: true }), fakeWindow());
    const { targetMs } = armed(autopilot, timers);
    const result = autopilot.resync('resume', targetMs - 10 * 60 * 1000);
    assert.equal(result.action, 'rearmed');
    assert.equal(timers.length, 2, 'the old timers are replaced, not added to');
    assert.equal(timers[0].ms, 5 * 60 * 1000, 'warning 5 min before');
    assert.equal(timers[1].ms, 10 * 60 * 1000, 'start at the armed wall-clock time');
  });
  autopilot.cancel();
});

test('an overdue start found on wake fires now, and only once', () => {
  const autopilot = loadAutopilot({ autopilotBedtime: '23:15' });
  withFakeTimers((timers) => {
    const starts = [];
    autopilot.schedule((opts) => { starts.push(opts); return { success: true }; }, fakeWindow());
    const { targetMs } = armed(autopilot, timers);
    autopilot.resync('resume', targetMs + 60 * 1000);
    assert.equal(timers.length, 1, 'no 5-minute warning for a start that is already due');
    assert.equal(timers[0].ms, 0);
    timers[0].cb();
    assert.equal(starts.length, 1);
    assert.equal(starts[0].origin, 'autopilot');
    // The fire re-armed the next occurrence; a later wake re-arms that one
    // with a real delay and starts nothing.
    autopilot.resync('resume');
    assert.ok(timers[timers.length - 1].ms > 0);
    assert.equal(starts.length, 1);
  });
  autopilot.cancel();
});

test('the minute check leaves an on-time arm alone and re-arms after a clock jump', () => {
  const autopilot = loadAutopilot({ autopilotBedtime: '23:15' });
  withFakeTimers((timers) => {
    autopilot.schedule(() => ({ success: true }), fakeWindow());
    const before = timers.slice();
    assert.equal(autopilot.resync('tick').action, 'none');
    assert.deepEqual(timers, before, 'no drift, no change');
    const { targetMs } = armed(autopilot, timers);
    const jumped = Math.min(targetMs - 60 * 1000, Date.now() + 2 * 60 * 60 * 1000);
    const result = autopilot.resync('tick', jumped);
    assert.equal(result.action, 'rearmed');
    assert.equal(timers[timers.length - 1].ms, targetMs - jumped);
    assert.equal(autopilot.resync('tick', targetMs + 2 * 60 * 1000).action, 'rearmed', 'a start overdue by a minute or more is fired');
  });
  autopilot.cancel();
});

test('a time zone change re-plans the start for the new local time', () => {
  const saved = process.env.TZ;
  try {
    process.env.TZ = 'America/Los_Angeles';
    const autopilot = loadAutopilot({ autopilotBedtime: '23:15' });
    withFakeTimers(() => {
      autopilot.schedule(() => ({ success: true }), fakeWindow());
      const first = new Date(autopilot.getStatus().nextFireAt);
      process.env.TZ = 'America/New_York';
      const result = autopilot.resync('tick');
      assert.equal(result.action, 'rescheduled');
      const next = new Date(autopilot.getStatus().nextFireAt);
      assert.notEqual(next.getTime(), first.getTime());
      assert.equal(`${next.getHours()}:${next.getMinutes()}`, '23:15', 'still 23:15, now in the new zone');
    });
    autopilot.cancel();
  } finally {
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
  }
});

test('resync does nothing once autopilot is cancelled', () => {
  const autopilot = loadAutopilot({ autopilotBedtime: '23:15' });
  withFakeTimers((timers) => {
    autopilot.schedule(() => ({ success: true }), fakeWindow());
    autopilot.cancel();
    assert.equal(autopilot.resync('resume').action, 'none');
    assert.equal(timers.length, 0);
  });
});

test('main checks the Autopilot arm against the wall clock every minute', () => {
  const mainSource = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(mainSource, /autopilot\.schedule\(startTimer, mainWindow\);[\s\S]{0,400}setInterval\(\(\) => autopilot\.resync\('tick'\), 60000\);/);
});
