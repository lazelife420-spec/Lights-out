// Light rules (docs/LIGHT_CONTROL_V1.md, step 5): Schedule rules that change
// lights at a date and time, with the same repeats as timer rules.
//
// - A light rule never starts a timer and never touches PC power or Wi-Fi. It
//   lives in calendar.lightRules, never in calendar.builtin.rules (older
//   builds read every entry there as a Shutdown timer rule).
// - It runs only while "Run light rules" (calendar.runLightRules) is on, which
//   is off by default and separate from Auto-start.
// - The same 60-second check and 5-minute bound as timer rules: an occurrence
//   more than 5 minutes late (the PC slept through it) is recorded as missed
//   and changes nothing. So is one due while Lights Out was closed: the time
//   the checks reached is saved (scheduleWatermark.js), at most a day back.
// - Each occurrence is claimed in the routine ledger before a light command
//   is sent. A failed claim sends nothing; a claimed occurrence is never sent
//   twice.
// - Only "Turn on to..." (mode 'on') may switch a light on. 'adjust' changes
//   only lights that are on; 'off' switches lights off.
// - If a run is using the lights, the rule is skipped: the run owns them.
// - A QA, proof or installer-verification launch reaches only loopback lights
//   (lightControl's QA rule); any other light makes the occurrence blocked.
//
// validateRules and the helpers are pure. createRunner takes its clock,
// ledger and light control as arguments, so it is tested without a PC.

'use strict';

const routineModel = require('./routineModel');
const lightScenes = require('./lightScenes');
const sunTimes = require('./sunTimes');

// Built-in scenes a rule may use. "Off" is left out: Turn off does that.
const RULE_BUILT_IN_SCENES = Object.freeze(lightScenes.BUILT_IN_SCENES.map(scene => scene.id).filter(id => id !== 'off'));

const MAX_RULES = 32;
const MAX_LABEL_LENGTH = 40;
const MAX_LATENESS_MS = 5 * 60 * 1000;
// After a long sleep, missed occurrences are recorded for at most a day.
const MAX_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const RULE_ID_PATTERN = /^light-[a-z0-9-]{1,60}$/;
const RULE_KEYS = Object.freeze(['id', 'label', 'repeat', 'time', 'days', 'monthDays', 'months', 'date', 'enabled', 'change']);
const DAY_NAMES = Object.freeze(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
// Sunset-aware rules: the timing lives beside the rules, in
// calendar.lightRuleSun ({ [ruleId]: { event, offset } }), never inside a
// rule. A build without sunset support keeps the rule and runs it at its
// time, instead of dropping a rule with a field it does not know.
const SUN_EVENTS = Object.freeze(['sunset', 'sunrise']);
const MAX_SUN_OFFSET = 180;
// Slow fades (docs/LIGHT_CONTROL_V1.md v1.1): a brightness-and-warmth or
// Turn off rule can reach its look over minutes instead of at once. Stored
// beside the rules too, in calendar.lightRuleFade ({ [ruleId]: minutes }).
// WiZ has no transition time, so the runner steps the lights itself.
const FADE_MINUTES = Object.freeze([5, 10, 15, 20, 30, 45, 60]);
const FADE_STEP_MS = 15 * 1000;
// A light whose level moved this far from the last step was changed by hand:
// the fade leaves it alone from then on.
const FADE_HAND_TOLERANCE = 8;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const clone = value => JSON.parse(JSON.stringify(value));

function cleanLabel(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH);
}

