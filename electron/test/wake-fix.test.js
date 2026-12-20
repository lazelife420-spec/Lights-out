'use strict';
// "Stop it waking this PC" (wakeFix.js). A pretend Windows: no real power,
// device or task setting is read or changed.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../wakeFix');

// What the elevated PowerShell is given once the outer quotes come off.
const decode = cmd => /-Command "([^"]*)"$/.exec(/-ArgumentList '((?:[^']|'')*)'/.exec(cmd)[1].replace(/''/g, "'"))[1];
function pc({ allow = true, obey = true, devices = ['HID-compliant mouse', 'Intel(R) Ethernet'], task = true } = {}) {
  const p = { armed: new Set(devices), task, store: [], elevated: [], blind: false, atElevation: null };
  p.fix = F.createWakeFix({
    readArmed: async () => { if (p.blind) throw new Error('refused'); return [...p.armed]; },
    executePS: async cmd => {
      if (/LO_TASK/.test(cmd)) return p.blind ? '' : `LO_TASK:${p.task ? 'True' : 'False'}`;
      p.atElevation = JSON.parse(JSON.stringify(p.store));
      if (!allow) return 'LO_FIX:refused';
      const inner = decode(cmd);
      p.elevated.push(inner);
      if (obey) {
        for (const m of inner.matchAll(/'((?:[^']|'')*)'/g)) {
          const n = m[1].replace(/''/g, "'");
          if (/devicedisablewake/.test(inner)) p.armed.delete(n);
          else if (/deviceenablewake/.test(inner) && n !== 'Stop') p.armed.add(n);
        }
        if (/WakeToRun=\$false/.test(inner)) p.task = false;
        if (/WakeToRun=\$true/.test(inner)) p.task = true;
      }
      return 'LO_FIX:ran';
    },
    read: () => p.store, write: l => { p.store = JSON.parse(JSON.stringify(l)); }
  });
  return p;
}
const mouse = { type: 'device', names: ['HID-compliant mouse'], label: 'HID-compliant mouse' };
const job = { type: 'task', path: '\\Vendor\\', name: 'Nightly job', label: 'Nightly job' };

test('one press stops one thing, written down first, and undo puts it back', async () => {
  for (const target of [mouse, job]) {
    const p = pc();
    const r = await p.fix.stop(target);
    assert.equal(r.success, true, r.message);
    assert.equal(p.atElevation.length, 1, 'noted before Windows was asked');
    assert.equal(p.fix.list()[0].confirmed, true);
    assert.equal(p.armed.has('Intel(R) Ethernet'), true, 'nothing else is touched');
    assert.equal(await p.fix.canWake(target), false);
    assert.equal((await p.fix.undo(p.fix.list()[0].id)).success, true);
    assert.equal(await p.fix.canWake(target), true);
    assert.deepEqual(p.fix.list(), []);
  }
});

test('a refused prompt, or a Windows that keeps the setting, is never called stopped', async () => {
  const no = pc({ allow: false });
  const r = await no.fix.stop(mouse);
  assert.deepEqual([r.success, r.code, no.store.length], [false, 'REFUSED', 0]);
  const kept = pc({ obey: false });
  assert.equal((await kept.fix.stop(job)).code, 'NOT_CHANGED');
  const blind = pc();
  blind.blind = true;
  assert.equal((await blind.fix.stop(mouse)).code, 'UNREADABLE');
  assert.equal(blind.elevated.length, 0);
});

test('a failed undo stays on the list', async () => {
  const p = pc();
  await p.fix.stop(mouse);
  p.blind = true;
  assert.equal((await p.fix.undo(p.fix.list()[0].id)).success, false);
  assert.equal(p.fix.list().length, 1);
});

test('what last night’s cause maps to', () => {
  const armed = ['HID-compliant mouse (001)', 'HID-compliant mouse (002)', 'Intel(R) Ethernet'];
  assert.deepEqual(F.targetForWake({ kind: 'device', label: 'Device -HID-compliant mouse' }, armed).names, armed.slice(0, 2));
  assert.equal(F.targetForWake({ kind: 'device', label: 'Something else' }, armed), null);
  assert.deepEqual(F.targetForWake({ kind: 'timer', owner: 'NT TASK\\Vendor\\Nightly job' }), job);
  assert.equal(F.targetForWake({ kind: 'timer', owner: 'NT TASK\\Microsoft\\Windows\\UpdateOrchestrator\\Reboot' }), null, 'Windows Update is left alone');
  assert.equal(F.targetForWake({ kind: 'timer', owner: 'NT TASK\\LightsOut_FirstLight' }, [], { ownTask: 'LightsOut_FirstLight' }), null, 'never our own alarm');
  assert.equal(F.targetForWake({ kind: 'timer', owner: '\\Device\\x\\svchost.exe' }), null);
  for (const kind of ['power-button', 'unknown']) assert.equal(F.targetForWake({ kind, label: 'x' }, armed), null);
  assert.equal(F.targetForWake(null), null);
});

test('a hostile name cannot leave its quotes', () => {
  const evil = "x'; Remove-Item C:\\ ’; calc ";
  const inner = F.innerCommand({ type: 'device', names: [evil], label: 'x' }, false);
  assert.ok(inner.includes("'x''; Remove-Item C:\\ ’’; calc '"));
  assert.equal(F.taskFromOwner('NT TASK\\a\\b"c'), null);
  assert.equal(F.validFix({ id: '1', label: 'x', type: 'device', names: ['a\nb'] }), false);
  assert.equal(F.validFix({ id: '1', label: 'x', type: 'task', path: 'no-slash', name: 'n' }), false);
  assert.match(F.elevatedCommand(inner), /-Verb RunAs/);
  assert.throws(() => F.elevatedCommand('a"b'));
});

test('stopping is Pro and refused in test copies; undo is free', () => {
  const main = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'main.js'), 'utf8');
  const stop = main.slice(main.indexOf("'wake-fix-stop'"), main.indexOf("'wake-fix-undo'"));
  const undo = main.slice(main.indexOf("'wake-fix-undo'"), main.indexOf("'wake-fix-undo'") + 500);
  assert.match(stop, /!proOn\(\)/);
  assert.match(stop, /QA_POWER_LOCK \|\| INSTALLER_QA_MODE/);
  assert.match(undo, /QA_POWER_LOCK \|\| INSTALLER_QA_MODE/);
  assert.doesNotMatch(undo, /proOn/);
});
