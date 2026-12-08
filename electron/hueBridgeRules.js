// Hue Bridge rules: copy light rules onto the Philips Hue Bridge as bridge
// schedules, so lights change at their time even when this PC is off, asleep
// or Lights Out is closed. The PC keeps running its own copy too (when Run
// light rules is on); the same change twice is harmless.
//
// - Bridge schedules are the Hue local API v1 /schedules resource: a name (32
//   chars), a description (64), a command { address, method, body } the
//   bridge itself sends to its own API, and a localtime. Recurring:
//   'W<mask>/T<hh>:<mm>:<ss>' (mask bits Mon=64 ... Sun=1). One time:
//   '<yyyy>-<mm>-<dd>T<hh>:<mm>:<ss>'. The bridge runs them in ITS OWN time
//   zone, so the sync reads it and warns when it is not this PC's.
// - Which rules can go: weekly and one-time rules, every month, at a set time
//   (not sunset: that timing stays on this PC), for all lights or a Hue room,
//   switching off, or setting a level and warmth / a built-in look. Monthly
//   rules, chosen single lights and saved scenes stay on this PC, and each one
//   says why.
// - Lights Out owns only the schedules whose description starts with
//   'Lights Out rule ' plus a short fingerprint of the rule ID. Schedules the
//   owner made in the Hue app are never read for change, edited or removed.
// - A sync creates, updates and removes only its own schedules, then reads
//   the bridge back: a rule counts as on the bridge only if the bridge shows
//   it exactly as sent.
//
// Pure planning (planSchedules, diff) plus sync/removeAll, which take a
// `call(method, path, body)` that talks to the configured bridge
// (smartLights.hueBridgeCall). Tests use a fake bridge.

'use strict';

const crypto = require('crypto');

const MARKER_PREFIX = 'Lights Out rule ';
const NAME_MAX = 32;
const DAY_BITS = Object.freeze({ mon: 64, tue: 32, wed: 16, thu: 8, fri: 4, sat: 2, sun: 1 });
// Built-in looks a bridge schedule can carry (lightScenes.BUILT_IN_SCENES):
// level %, white K, and whether it switches lights on.
const BUILT_IN_LOOKS = Object.freeze({
  night: { level: 19, white: 2200 },
  dim: { level: 38, white: 2439 },
  bright: { level: 100, white: 4000, on: true }
});

function markerFor(ruleId) {
  return MARKER_PREFIX + crypto.createHash('sha256').update(String(ruleId)).digest('hex').slice(0, 16);
}

function isOurs(schedule) {
  return Boolean(schedule && typeof schedule.description === 'string' && schedule.description.startsWith(MARKER_PREFIX));
}

const pad = n => String(n).padStart(2, '0');

function bri(level) {
  return Math.max(1, Math.min(254, Math.round((level * 254) / 100)));
}

function mired(kelvin) {
  return Math.max(153, Math.min(500, Math.round(1000000 / kelvin)));
}

// The body a Hue group action gets for one rule change, or { skip: reason }.
function bodyFor(change) {
  if (!change || typeof change !== 'object') return { skip: 'it has no light change' };
  if (change.mode === 'off') return { body: { on: false } };
  let look = null;
  if (typeof change.scene === 'string') {
    look = BUILT_IN_LOOKS[change.scene];
    if (!look) return { skip: 'it uses a saved scene, which only this PC knows' };
  } else {
    if (!Number.isInteger(change.level)) return { skip: 'it has no level' };
    look = { level: change.level, white: Number.isInteger(change.white) ? change.white : null };
  }
  const body = {};
  // 'on' may switch lights on; 'adjust' changes only lights that are on: a
  // group action without "on" leaves lights that are off alone.
  if (change.mode === 'on' || look.on) body.on = true;
  body.bri = bri(look.level);
  if (look.white) body.ct = mired(look.white);
  return { body };
}

// Which Hue group a rule's change targets, or { skip }. groups: [{ id, name }].
function groupFor(change, groups) {
  if (typeof change.scene === 'string') return { id: '0' };
  const lights = change.lights;
  if (!lights || lights.scope === 'all') return { id: '0' };
  if (lights.scope === 'room') {
    const wanted = String(lights.room || '').trim().toLowerCase();
    const group = (groups || []).find(g => String(g.name || '').trim().toLowerCase() === wanted);
    return group ? { id: String(group.id) } : { skip: `the Hue Bridge has no room called ${lights.room}` };
  }
  return { skip: 'it picks single lights; use all lights or a Hue room to run it on the bridge' };
}

const ALL_MONTHS = '1,2,3,4,5,6,7,8,9,10,11,12';