// One stored rule -> { ok, rule } | { ok: false, error }. The rule that comes
// back holds only listed keys; routineModel checks the schedule and change.
function validateRule(input) {
  if (!isPlainObject(input)) return { ok: false, error: 'This light rule is not valid.' };
  if (Object.keys(input).some(key => !RULE_KEYS.includes(key))) return { ok: false, error: 'This light rule has a field Lights Out does not accept.' };
  if (typeof input.id !== 'string' || !RULE_ID_PATTERN.test(input.id)) return { ok: false, error: 'This light rule has no valid identity.' };
  const label = cleanLabel(input.label);
  if (!label) return { ok: false, error: 'Name the light rule.' };
  if (input.enabled !== undefined && typeof input.enabled !== 'boolean') return { ok: false, error: 'This light rule is not valid.' };
  if (typeof input.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.time)) return { ok: false, error: 'Choose a time for this light rule.' };
  const repeat = input.repeat || 'weekly';
  const rule = { id: input.id, label, repeat, time: input.time, enabled: input.enabled !== false };
  if (repeat === 'weekly') rule.days = Array.isArray(input.days) ? [...new Set(input.days)] : input.days;
  if (repeat === 'monthly') rule.monthDays = Array.isArray(input.monthDays) ? [...new Set(input.monthDays)] : input.monthDays;
  if (repeat !== 'once') rule.months = input.months === undefined ? undefined : (Array.isArray(input.months) ? [...new Set(input.months)] : input.months);
  if (repeat === 'once') rule.date = input.date;
  if (rule.months === undefined) delete rule.months;
  if (repeat === 'weekly' && !(Array.isArray(rule.days) && rule.days.length && rule.days.every(day => DAY_NAMES.includes(day)))) {
    return { ok: false, error: 'Choose the days for this light rule.' };
  }
  try {
    rule.change = clone(input.change);
    routineModel.fromWindowsLightRule(rule);
  } catch (error) {
    return { ok: false, error: `${error && error.message ? error.message : 'This light rule is not valid'}.`.replace(/\.\.$/, '.') };
  }
  if (rule.change.scene === 'off') return { ok: false, error: 'To switch lights off, choose Turn off.' };
  return { ok: true, rule };
}

// The saved list: valid rules with unique IDs, at most 32. Invalid entries
// are dropped and counted (a hand-edited file never reaches a light).
function validateRules(input) {
  const rules = [];
  let dropped = 0;
  const seen = new Set();
  for (const raw of Array.isArray(input) ? Array.from(input) : []) {
    const checked = validateRule(raw);
    if (!checked.ok || seen.has(checked.rule.id) || rules.length >= MAX_RULES) { dropped++; continue; }
    seen.add(checked.rule.id);
    rules.push(checked.rule);
  }
  return { rules, dropped };
}

// What the editor saves: every rule must be valid, or nothing is saved.
function checkRulesForSave(input) {
  if (!Array.isArray(input)) return { ok: false, error: 'The light rules are not valid. Nothing was saved.' };
  if (input.length > MAX_RULES) return { ok: false, error: `Keep at most ${MAX_RULES} light rules. Nothing was saved.` };
  const out = [];
  const seen = new Set();
  for (const raw of Array.from(input)) {
    const checked = validateRule(raw);
    if (!checked.ok) return { ok: false, error: `${checked.error} Nothing was saved.` };
    if (seen.has(checked.rule.id)) return { ok: false, error: 'Two light rules share an identity. Nothing was saved.' };
    seen.add(checked.rule.id);
    out.push(checked.rule);
  }
  return { ok: true, rules: out };
}

// { event, offset } -> the clean value, or null.
function validateSun(input) {
  if (!isPlainObject(input) || Object.keys(input).some(key => !['event', 'offset'].includes(key))) return null;
  if (!SUN_EVENTS.includes(input.event)) return null;
  const offset = input.offset === undefined ? 0 : input.offset;
  if (!Number.isInteger(offset) || Math.abs(offset) > MAX_SUN_OFFSET) return null;
  return { event: input.event, offset };
}

// The stored map, kept only for rules that exist.
function validateSunMap(input, rules) {
  const out = {};
  if (!isPlainObject(input)) return out;
  const ids = new Set((rules || []).map(rule => rule.id));
  for (const [id, value] of Object.entries(input)) {
    const sun = ids.has(id) ? validateSun(value) : null;
    if (sun) out[id] = sun;
  }
  return out;
}

// minutes -> the clean value, or null (no fade).
function validateFade(input) {
  return FADE_MINUTES.includes(input) ? input : null;
}

// Only a rule that sets a level (or switches lights off) can fade: a scene
// sets its own look at once.
const canFade = rule => Boolean(rule && rule.change && !rule.change.scene);

