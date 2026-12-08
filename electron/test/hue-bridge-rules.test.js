'use strict';

// Hue Bridge rules against a fake bridge that behaves like the Hue local API
// v1 /schedules resource. Never a real bridge.

const assert = require('node:assert/strict');
const test = require('node:test');

const H = require('../hueBridgeRules');
const { describeHueBridgeStatus } = require('../renderer-light-rules.js');

function fakeBridge({ timezone = 'Europe/London', groups = { 1: { name: 'Kids room' } }, schedules = {}, dropPosts = false } = {}) {
  const state = { schedules: JSON.parse(JSON.stringify(schedules)), next: 100, calls: [] };
  const call = async (method, path, body) => {
    state.calls.push(`${method} ${path}`);
    if (method === 'GET' && path === '/config') return { ok: true, status: 200, data: { timezone } };
    if (method === 'GET' && path === '/groups') return { ok: true, status: 200, data: groups };
    if (method === 'GET' && path === '/schedules') return { ok: true, status: 200, data: JSON.parse(JSON.stringify(state.schedules)) };
    if (method === 'POST' && path === '/schedules') {
      if (dropPosts) return { ok: true, status: 200, data: [{ success: { id: 'x' } }] };
      const id = String(state.next++);
      state.schedules[id] = JSON.parse(JSON.stringify(body));
      return { ok: true, status: 200, data: [{ success: { id } }] };
    }
    const m = /^\/schedules\/(\w+)$/.exec(path);
    if (m && method === 'PUT') { state.schedules[m[1]] = { ...state.schedules[m[1]], ...JSON.parse(JSON.stringify(body)) }; return { ok: true, status: 200, data: [{ success: {} }] }; }
    if (m && method === 'DELETE') { delete state.schedules[m[1]]; return { ok: true, status: 200, data: [{ success: `/schedules/${m[1]} deleted` }] }; }
    return { ok: false, status: 404, data: [{ error: { type: 3, description: 'not found' } }] };
  };
  return { state, call };
}

const weekdaysOff = { id: 'light-a', label: 'Lights out', repeat: 'weekly', time: '22:30', days: ['mon', 'tue', 'wed', 'thu', 'fri'], enabled: true, change: { mode: 'off', lights: { scope: 'all' } } };
const roomDim = { id: 'light-b', label: 'Kids dim', repeat: 'weekly', time: '20:00', days: ['sun', 'sat'], enabled: true, change: { mode: 'adjust', level: 30, white: 2700, lights: { scope: 'room', room: 'Kids room' } } };
const deps = bridge => ({ call: bridge.call, username: 'synthetic-key', pcTimeZone: 'Europe/London', now: new Date(2026, 11, 8, 12, 0) });

test('plans weekly rules as bridge schedules the bridge runs itself', () => {
  const plan = H.planSchedules([weekdaysOff, roomDim], { username: 'k', groups: [{ id: '1', name: 'Kids room' }], now: new Date() });
  assert.equal(plan.skipped.length, 0);
  const [off, dim] = plan.schedules.map(item => item.schedule);
  assert.equal(off.localtime, 'W124/T22:30:00', 'Mon-Fri = 64+32+16+8+4');
  assert.deepEqual(off.command, { address: '/api/k/groups/0/action', method: 'PUT', body: { on: false } });
  assert.equal(dim.localtime, 'W003/T20:00:00', 'Sat+Sun = 2+1');
  assert.deepEqual(dim.command.body, { bri: 76, ct: 370 }, 'adjust never switches a light on');
  assert.equal(dim.command.address, '/api/k/groups/1/action');
  assert.ok(off.description.startsWith(H.MARKER_PREFIX) && off.description.length <= 64);
  assert.ok(off.name.length <= 32);
});

test('rules the bridge cannot run stay on this PC and say why', () => {
  const rules = [
    { ...weekdaysOff, id: 'light-sun' },
    { ...weekdaysOff, id: 'light-month', repeat: 'monthly', monthDays: [1], days: undefined },
    { ...weekdaysOff, id: 'light-pick', change: { mode: 'on', level: 50, white: 3000, lights: { scope: 'lights', ids: ['3'] } } },
    { ...weekdaysOff, id: 'light-scene', change: { mode: 'on', scene: 'my-reading' } },
    { ...weekdaysOff, id: 'light-room', change: { mode: 'off', lights: { scope: 'room', room: 'Attic' } } },
    { ...weekdaysOff, id: 'light-summer', months: [6, 7, 8] },
    { ...weekdaysOff, id: 'light-past', repeat: 'once', date: '2020-01-01', days: undefined },
    { ...weekdaysOff, id: 'light-disabled', enabled: false }
  ];
  const plan = H.planSchedules(rules, { username: 'k', groups: [], sun: { 'light-sun': { event: 'sunset', offset: 0 } }, now: new Date(2026, 0, 1) });
  assert.equal(plan.schedules.length, 0);
  const reasons = Object.fromEntries(plan.skipped.map(item => [item.ruleId, item.reason]));
  assert.match(reasons['light-sun'], /sunset/);
  assert.match(reasons['light-month'], /days of the month/);
  assert.match(reasons['light-pick'], /single lights/);
  assert.match(reasons['light-scene'], /saved scene/);
  assert.match(reasons['light-room'], /Attic/);
  assert.match(reasons['light-summer'], /months/);
  assert.match(reasons['light-past'], /passed/);
  assert.equal(reasons['light-disabled'], undefined, 'a rule that is off is simply not on the bridge');
});