// Light rules -> what goes on the bridge. ctx: { username, groups, sun, now }.
// -> { schedules: [{ ruleId, marker, schedule }], skipped: [{ ruleId, label, reason }] }
function planSchedules(rules, ctx) {
  const schedules = [];
  const skipped = [];
  const now = ctx.now instanceof Date ? ctx.now : new Date();
  for (const rule of rules || []) {
    if (!rule || rule.enabled === false) continue;
    const skip = reason => skipped.push({ ruleId: rule.id, label: rule.label, reason });
    if (ctx.sun && ctx.sun[rule.id]) { skip(`its ${ctx.sun[rule.id].event} timing is worked out on this PC`); continue; }
    if (rule.repeat === 'monthly') { skip('the Hue Bridge cannot repeat on days of the month'); continue; }
    if (rule.repeat !== 'once' && Array.isArray(rule.months) && [...rule.months].sort((a, b) => a - b).join(',') !== ALL_MONTHS) {
      skip('the Hue Bridge cannot skip months'); continue;
    }
    const target = groupFor(rule.change || {}, ctx.groups);
    if (target.skip) { skip(target.skip); continue; }
    const look = bodyFor(rule.change);
    if (look.skip) { skip(look.skip); continue; }
    let localtime;
    let autodelete = false;
    if (rule.repeat === 'once') {
      const at = new Date(`${rule.date}T${rule.time}:00`);
      if (!(at > now)) { skip('its time has passed'); continue; }
      localtime = `${rule.date}T${rule.time}:00`;
      autodelete = true;
    } else {
      const mask = (rule.days || []).reduce((sum, day) => sum | (DAY_BITS[day] || 0), 0);
      if (!mask) { skip('it has no days'); continue; }
      localtime = `W${pad(mask).padStart(3, '0')}/T${rule.time}:00`;
    }
    const marker = markerFor(rule.id);
    schedules.push({
      ruleId: rule.id,
      marker,
      schedule: {
        name: `LO ${String(rule.label || 'Light rule')}`.slice(0, NAME_MAX),
        description: marker,
        command: { address: `/api/${ctx.username}/groups/${target.id}/action`, method: 'PUT', body: look.body },
        localtime,
        status: 'enabled',
        autodelete
      }
    });
  }
  return { schedules, skipped };
}

function sameSchedule(have, want) {
  if (!have || !want) return false;
  const cmd = have.command || {};
  return have.name === want.name
    && have.localtime === want.localtime
    && (have.status || 'enabled') === want.status
    && String(cmd.address || '') === want.command.address
    && String(cmd.method || '').toUpperCase() === want.command.method
    && JSON.stringify(sortKeys(cmd.body || {})) === JSON.stringify(sortKeys(want.command.body));
}

function sortKeys(obj) {
  return Object.fromEntries(Object.keys(obj).sort().map(key => [key, obj[key]]));
}

// existing: the bridge's /schedules map { id: schedule }.
// -> { create: [planned], update: [{ id, planned }], remove: [id], keep: [{ id, planned }] }
function diff(existing, planned) {
  const ours = Object.entries(existing || {}).filter(([, schedule]) => isOurs(schedule));
  const byMarker = new Map();
  for (const [id, schedule] of ours) {
    if (byMarker.has(schedule.description)) continue;
    byMarker.set(schedule.description, { id, schedule });
  }
  const create = [];
  const update = [];
  const keep = [];
  const used = new Set();
  for (const item of planned) {
    const found = byMarker.get(item.marker);
    if (!found) { create.push(item); continue; }
    used.add(found.id);
    if (sameSchedule(found.schedule, item.schedule)) keep.push({ id: found.id, planned: item });
    else update.push({ id: found.id, planned: item });
  }
  const remove = ours.map(([id]) => id).filter(id => !used.has(id));
  return { create, update, remove, keep };
}

function bridgeErrors(data) {
  return Array.isArray(data) ? data.filter(entry => entry && entry.error).map(entry => entry.error) : [];
}

async function readSchedules(call) {
  const r = await call('GET', '/schedules');
  if (!r.ok || !r.data || typeof r.data !== 'object' || Array.isArray(r.data)) {
    const errors = bridgeErrors(r.data);
    throw Object.assign(new Error(errors[0]?.description || 'The Hue Bridge did not list its schedules'), { code: errors.some(e => Number(e.type) === 1) ? 'UNAUTHORIZED' : 'BRIDGE_ERROR' });
  }
  return r.data;
}