function validateFadeMap(input, rules) {
  const out = {};
  if (!isPlainObject(input)) return out;
  const byId = new Map((rules || []).map(rule => [rule.id, rule]));
  for (const [id, value] of Object.entries(input)) {
    const minutes = canFade(byId.get(id)) ? validateFade(value) : null;
    if (minutes) out[id] = minutes;
  }
  return out;
}

// { lat, lon, label? } -> clean, rounded to about a kilometre, or null.
function validateLocation(input) {
  if (!isPlainObject(input) || Object.keys(input).some(key => !['lat', 'lon', 'label'].includes(key))) return null;
  const lat = Number(input.lat);
  const lon = Number(input.lon);
  if (typeof input.lat !== 'number' || typeof input.lon !== 'number' || !sunTimes.validLocation({ lat, lon })) return null;
  const out = { lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 };
  const label = cleanLabel(input.label);
  if (label) out.label = label;
  return out;
}

// Splits what the editor sends (rules that may carry sun) into the rules and
// the map. -> { ok, rules, sun } | { ok: false, error }
function splitSunForSave(input) {
  if (!Array.isArray(input)) return { ok: false, error: 'The light rules are not valid. Nothing was saved.' };
  const sun = {};
  const fade = {};
  const plain = [];
  for (const raw of Array.from(input)) {
    if (isPlainObject(raw) && (Object.prototype.hasOwnProperty.call(raw, 'sun') || Object.prototype.hasOwnProperty.call(raw, 'fade'))) {
      const { sun: value, fade: minutes, ...rest } = raw;
      if (value !== null && value !== undefined) {
        const clean = validateSun(value);
        if (!clean) return { ok: false, error: 'Choose sunset or sunrise and an offset of at most 3 hours. Nothing was saved.' };
        if (typeof rest.id === 'string') sun[rest.id] = clean;
      }
      if (minutes !== null && minutes !== undefined && minutes !== 0) {
        const clean = validateFade(minutes);
        if (!clean) return { ok: false, error: 'Choose a fade of 5 to 60 minutes. Nothing was saved.' };
        if (typeof rest.id === 'string') fade[rest.id] = clean;
      }
      plain.push(rest);
    } else plain.push(raw);
  }
  const checked = checkRulesForSave(plain);
  if (!checked.ok) return checked;
  for (const id of Object.keys(fade)) {
    if (!canFade(checked.rules.find(rule => rule.id === id))) return { ok: false, error: 'A scene changes its lights at once and cannot fade. Nothing was saved.' };
  }
  return { ok: true, rules: checked.rules, sun: validateSunMap(sun, checked.rules), fade: validateFadeMap(fade, checked.rules) };
}

// ── Slow fades (pure) ───────────────────────────────────────────────────────
// The fade for one rule against the lights as listed now. Each light starts
// from its own level (a light that is off starts at 10% when the rule may
// switch it on; otherwise it is left out) and ends at the rule's level, or at
// 10% and then off for Turn off. Warmth moves too when both ends are known.
// -> { lights: [{ id, from, to, fromWhite, toWhite }], off, switchOn: [ids] }
function planFade(rule, rows, ids) {
  const c = rule.change;
  const byId = new Map((Array.isArray(rows) ? rows : []).map(row => [row.id, row]));
  const off = c.mode === 'off';
  const lights = [];
  const switchOn = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row || !row.reachable || !row.stateKnown || row.readOnly) continue;
    const level = Number.isFinite(row.level) ? Math.max(10, Math.min(100, Math.round(row.level))) : null;
    if (!row.on) {
      if (c.mode !== 'on') continue;
      switchOn.push(id);
      lights.push({ id, from: 10, to: c.level, fromWhite: Number.isInteger(c.white) ? c.white : null, toWhite: Number.isInteger(c.white) ? c.white : null });
      continue;
    }
    if (level === null) continue;
    const toWhite = off ? null : (Number.isInteger(c.white) ? c.white : null);
    const fromWhite = toWhite !== null && Number.isInteger(row.white) ? row.white : toWhite;
    lights.push({ id, from: level, to: off ? 10 : c.level, fromWhite, toWhite });
  }
  return { lights, off, switchOn };
}