test('sync creates, confirms, updates and removes only its own schedules', async () => {
  const owners = { 7: { name: 'Wake up', description: 'my own routine', command: { address: '/api/x/groups/0/action', method: 'PUT', body: { on: true } }, localtime: 'W124/T07:00:00', status: 'enabled' } };
  const bridge = fakeBridge({ schedules: owners });
  let result = await H.sync([weekdaysOff, roomDim], {}, deps(bridge));
  assert.equal(result.success, true);
  assert.equal(result.confirmed, true);
  assert.equal(result.created, 2);
  assert.equal(result.onBridge, 2);
  assert.equal(result.timeZoneWarning, null);

  // Same rules again: nothing to send.
  const before = bridge.state.calls.length;
  result = await H.sync([weekdaysOff, roomDim], {}, deps(bridge));
  assert.equal(result.created + result.updated + result.removed, 0);
  assert.ok(!bridge.state.calls.slice(before).some(c => /^(POST|PUT|DELETE)/.test(c)));

  // Change one, drop the other.
  result = await H.sync([{ ...weekdaysOff, time: '23:00' }], {}, deps(bridge));
  assert.equal(result.updated, 1);
  assert.equal(result.removed, 1);
  assert.equal(result.onBridge, 1);
  assert.deepEqual(bridge.state.schedules['7'], owners['7'], 'the owner\'s own schedule is untouched');

  const off = await H.removeAll(deps(bridge));
  assert.equal(off.success, true);
  assert.deepEqual(Object.keys(bridge.state.schedules), ['7']);
});

test('a bridge that drops a schedule is never reported as holding it', async () => {
  const bridge = fakeBridge({ dropPosts: true });
  const result = await H.sync([weekdaysOff], {}, deps(bridge));
  assert.equal(result.success, false);
  assert.equal(result.code, 'NOT_CONFIRMED');
  assert.equal(result.onBridge, 0);
});

test('warns when the bridge runs schedules in another time zone', async () => {
  const bridge = fakeBridge({ timezone: 'America/New_York' });
  const result = await H.sync([weekdaysOff], {}, deps(bridge));
  assert.match(result.timeZoneWarning, /America\/New_York/);
  const none = await H.sync([weekdaysOff], {}, deps(fakeBridge({ timezone: 'none' })));
  assert.match(none.timeZoneWarning, /no time zone/);
});

test('an unreachable or unauthorised bridge is an honest failure', async () => {
  const down = await H.sync([weekdaysOff], {}, { ...deps(fakeBridge()), call: async () => { throw Object.assign(new Error('x'), { code: 'TIMEOUT' }); } });
  assert.equal(down.success, false);
  assert.match(down.message, /could not reach/);
  const revoked = await H.sync([weekdaysOff], {}, { ...deps(fakeBridge()), call: async (method, path) => (path === '/schedules' ? { ok: true, status: 200, data: [{ error: { type: 1, description: 'unauthorized user' } }] } : { ok: true, status: 200, data: {} }) });
  assert.equal(revoked.code, 'UNAUTHORIZED');
  assert.match(revoked.message, /Register the bridge again/);
});

test('status line says what the bridge confirmed', () => {
  assert.equal(describeHueBridgeStatus(null, false, true, true), '');
  assert.match(describeHueBridgeStatus(null, false, false, true), /Set up a Hue Bridge/);
  assert.match(describeHueBridgeStatus(null, true, true, false), /Run light rules is off/);
  assert.match(describeHueBridgeStatus({ success: true, onBridge: 1, skipped: [] }, true, true, true), /1 light rule on the Hue Bridge, confirmed/);
  assert.match(describeHueBridgeStatus({ success: false, message: 'The Hue Bridge shows 0 of 1' }, true, true, true), /0 of 1/);
});