// Make the bridge hold exactly the plannable rules. deps:
//   call(method, path, body) -> { ok, status, data }   (the configured bridge)
//   username                                          (for command addresses)
//   pcTimeZone                                        (IANA, this PC's)
//   now                                               (Date)
// -> { success, onBridge: n, created, updated, removed, skipped, confirmed,
//      timeZoneWarning, code?, message? }
async function sync(rules, sunMap, deps) {
  const out = { success: false, onBridge: 0, created: 0, updated: 0, removed: 0, skipped: [], confirmed: false, timeZoneWarning: null };
  try {
    const config = await deps.call('GET', '/config');
    const bridgeZone = config && config.ok && config.data && typeof config.data.timezone === 'string' ? config.data.timezone : null;
    if (!bridgeZone || bridgeZone === 'none') out.timeZoneWarning = 'The Hue Bridge has no time zone set, so it cannot run schedules on time. Set it in the Hue app (Settings › Hue Bridges › Time zone).';
    else if (deps.pcTimeZone && bridgeZone !== deps.pcTimeZone) out.timeZoneWarning = `The Hue Bridge runs schedules in ${bridgeZone}, but this PC is in ${deps.pcTimeZone}. Set the bridge's time zone in the Hue app.`;
    const groupsReply = await deps.call('GET', '/groups');
    const groups = groupsReply && groupsReply.ok && groupsReply.data && typeof groupsReply.data === 'object' && !Array.isArray(groupsReply.data)
      ? Object.entries(groupsReply.data).map(([id, group]) => ({ id, name: group && group.name })) : [];
    const plan = planSchedules(rules, { username: deps.username, groups, sun: sunMap, now: deps.now });
    out.skipped = plan.skipped;
    const existing = await readSchedules(deps.call);
    const changes = diff(existing, plan.schedules);
    for (const id of changes.remove) {
      const r = await deps.call('DELETE', `/schedules/${encodeURIComponent(id)}`);
      if (r.ok && !bridgeErrors(r.data).length) out.removed++;
    }
    for (const { id, planned } of changes.update) {
      const { name, description, command, localtime, status, autodelete } = planned.schedule;
      const r = await deps.call('PUT', `/schedules/${encodeURIComponent(id)}`, { name, description, command, localtime, status, autodelete });
      if (r.ok && !bridgeErrors(r.data).length) out.updated++;
    }
    for (const planned of changes.create) {
      const r = await deps.call('POST', '/schedules', planned.schedule);
      if (r.ok && !bridgeErrors(r.data).length) out.created++;
    }
    // Read back: on the bridge means the bridge shows it exactly as sent.
    const after = await readSchedules(deps.call);
    const check = diff(after, plan.schedules);
    out.onBridge = check.keep.length;
    const leftovers = check.remove.length;
    out.confirmed = check.create.length === 0 && check.update.length === 0 && leftovers === 0;
    out.success = out.confirmed;
    if (!out.confirmed) {
      out.code = 'NOT_CONFIRMED';
      out.message = `The Hue Bridge shows ${check.keep.length} of ${plan.schedules.length} light rules as sent${leftovers ? ` and still holds ${leftovers} old Lights Out schedule${leftovers === 1 ? '' : 's'}` : ''}. Try again; the bridge holds at most 100 schedules.`;
    }
  } catch (error) {
    out.code = error && error.code ? error.code : 'BRIDGE_ERROR';
    out.message = error && error.code === 'UNAUTHORIZED'
      ? 'The Hue Bridge no longer accepts the key Lights Out registered. Register the bridge again in Settings › Smart lights.'
      : 'Lights Out could not reach the Hue Bridge. Nothing on the bridge was changed after the error.';
  }
  return out;
}

// Take every Lights Out schedule off the bridge (the owner's own stay).
async function removeAll(deps) {
  try {
    const existing = await readSchedules(deps.call);
    const ids = Object.entries(existing).filter(([, schedule]) => isOurs(schedule)).map(([id]) => id);
    for (const id of ids) await deps.call('DELETE', `/schedules/${encodeURIComponent(id)}`);
    const after = await readSchedules(deps.call);
    const left = Object.values(after).filter(isOurs).length;
    return left === 0
      ? { success: true, removed: ids.length }
      : { success: false, code: 'NOT_CONFIRMED', removed: ids.length - left, message: `The Hue Bridge still holds ${left} Lights Out schedule${left === 1 ? '' : 's'}. Try again.` };
  } catch (error) {
    return { success: false, code: error && error.code ? error.code : 'BRIDGE_ERROR', message: 'Lights Out could not reach the Hue Bridge to remove its schedules.' };
  }
}

module.exports = {
  MARKER_PREFIX,
  markerFor,
  isOurs,
  bodyFor,
  groupFor,
  planSchedules,
  diff,
  sync,
  removeAll
};