// The look for one light at fraction f (0..1) of the fade.
function fadeStep(light, f) {
  const t = Math.max(0, Math.min(1, f));
  const change = { level: Math.round(light.from + (light.to - light.from) * t) };
  if (light.toWhite !== null && light.fromWhite !== null) change.white = Math.round(light.fromWhite + (light.toWhite - light.fromWhite) * t);
  return change;
}

function localDay(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

// The occurrences of the rules whose start falls in (fromMs, toMs], oldest
// first: [{ rule, plan, day, at }]. Times are local; a time a DST change
// skips moves forward, as JavaScript dates do.
//
// sunCtx { sun: { [ruleId]: { event, offset } }, location }: a rule with sun
// timing runs at that day's sunset or sunrise plus its offset. With no
// location it runs at its time. A day the sun does not set (or rise), or
// whose shifted time falls on another day, has no occurrence.
function occurrencesBetween(rules, fromMs, toMs, sunCtx = {}) {
  const out = [];
  if (!(toMs > fromMs)) return out;
  const sunMap = isPlainObject(sunCtx && sunCtx.sun) ? sunCtx.sun : {};
  const location = sunCtx && sunTimes.validLocation(sunCtx.location) ? sunCtx.location : null;
  for (const rule of rules) {
    if (rule.enabled === false) continue;
    let plan;
    try { plan = routineModel.fromWindowsLightRule(rule); } catch { continue; }
    const [h, m] = rule.time.split(':').map(Number);
    const sun = location ? validateSun(sunMap[rule.id]) : null;
    const first = new Date(fromMs); first.setHours(0, 0, 0, 0);
    // A negative offset can bring the next day's event before midnight's end;
    // start a day early so nothing is skipped.
    if (sun) first.setDate(first.getDate() - 1);
    for (let d = new Date(first); d.getTime() <= toMs; d.setDate(d.getDate() + 1)) {
      const day = localDay(d);
      if (!routineModel.matchesDate(plan.schedule, day)) continue;
      const at = sun ? sunTimes.eventMinute(day, location, sun.event, sun.offset)
        : new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0, 0);
      if (!at) continue;
      if (at.getTime() > fromMs && at.getTime() <= toMs) out.push({ rule, plan, day, at });
    }
  }
  return out.sort((a, b) => a.at - b.at || a.rule.id.localeCompare(b.rule.id));
}

// The light command for a rule, against the lights as listed now.
// -> { kind: 'scene', ref, onlyLightsAlreadyOn } | { kind: 'set', ids, change, notFound } | { kind: 'none', reason }
function planRule(rule, lights) {
  const c = rule.change;
  if (c.scene) {
    // Saved scenes can never take a built-in's ID (lightScenes.sceneIdFor).
    const kind = RULE_BUILT_IN_SCENES.includes(c.scene) ? 'builtin' : 'saved';
    return { kind: 'scene', ref: { kind, id: c.scene }, onlyLightsAlreadyOn: c.mode === 'adjust' };
  }
  const usable = (Array.isArray(lights) ? lights : []).filter(light => light && !light.readOnly);
  let ids = [];
  let notFound = 0;
  if (c.lights.scope === 'all') ids = usable.map(light => light.id);
  else if (c.lights.scope === 'room') ids = usable.filter(light => light.room === c.lights.room).map(light => light.id);
  else {
    const known = new Set(usable.map(light => light.id));
    ids = c.lights.ids.filter(id => known.has(id));
    notFound = c.lights.ids.length - ids.length;
  }
  if (!ids.length) {
    const reason = c.lights.scope === 'room' ? `no light is in ${c.lights.room} now` : 'none of its lights is set up now';
    return { kind: 'none', reason };
  }
  const change = c.mode === 'off' ? { on: false } : {
    ...(c.mode === 'on' ? { on: true } : {}),
    ...(c.level !== undefined ? { level: c.level } : {}),
    ...(c.white !== undefined ? { white: c.white } : {})
  };
  return { kind: 'set', ids, change, notFound };
}

// A light-control result -> the ledger outcome { status, reason }.
function outcomeFor(result) {
  if (!result) return { status: 'failed', reason: 'no answer from the lights' };
  if (result.code === 'QA_LAUNCH') return { status: 'blocked', reason: 'a QA launch reaches only loopback lights' };
  if (result.code === 'RUN_HOLDS_WEBHOOK' || result.code === 'RUN_HOLDS_LIGHTS') return { status: 'skipped', reason: 'a run was using the lights' };
  if (result.success || result.code === 'NOTHING_TO_CHANGE') return { status: 'done', reason: result.message || null };
  if (result.code === 'PARTIAL') return { status: 'partial', reason: result.message || null };
  if (result.code === 'SKIPPED') return { status: 'skipped', reason: result.message || null };
  return { status: 'failed', reason: result.message || result.code || 'the lights did not confirm' };
}

// The place sunset is computed for: the saved one, else a guess from the
// PC's time zone, else none (sun rules then run at their time).
function effectiveLocation(calendar, timeZone) {
  const saved = validateLocation(calendar && calendar.sunLocation);
  if (saved) return { ...saved, source: 'saved' };
  let zone = timeZone;
  if (!zone) { try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { zone = null; } }
  const guess = sunTimes.guessLocation(zone);
  return guess ? { ...guess, source: 'time-zone' } : null;
}

// The engine. deps:
//   now()                 -> ms
//   getCalendar()         -> the calendar settings section
//   ledger                -> routineLedger ({ claim, update })
//   lightControl          -> { listLights, setLights, applyScene }
//   getScenes()           -> the saved scene library
//   realLightsAllowed()   -> false in QA, proof and installer launches
//   runHoldsLights()      -> true while a run is changing the lights
//   onOutcome(entry)      -> optional, after each recorded occurrence
//   savedCheckedThrough() -> optional: ms the last run's checks reached, or null
//   saveCheckedThrough(v) -> optional: keep ms (null while light rules are off)
//   launchedAt            -> optional: ms this launch began (default: now)
//   timeZone              -> optional: IANA zone for the sunset guess (default: this PC's)
function createRunner(deps) {
  let checkedThrough = null;
  let restored = false;
  let busy = false;
  const launchedAt = Number.isFinite(deps.launchedAt) ? deps.launchedAt : deps.now();
  // A rule due before this launch (with the usual one minute of grace) was
  // missed: Lights Out was not running.
  const notRunningBefore = launchedAt - 60 * 1000;
  function save(value) {
    if (typeof deps.saveCheckedThrough !== 'function') return;
    try { deps.saveCheckedThrough(value); } catch { /* the next check saves again */ }
  }

  // Fades in progress, by rule ID: { rule, lights, off, startAt, endAt, sent: { id: level } }.
  const fades = new Map();
  let fadeBusy = false;

  async function startFade(rule, minutes, listed, plan, realLightsAllowed) {
    const fade = planFade(rule, listed.lights, plan.ids);
    if (!fade.lights.length) return { status: 'skipped', reason: rule.change.mode === 'adjust' ? 'no chosen light was on' : 'no chosen light could be read' };
    const startAt = deps.now();
    if (fade.switchOn.length) {
      const first = { on: true, level: 10 };
      if (Number.isInteger(rule.change.white)) first.white = rule.change.white;
      const result = await deps.lightControl.setLights({ ids: fade.switchOn, change: first }, { realLightsAllowed, refuseWhileRunHolds: true });
      const outcome = outcomeFor(result);
      if (outcome.status !== 'done' && outcome.status !== 'partial') return outcome;
    }
    const sent = {};
    for (const light of fade.lights) sent[light.id] = light.from;
    fades.set(rule.id, { rule, lights: fade.lights, off: fade.off, startAt, endAt: startAt + minutes * 60000, sent, realLightsAllowed });
    const n = fade.lights.length;
    return { status: 'done', reason: `fading ${n === 1 ? '1 light' : `${n} lights`} over ${minutes} min` };
  }

  // One step of every fade in progress (main calls this every 15 s). A run
  // that takes the lights ends every fade; a light changed by hand is left
  // alone; the last step sets the rule's look exactly (or switches off).
  async function tickFades() {
    if (!fades.size || fadeBusy) return { active: fades.size };
    fadeBusy = true;
    try {
      if (deps.runHoldsLights()) { fades.clear(); return { active: 0, ended: 'run' }; }
      const listed = await deps.lightControl.listLights();
      const rows = new Map((listed && listed.success && Array.isArray(listed.lights) ? listed.lights : []).map(row => [row.id, row]));
      const now = deps.now();
      for (const [id, fade] of [...fades]) {
        const f = (now - fade.startAt) / Math.max(1, fade.endAt - fade.startAt);
        const done = f >= 1;
        fade.lights = fade.lights.filter(light => {
          const row = rows.get(light.id);
          if (!row || !row.stateKnown) return true;
          if (!row.on) return false;
          return !(Number.isFinite(row.level) && Math.abs(row.level - fade.sent[light.id]) > FADE_HAND_TOLERANCE);
        });
        if (!fade.lights.length) { fades.delete(id); continue; }
        const requests = fade.lights.map(light => ({ ids: [light.id], change: done && fade.off ? { on: false } : fadeStep(light, done ? 1 : f) }));
        const result = await deps.lightControl.setLightsBatch(requests, { realLightsAllowed: fade.realLightsAllowed, refuseWhileRunHolds: true });
        if (result && (result.code === 'RUN_HOLDS_LIGHTS' || result.code === 'RUN_HOLDS_WEBHOOK' || result.code === 'QA_LAUNCH')) { fades.delete(id); continue; }
        for (const r of requests) if (r.change.level !== undefined) fade.sent[r.ids[0]] = r.change.level;
        if (done) fades.delete(id);
      }
      return { active: fades.size };
    } catch {
      return { active: fades.size, error: true };
    } finally {
      fadeBusy = false;
    }
  }

  async function runOne(occurrence) {
    const { rule } = occurrence;
    if (deps.runHoldsLights()) return { status: 'skipped', reason: 'a run was using the lights' };
    const realLightsAllowed = deps.realLightsAllowed() === true;
    if (rule.change.scene) {
      const plan = planRule(rule, []);
      return outcomeFor(await deps.lightControl.applyScene(plan.ref, deps.getScenes(),
        { realLightsAllowed, onlyLightsAlreadyOn: plan.onlyLightsAlreadyOn, refuseWhileRunHolds: true }));
    }
    const listed = await deps.lightControl.listLights();
    if (!listed || !listed.ready || !listed.success) {
      return { status: 'failed', reason: (listed && listed.message) || 'the lights could not be read' };
    }
    const plan = planRule(rule, listed.lights);
    if (plan.kind === 'none') return { status: 'skipped', reason: plan.reason };
    const minutes = validateFade((deps.getCalendar() || {}).lightRuleFade?.[rule.id]);
    if (minutes && typeof deps.lightControl.setLightsBatch === 'function') return startFade(rule, minutes, listed, plan, realLightsAllowed);
    // Checked again at the write itself: a slow read can let a run start.
    const outcome = outcomeFor(await deps.lightControl.setLights({ ids: plan.ids, change: plan.change }, { realLightsAllowed, refuseWhileRunHolds: true }));
    if (plan.notFound && outcome.status !== 'blocked') {
      const note = plan.notFound === 1 ? '1 chosen light is not set up now' : `${plan.notFound} chosen lights are not set up now`;
      return { ...outcome, reason: [outcome.reason, note].filter(Boolean).join(' · ') };
    }
    return outcome;
  }

  function record(claimed, outcome) {
    const entry = deps.ledger.update(claimed.occurrenceKey, {
      status: outcome.status, reason: outcome.reason || null, finishedAt: new Date(deps.now()).toISOString(),
      actions: claimed.actions.map(action => ({ ...action, status: outcome.status }))
    });
    if (typeof deps.onOutcome === 'function') deps.onOutcome(entry);
  }

  async function check() {
    const now = deps.now();
    const calendar = deps.getCalendar() || {};
    if (calendar.runLightRules !== true) {
      // While light rules are off, nothing is due and nothing is missed.
      checkedThrough = now;
      restored = true;
      save(null);
      return { ran: 0, missed: 0 };
    }
    if (busy) return { ran: 0, missed: 0, busy: true };
    busy = true;
    let ran = 0;
    let missed = 0;
    try {
      // The first check of a launch starts where the last run's checks
      // reached (saved while light rules were on), so a rule due while
      // Lights Out was closed is recorded as missed. With nothing saved, a
      // fresh launch looks back one minute, like the timer check.
      if (!restored) {
        restored = true;
        let saved = null;
        try { saved = typeof deps.savedCheckedThrough === 'function' ? deps.savedCheckedThrough() : null; } catch { saved = null; }
        if (checkedThrough === null && Number.isFinite(saved) && saved < now) checkedThrough = saved;
      }
      const from = Math.max(now - MAX_LOOKBACK_MS, checkedThrough ?? now - 60 * 1000);
      const { rules } = validateRules(calendar.lightRules);
      // Sunset timing is a Pro feature (proAccess.js). Without Pro a rule
      // keeps its saved sunset timing and runs at its clock time, as in a
      // build without sunset support; nothing is deleted.
      const sunOn = typeof deps.sunAllowed !== 'function' || deps.sunAllowed() === true;
      const sunCtx = { sun: sunOn ? validateSunMap(calendar.lightRuleSun, rules) : {}, location: effectiveLocation(calendar, deps.timeZone) };
      for (const occurrence of occurrencesBetween(rules, from, now, sunCtx)) {
        // The window moves past an occurrence only once it is claimed and
        // recorded. Claim first: a failed ledger write throws, nothing is
        // sent, and the next check starts again at this occurrence (one that
        // was already claimed is not claimed again, so nothing is sent twice).
        checkedThrough = occurrence.at.getTime() - 1;
        const claimed = deps.ledger.claim(occurrence.plan, occurrence.day, occurrence.at.toISOString());
        if (!claimed) continue;
        const beforeLaunch = occurrence.at.getTime() < notRunningBefore;
        if (beforeLaunch || deps.now() - occurrence.at.getTime() > MAX_LATENESS_MS) {
          record(claimed, { status: 'missed', reason: beforeLaunch ? 'Lights Out was not running at that time'
            : 'the PC was asleep or Lights Out was busy at that time' });
          missed++;
          continue;
        }
        let outcome;
        try { outcome = await runOne(occurrence); } catch (error) {
          outcome = { status: 'failed', reason: (error && error.message) || 'the light command failed' };
        }
        record(claimed, outcome);
        ran++;
      }
      checkedThrough = now;
    } finally {
      busy = false;
      save(checkedThrough);
    }
    return { ran, missed };
  }

  return { check, tickFades, activeFades: () => fades.size, _state: () => ({ checkedThrough, busy }) };
}

// A new rule's ID: light- plus a random suffix, unique in the list.
function newRuleId(rules, random = Math.random) {
  const taken = new Set((rules || []).map(rule => rule.id));
  for (let n = 0; n < 64; n++) {
    const id = `light-${Math.floor(random() * 0x7fffffff).toString(36)}`;
    if (RULE_ID_PATTERN.test(id) && !taken.has(id)) return id;
  }
  return `light-${Date.now().toString(36)}`;
}

module.exports = {
  MAX_RULES,
  MAX_LABEL_LENGTH,
  MAX_LATENESS_MS,
  RULE_ID_PATTERN,
  RULE_BUILT_IN_SCENES,
  SUN_EVENTS,
  MAX_SUN_OFFSET,
  FADE_MINUTES,
  FADE_STEP_MS,
  validateFade,
  validateFadeMap,
  planFade,
  fadeStep,
  validateRule,
  validateSun,
  validateSunMap,
  validateLocation,
  splitSunForSave,
  effectiveLocation,
  validateRules,
  checkRulesForSave,
  occurrencesBetween,
  planRule,
  outcomeFor,
  createRunner,
  newRuleId,
  cleanLabel
};
