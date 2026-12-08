/* global api, loGlyph, CalendarRecurrence, renderRoutineOutcomes, schClockFromHHMM, schDayLabel */
// Light rules on the Schedule page (docs/LIGHT_CONTROL_V1.md, step 5): rules
// that change lights at a date and time.
//
// - A light rule never starts a timer and never touches power or Wi-Fi. Main
//   checks every rule again before it saves (lightRules.js); nothing here is
//   trusted for safety.
// - "Run light rules" is off by default and separate from Auto-start. While it
//   is off, rules are listed but never change a light.
// - Opening the editor reads the lights (for rooms and names) and the saved
//   scenes. Reading never changes a light. The list itself reads settings only.
// - Names, rooms and scene names come from the user's setup: they are written
//   with textContent only. The only markup is the fixed LO_GLYPHS set.

// ── Model (pure; unit-tested in test/light-rules-ui.test.js) ───────────────
const LightRulesModel = (() => {
  'use strict';

  const DAYS = Object.freeze(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
  const DAY_SHORT = Object.freeze({ sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat' });
  const MONTH_SHORT = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  const ALL_MONTHS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const LEVEL_RANGE = Object.freeze([10, 100]);
  const WHITE_RANGE = Object.freeze([2200, 6500]);
  const WARMTH_PRESETS = Object.freeze([
    [2200, 'Candle'], [2700, 'Warm white'], [3000, 'Soft white'], [4000, 'Neutral'], [5000, 'Cool white'], [6500, 'Daylight']
  ].map(([white, name]) => Object.freeze({ white, name })));
  const MAX_LABEL = 40;
  const MAX_ROOM = 64;
  const RULE_ID = /^light-[a-z0-9-]{1,60}$/;
  const SCENE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
  const LIGHT_ID = /^[A-Za-z0-9._-]{1,64}$/;
  const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  // Sunset-aware rules (lightRules.js validateSun): sunset or sunrise, up to
  // 3 hours before or after.
  const SUN_EVENTS = Object.freeze(['sunset', 'sunrise']);
  const SUN_OFFSETS = Object.freeze([-120, -90, -60, -45, -30, -15, 0, 15, 30, 45, 60, 90, 120]);
  const MAX_SUN_OFFSET = 180;
  // Slow fades (lightRules.js validateFade): minutes, 0 = at once.
  const FADE_MINUTES = Object.freeze([5, 10, 15, 20, 30, 45, 60]);

  const isInt = value => Number.isInteger(value);
  const clampTo = (value, [min, max]) => Math.max(min, Math.min(max, Math.round(Number(value))));
  const plainText = (value, max) => typeof value === 'string'
    ? value.replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
  const cleanLabel = value => plainText(value, MAX_LABEL);

  function dateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
    const [y, m, d] = value.split('-').map(Number);
    return y >= 2000 && y <= 2199 && dateKey(new Date(y, m - 1, d)) === value;
  }

  // A new rule's identity: light- plus a random suffix, unique in the list.
  function newRuleId(rules, random = Math.random) {
    const taken = new Set((rules || []).map(rule => rule && rule.id));
    for (let n = 0; n < 64; n++) {
      const id = `light-${Math.floor(random() * 0x7fffffff).toString(36)}`;
      if (RULE_ID.test(id) && !taken.has(id)) return id;
    }
    return `light-${Date.now().toString(36)}`;
  }

  // The editor's fields for a new rule.
  function blankForm(today) {
    return {
      label: '', repeat: 'weekly', time: '07:00', date: today || '',
      days: DAYS.slice(), monthDays: [1], months: ALL_MONTHS.slice(),
      mode: 'on', look: 'level', level: 60, white: 3000, scene: '',
      scope: 'all', room: '', ids: [], timing: 'time', offset: 0, fade: 0
    };
  }

  // A stored rule -> the editor's fields.
  function formFromRule(rule, today) {
    const form = blankForm(today);
    if (!rule) return form;
    const c = rule.change || {};
    form.label = rule.label || '';
    form.repeat = ['weekly', 'monthly', 'once'].includes(rule.repeat) ? rule.repeat : 'weekly';
    form.time = TIME.test(rule.time || '') ? rule.time : form.time;
    if (rule.date) form.date = rule.date;
    if (rule.sun && SUN_EVENTS.includes(rule.sun.event)) {
      form.timing = rule.sun.event;
      form.offset = isInt(rule.sun.offset) ? rule.sun.offset : 0;
    }
    if (FADE_MINUTES.includes(rule.fade)) form.fade = rule.fade;
    if (Array.isArray(rule.days)) form.days = DAYS.filter(day => rule.days.includes(day));
    if (Array.isArray(rule.monthDays)) form.monthDays = rule.monthDays.slice();
    if (Array.isArray(rule.months)) form.months = ALL_MONTHS.filter(month => rule.months.includes(month));
    form.mode = ['on', 'adjust', 'off'].includes(c.mode) ? c.mode : 'on';
    form.look = c.scene ? 'scene' : 'level';
    if (isInt(c.level)) form.level = c.level;
    // A saved level-and-warmth rule without a warmth keeps each light's own.
    if (c.mode && c.mode !== 'off' && !c.scene) form.white = isInt(c.white) ? c.white : null;
    if (c.scene) form.scene = c.scene;
    const lights = c.lights || { scope: 'all' };
    form.scope = ['all', 'room', 'lights'].includes(lights.scope) ? lights.scope : 'all';
    if (lights.scope === 'room') form.room = lights.room || '';
    if (lights.scope === 'lights' && Array.isArray(lights.ids)) form.ids = lights.ids.slice();
    return form;
  }

  const fail = (error, field) => ({ ok: false, error, field });

  // The editor's fields -> { ok, rule } | { ok: false, error, field }. The
  // rule is the shape main accepts (lightRules.validateRule).
  function ruleFromForm(form, { id, enabled = true, today } = {}) {
    if (!RULE_ID.test(id || '')) return fail('This light rule has no valid identity.', 'name');
    const label = cleanLabel(form.label);
    if (!label) return fail('Name the light rule.', 'name');
    if (!TIME.test(form.time || '')) return fail('Choose a time.', 'time');
    const repeat = ['weekly', 'monthly', 'once'].includes(form.repeat) ? form.repeat : 'weekly';
    const rule = { id, label, repeat, time: form.time, enabled: enabled !== false };
    if (SUN_EVENTS.includes(form.timing)) {
      const offset = Math.round(Number(form.offset) || 0);
      if (Math.abs(offset) > MAX_SUN_OFFSET) return fail('Keep the offset within 3 hours of the sun.', 'offset');
      rule.sun = { event: form.timing, offset };
    }
    if (repeat === 'weekly') {
      const days = DAYS.filter(day => (form.days || []).includes(day));
      if (!days.length) return fail('Choose at least one day.', 'days');
      rule.days = days;
    }
    if (repeat === 'monthly') {
      const monthDays = [...new Set((form.monthDays || []).filter(day => isInt(day) && ((day >= 1 && day <= 31) || day === -1)))]
        .sort((a, b) => (a === -1 ? 99 : a) - (b === -1 ? 99 : b));
      if (!monthDays.length) return fail('Choose at least one day of the month.', 'monthdays');
      rule.monthDays = monthDays;
    }
    if (repeat !== 'once') {
      const months = ALL_MONTHS.filter(month => (form.months || []).includes(month));
      if (!months.length) return fail('Choose at least one month.', 'months');
      rule.months = months;
    }
    if (repeat === 'once') {
      if (!validDate(form.date)) return fail('Choose a date.', 'date');
      if (today && form.date < today) return fail('Choose today or a later date.', 'date');
      rule.date = form.date;
    }
    const mode = form.mode;
    if (!['on', 'adjust', 'off'].includes(mode)) return fail('Choose what happens to the lights.', 'mode');
    let lights = null;
    if (mode === 'off' || form.look !== 'scene') {
      if (form.scope === 'room') {
        const room = plainText(form.room, MAX_ROOM);
        if (!room) return fail('Choose a room.', 'room');
        lights = { scope: 'room', room };
      } else if (form.scope === 'lights') {
        const ids = [...new Set((form.ids || []).filter(lightId => typeof lightId === 'string' && LIGHT_ID.test(lightId)))].slice(0, 64);
        if (!ids.length) return fail('Choose at least one light.', 'lights');
        lights = { scope: 'lights', ids };
      } else {
        lights = { scope: 'all' };
      }
    }
    if (mode === 'off') rule.change = { mode, lights };
    else if (form.look === 'scene') {
      if (!SCENE_ID.test(form.scene || '')) return fail('Choose a scene.', 'scene');
      rule.change = { mode, scene: form.scene };
    } else {
      if (!Number.isFinite(Number(form.level))) return fail('Choose a brightness.', 'level');
      rule.change = { mode, level: clampTo(form.level, LEVEL_RANGE) };
      if (form.white !== null && form.white !== undefined && form.white !== '') rule.change.white = clampTo(form.white, WHITE_RANGE);
      rule.change.lights = lights;
    }
    const fade = Math.round(Number(form.fade) || 0);
    if (fade && !rule.change.scene) {
      if (!FADE_MINUTES.includes(fade)) return fail('Choose a fade of 5 to 60 minutes.', 'fade');
      rule.fade = fade;
    }
    return { ok: true, rule };
  }

  // "Sunset", "30 min before sunset", "1 h 30 min after sunrise".
  function sunText(sun) {
    if (!sun || !SUN_EVENTS.includes(sun.event)) return '';
    const name = sun.event === 'sunrise' ? 'sunrise' : 'sunset';
    const off = isInt(sun.offset) ? sun.offset : 0;
    if (!off) return name.charAt(0).toUpperCase() + name.slice(1);
    const abs = Math.abs(off);
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    const length = h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
    return `${length} ${off < 0 ? 'before' : 'after'} ${name}`;
  }

  function listText(items) {
    if (items.length <= 1) return items.join('');
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
  }

  function daysText(days) {
    const set = new Set(days || []);
    if (set.size === 7) return 'Every day';
    if (set.size === 5 && ['mon', 'tue', 'wed', 'thu', 'fri'].every(day => set.has(day))) return 'Weekdays';
    if (set.size === 2 && set.has('sat') && set.has('sun')) return 'Weekends';
    return DAYS.filter(day => set.has(day)).map(day => DAY_SHORT[day]).join(', ') || 'No days';
  }

  // When a rule runs, in words: "Every day", "Monthly on 1 and the last day · Jun, Jul".
  function whenText(rule) {
    if (rule.repeat === 'once') {
      if (!validDate(rule.date)) return 'Choose a date';
      const [y, m, d] = rule.date.split('-').map(Number);
      const date = new Date(y, m - 1, d);
      return `${DAY_SHORT[DAYS[date.getDay()]]} ${d} ${MONTH_SHORT[m - 1]} ${y}`;
    }
    const months = Array.isArray(rule.months) && rule.months.length && rule.months.length < 12
      ? ` · ${rule.months.map(month => MONTH_SHORT[month - 1]).join(', ')}` : '';
    if (rule.repeat === 'monthly') {
      const days = (rule.monthDays || []).map(day => day === -1 ? 'the last day' : String(day));
      return `Monthly on ${listText(days) || 'no days'}${months}`;
    }
    return `${daysText(rule.days)}${months}`;
  }

  function lightsText(lights, lightName) {
    if (!lights || lights.scope === 'all') return 'all lights';
    if (lights.scope === 'room') return `the lights in ${lights.room}`;
    const ids = lights.ids || [];
    const names = typeof lightName === 'function' ? ids.map(lightName) : [];
    if (ids.length <= 2 && names.length === ids.length && names.every(Boolean)) return listText(names);
    return ids.length === 1 ? '1 chosen light' : `${ids.length} chosen lights`;
  }

  function lookText(change) {
    const parts = [];
    if (isInt(change.level)) parts.push(`${change.level}%`);
    if (isInt(change.white)) {
      const preset = WARMTH_PRESETS.find(p => p.white === change.white);
      parts.push(preset ? `${preset.name.toLowerCase()} (${change.white} K)` : `${change.white} K`);
    }
    return parts.join(', ');
  }

  // What a rule does, in words. sceneName(id) and lightName(id) return a
  // name or '' (unknown); sceneOnlyOn(id) is true for a scene that changes
  // only lights already on (Night, Dim, or a saved scene marked so).
  function whatText(rule, opts = {}) {
    const text = whatTextNow(rule, opts);
    return FADE_MINUTES.includes(rule.fade) && !(rule.change || {}).scene ? `${text}, fading over ${rule.fade} min` : text;
  }
  function whatTextNow(rule, { sceneName, lightName, sceneOnlyOn } = {}) {
    const c = rule.change || {};
    if (c.mode === 'off') return `Turn off ${lightsText(c.lights, lightName)}`;
    if (c.scene) {
      const name = typeof sceneName === 'function' ? sceneName(c.scene) : '';
      const scene = name ? `the scene “${name}”` : 'a scene that is no longer saved';
      const onlyOn = c.mode === 'adjust' || (typeof sceneOnlyOn === 'function' && sceneOnlyOn(c.scene) === true);
      return onlyOn ? `Apply ${scene} to lights that are on` : `Turn on ${scene}`;
    }
    const look = lookText(c);
    const lights = lightsText(c.lights, lightName);
    if (c.mode === 'adjust') return `Set ${lights} that are on to ${look}`;
    return `Turn on ${lights} at ${look}`;
  }

  // The next time a rule runs after `now`, or null. matches(rule, date) is
  // CalendarRecurrence.matchesDate in the page.
  function nextRun(rule, now, matches) {
    if (!rule || rule.enabled === false || !TIME.test(rule.time || '') || typeof matches !== 'function') return null;
    const [h, m] = rule.time.split(':').map(Number);
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    for (let i = 0; i < 400; i++) {
      const date = new Date(day.getFullYear(), day.getMonth(), day.getDate() + i);
      if (!matches(rule, date)) continue;
      const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m, 0, 0);
      if (at.getTime() > now.getTime()) return at;
    }
    return null;
  }

  return Object.freeze({
    DAYS, DAY_SHORT, MONTH_SHORT, ALL_MONTHS, LEVEL_RANGE, WHITE_RANGE, WARMTH_PRESETS, MAX_LABEL,
    cleanLabel, dateKey, validDate, newRuleId, blankForm, formFromRule, ruleFromForm,
    daysText, whenText, whatText, lookText, nextRun, sunText, SUN_EVENTS, SUN_OFFSETS, FADE_MINUTES
  });
})();

if (typeof module === 'object' && module && module.exports) module.exports = LightRulesModel;

// ── Page ───────────────────────────────────────────────────────────────────
(() => {
  'use strict';
  if (typeof document === 'undefined') return;
  const M = LightRulesModel;
  const $ = id => document.getElementById(id);
  const section = $('sch-light-rules');
  if (!section) return;

  const list = $('lr-list');
  const empty = $('lr-empty');
  const status = $('lr-status');
  const runSwitch = $('chk-run-light-rules');
  const runHint = $('lr-arm-hint');
  const btnAdd = $('btn-add-light-rule');
  const form = $('lr-form');
  const formTitle = $('lr-form-title');
  const nameInput = $('lr-name');
  const timeInput = $('lr-time');
  const timeLabel = $('lr-time-label');
  const timingSelect = $('lr-timing');
  const offsetSelect = $('lr-offset');
  const offsetField = $('lr-offset-field');
  const fadeSelect = $('lr-fade');
  const fadeField = $('lr-fade-field');
  const sunText = $('lr-sun-text');
  const sunForm = $('lr-sun-form');
  const repeatSelect = $('lr-repeat');
  const dateInput = $('lr-date');
  const levelInput = $('lr-level');
  const levelOut = $('lr-level-out');
  const whiteSelect = $('lr-white');
  const sceneSelect = $('lr-scene');
  const sceneNote = $('lr-scene-note');
  const roomSelect = $('lr-room');
  const lightList = $('lr-light-list');
  const lightsNote = $('lr-lights-note');
  const modeHelp = $('lr-mode-help');
  const preview = $('lr-preview');
  const formError = $('lr-error');
  const btnSave = $('btn-lr-save');
  const btnCancel = $('btn-lr-cancel');

  let rules = [];
  let sunPlace = null;
  let sunToday = null;
  let runOn = false;
  let maxRules = 32;
  let loaded = false;
  let editingId = null;
  let returnFocus = null;
  let scenes = [];
  // Built-in scenes a rule may use (lightRules.RULE_BUILT_IN_SCENES): all but
  // Off, since Turn off does that.
  let builtIns = [];
  let lights = [];
  let lightsSeq = 0;
  let saveChain = Promise.resolve();
  let deleteArm = { id: null, timer: null };

  const MODE_HELP = {
    on: 'Switches the lights on, at this look.',
    adjust: 'Changes only lights that are already on. Lights that are off stay off.',
    off: 'Switches the lights off.'
  };

  const today = () => M.dateKey(new Date());
  const clock = hhmm => (typeof schClockFromHHMM === 'function' ? schClockFromHHMM(hhmm) : hhmm);
  const findScene = id => builtIns.find(scene => scene.id === id) || scenes.find(scene => scene.id === id) || null;
  const sceneName = id => (findScene(id) || {}).name || '';
  const sceneOnlyOn = id => (findScene(id) || {}).onlyLightsAlreadyOn === true;
  const lightName = id => (lights.find(light => light.id === id) || {}).name || '';
  const radios = name => [...form.querySelectorAll(`input[name="${name}"]`)];
  const radioValue = name => (radios(name).find(input => input.checked) || {}).value;
  const setRadio = (name, value) => radios(name).forEach(input => { input.checked = input.value === value; });

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // ── Status line (role=status): text, and at most one fixed action ────────
  function showStatus(message, tone = 'info', action = null) {
    status.replaceChildren();
    if (!message) { status.hidden = true; return; }
    status.dataset.tone = tone;
    status.append(el('span', 'lr-status-text', message));
    if (action) {
      const button = el('button', 'btn-quiet btn-compact lr-status-action', action.label);
      button.type = 'button';
      button.addEventListener('click', action.run);
      status.append(button);
    }
    status.hidden = false;
  }

  // ── The list ─────────────────────────────────────────────────────────────
  function syncRunSwitch() {
    runSwitch.checked = runOn;
    runHint.textContent = runOn
      ? 'On: at their times, enabled rules change your lights while Lights Out is open.'
      : 'Off: light rules are listed but never change a light.';
    section.dataset.run = runOn ? 'on' : 'off';
  }

  function setDeleteLook(button, armed) {
    const label = button.dataset.label || 'this rule';
    button.classList.toggle('is-confirming', armed);
    // Constant markup only: the fixed word or the fixed glyph.
    if (armed) button.textContent = 'Delete?';
    else button.innerHTML = loGlyph('trash');
    button.setAttribute('aria-label', armed ? `Confirm delete ${label}` : `Delete ${label}`);
    button.title = armed ? `Press again to delete ${label}` : `Delete ${label}`;
  }

  function disarmDelete() {
    if (deleteArm.timer) clearTimeout(deleteArm.timer);
    const armed = deleteArm.id;
    deleteArm = { id: null, timer: null };
    if (!armed) return;
    const button = list.querySelector('.lr-delete.is-confirming');
    if (button) setDeleteLook(button, false);
    if (status.textContent.startsWith('Press Delete? again')) showStatus('');
  }

  function card(rule) {
    const off = rule.enabled === false;
    const item = el('li', `lr-card${off ? ' is-off' : ''}`);
    item.dataset.id = rule.id;

    const time = el('div', 'lr-card-time');
    time.setAttribute('aria-hidden', 'true');
    if (rule.sun) {
      time.classList.add('lr-card-time--sun');
      time.append(el('span', 'lr-card-hm', rule.sun.event === 'sunrise' ? 'Sunrise' : 'Sunset'));
      if (rule.sun.offset) time.append(el('small', 'lr-card-ampm', `${rule.sun.offset > 0 ? '+' : '−'}${Math.abs(rule.sun.offset)} min`));
    } else {
      const [hm, ampm] = clock(rule.time).split(' ');
      time.append(el('span', 'lr-card-hm', hm));
      if (ampm) time.append(el('small', 'lr-card-ampm', ampm));
    }

    const info = el('div', 'lr-card-info');
    const name = el('div', 'lr-card-name', rule.label);
    if (off) name.append(el('span', 'lr-card-off', 'Off'));
    // The time column is drawn for the eye; screen readers hear it here.
    info.append(el('span', 'sr-only', rule.sun ? `${M.sunText(rule.sun)}: ` : `At ${clock(rule.time)}: `), name, el('div', 'lr-card-what', M.whatText(rule, { sceneName, lightName, sceneOnlyOn })));
    const when = el('div', 'lr-card-when', M.whenText(rule));
    when.append(el('span', 'lr-card-next', nextLabel(rule)));
    info.append(when);

    const actions = el('div', 'lr-card-actions');
    const toggle = el('input', 'rule-enabled-toggle lr-enabled');
    toggle.type = 'checkbox';
    toggle.checked = !off;
    toggle.setAttribute('aria-label', `${rule.label} enabled`);
    toggle.title = off ? 'This rule is off' : 'This rule is on';
    toggle.addEventListener('change', () => { void setEnabled(rule.id, toggle.checked); });

    const edit = el('button', 'btn-quiet sch-rule-icon lr-edit');
    edit.type = 'button';
    edit.innerHTML = loGlyph('edit');
    edit.setAttribute('aria-label', `Edit ${rule.label}`);
    edit.title = `Edit ${rule.label}`;
    edit.addEventListener('click', () => openForm(rule.id, edit));

    const del = el('button', 'btn-quiet btn-quiet--danger sch-rule-icon lr-delete');
    del.type = 'button';
    del.dataset.label = rule.label;
    setDeleteLook(del, false);
    del.addEventListener('click', () => { void requestDelete(rule, del); });
    del.addEventListener('keydown', event => { if (event.key === 'Escape') disarmDelete(); });
    del.addEventListener('blur', () => { if (del.classList.contains('is-confirming')) disarmDelete(); });

    actions.append(toggle, edit, del);
    item.append(time, info, actions);
    return item;
  }

  // " · Next: …" for a card. Kept current by refreshNextLabels: once a
  // rule's time passes, its card moves on to the next day by itself.
  function nextLabel(rule) {
    const next = typeof CalendarRecurrence === 'object' ? M.nextRun(rule, new Date(), CalendarRecurrence.matchesDate) : null;
    if (next) return ` · Next: ${typeof schDayLabel === 'function' ? schDayLabel(next) : M.dateKey(next)}`;
    return rule.enabled === false ? '' : ' · Will not run again';
  }

  // Updates the "Next" text in place (no re-render, so focus stays put).
  function refreshNextLabels() {
    for (const item of list.querySelectorAll('li.lr-card')) {
      const rule = rules.find(r => r.id === item.dataset.id);
      const span = item.querySelector('.lr-card-next');
      if (rule && span) {
        const text = nextLabel(rule);
        if (span.textContent !== text) span.textContent = text;
      }
    }
  }

  // ── Where sunset is computed ─────────────────────────────────────────────
  const timeOf = ms => {
    const d = new Date(ms);
    return clock(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
  };
  function sunPlaceText() {
    if (!sunPlace) return ' (no location set: it runs at its time)';
    return sunToday && sunToday.sunset ? ` (today ${timeOf(sunToday.sunset)} sunset)` : '';
  }
  function renderSun() {
    sunText.replaceChildren();
    if (!sunPlace) {
      sunText.textContent = 'Sunset and sunrise: no location set. Rules timed to the sun run at their time until you set one.';
    } else {
      const where = sunPlace.label || `${sunPlace.lat}, ${sunPlace.lon}`;
      const today = sunToday && sunToday.sunset
        ? ` Today: sunrise ${sunToday.sunrise ? timeOf(sunToday.sunrise) : '—'}, sunset ${timeOf(sunToday.sunset)}.` : ' The sun does not set here today.';
      sunText.textContent = `Sunset and sunrise for ${where}${sunPlace.source === 'time-zone' ? ' (a guess from your time zone)' : ''}, worked out on this PC.${today}`;
    }
    const lat = $('lr-sun-lat');
    const lon = $('lr-sun-lon');
    if (sunPlace && sunPlace.source === 'saved') { lat.value = String(sunPlace.lat); lon.value = String(sunPlace.lon); }
    $('btn-lr-sun-clear').hidden = !(sunPlace && sunPlace.source === 'saved');
  }
  async function saveSun(location) {
    let result;
    try { result = await api.saveSunLocation(location); } catch { result = null; }
    if (!result || !result.success) {
      showStatus((result && result.message) || 'That could not be saved. Nothing was changed.', 'error');
      return;
    }
    sunPlace = result.sunLocation || null;
    sunToday = result.sunToday || null;
    sunForm.hidden = true;
    renderSun();
    showStatus(location ? 'Saved your location for sunset.' : 'Sunset now uses a guess from your time zone.');
    if (!form.hidden) syncForm();
  }

  function render() {
    disarmDelete();
    syncRunSwitch();
    // The month planner shows light rules too.
    if (typeof renderMonthPlanner === 'function') renderMonthPlanner();
    list.replaceChildren(...rules.map(card));
    list.hidden = rules.length === 0;
    empty.hidden = rules.length !== 0 || !loaded;
    btnAdd.disabled = !loaded || rules.length >= maxRules;
    btnAdd.title = rules.length >= maxRules ? `You have ${maxRules} light rules, the most Lights Out keeps.` : '';
  }

  async function load() {
    let result;
    try { result = await api.getLightRules(); } catch { result = null; }
    if (!result || !result.success) {
      loaded = false;
      rules = [];
      render();
      showStatus((result && result.message) || 'Light rules could not be read.', 'warn');
      return;
    }
    loaded = true;
    rules = Array.isArray(result.rules) ? result.rules : [];
    sunPlace = result.sunLocation || null;
    sunToday = result.sunToday || null;
    renderSun();
    runOn = result.runLightRules === true;
    maxRules = Number.isInteger(result.max) ? result.max : maxRules;
    render();
    showStatus('');
    if (result.dropped) showStatus(`${result.dropped === 1 ? '1 light rule was' : `${result.dropped} light rules were`} not valid and will not run.`, 'warn');
    // Scene names for the cards: a read of settings only.
    await readScenes();
    if (rules.some(rule => rule.change && rule.change.scene)) render();
  }

  // Saves the whole list, one save at a time. Resolves true when saved.
  // makeNext(current) builds the list from the rules as the previous save
  // left them, so two quick changes never undo each other.
  function persist(makeNext, busyButton) {
    const run = saveChain.then(async () => {
      section.setAttribute('aria-busy', 'true');
      if (busyButton) busyButton.disabled = true;
      try {
        const result = await api.saveLightRules(makeNext(rules));
        if (!result || !result.success) {
          showStatus((result && result.message) || 'Lights Out could not save your light rules. Nothing was changed.', 'error');
          return false;
        }
        rules = result.rules;
        return true;
      } catch {
        showStatus('Lights Out could not save your light rules. Nothing was changed.', 'error');
        return false;
      } finally {
        section.removeAttribute('aria-busy');
        if (busyButton) busyButton.disabled = false;
      }
    });
    saveChain = run.catch(() => {});
    return run;
  }

  async function setEnabled(id, enabled) {
    const rule = rules.find(r => r.id === id);
    const saved = await persist(current => current.map(r => r.id === id ? { ...r, enabled } : r));
    render();
    if (saved && rule) showStatus(`“${rule.label}” is ${enabled ? 'on' : 'off'}.`);
    list.querySelector(`li[data-id="${CSS.escape(id)}"] .lr-enabled`)?.focus();
  }

  async function requestDelete(rule, button) {
    if (deleteArm.id !== rule.id) {
      disarmDelete();
      deleteArm = { id: rule.id, timer: setTimeout(disarmDelete, 5000) };
      setDeleteLook(button, true);
      showStatus(`Press Delete? again to delete “${rule.label}”.`);
      return;
    }
    disarmDelete();
    const index = rules.findIndex(r => r.id === rule.id);
    const saved = await persist(current => current.filter(r => r.id !== rule.id));
    render();
    if (!saved) return;
    showStatus(`Deleted “${rule.label}”.`);
    const edits = list.querySelectorAll('.lr-edit');
    (edits[Math.min(index, edits.length - 1)] || btnAdd).focus();
  }

  async function setRun(enabled) {
    runSwitch.disabled = true;
    let result;
    try { result = await api.setRunLightRules(enabled); } catch { result = null; }
    runSwitch.disabled = false;
    if (result && result.success) {
      runOn = result.runLightRules === true;
      showStatus(runOn ? 'Light rules will run at their times while Lights Out is open.' : 'Light rules are off. They will not change a light.');
    } else {
      showStatus((result && result.message) || 'That could not be saved. Nothing was changed.', 'error');
    }
    syncRunSwitch();
    if (!form.hidden) syncForm();
  }

  // ── Scenes and lights, for the editor ────────────────────────────────────
  async function readScenes() {
    let result;
    try { result = await api.listLightScenes(); } catch { result = null; }
    scenes = result && result.success && Array.isArray(result.saved) ? result.saved : [];
    builtIns = result && result.success && Array.isArray(result.builtIn) ? result.builtIn.filter(scene => scene && scene.id !== 'off') : [];
  }

  async function readLights() {
    const seq = ++lightsSeq;
    lightsNote.textContent = 'Reading your lights…';
    let result;
    try { result = await api.listLights(); } catch { result = null; }
    if (seq !== lightsSeq || form.hidden) return;
    const ready = Boolean(result && result.ready && result.success);
    lights = ready && Array.isArray(result.lights) ? result.lights : [];
    if (!ready) {
      const code = result && result.code;
      lightsNote.textContent = code === 'PREVIEW'
        ? 'Rooms and lights are listed in the Lights Out app.'
        : code === 'NOT_SET_UP' || code === 'NOT_VERIFIED'
          ? 'Your lights are not set up and verified yet, so rooms and names are not listed. Set them up in Settings › Lighting.'
          : 'Your lights did not answer, so rooms and names are not listed. All lights still works.';
    } else {
      lightsNote.textContent = lights.length ? '' : 'No lights are set up yet. Set them up in Settings › Lighting.';
    }
    fillRooms(roomSelect.value);
    fillLights();
    syncForm();
  }

  function fillRooms(keep) {
    const rooms = [...new Set(lights.map(light => light.room).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    roomSelect.replaceChildren();
    const pick = el('option', '', rooms.length ? 'Choose a room' : 'No rooms listed');
    pick.value = '';
    roomSelect.append(pick);
    for (const room of rooms) { const option = el('option', '', room); option.value = room; roomSelect.append(option); }
    if (keep && !rooms.includes(keep)) { const option = el('option', '', `${keep} (not listed now)`); option.value = keep; roomSelect.append(option); }
    roomSelect.value = keep || '';
    radios('lr-scope').find(input => input.value === 'room').disabled = !rooms.length && !keep;
  }

  function fillLights(chosen) {
    const keep = new Set(chosen || [...lightList.querySelectorAll('input:checked')].map(input => input.value));
    lightList.replaceChildren();
    const rows = lights.filter(light => light && !light.readOnly).map(light => ({ id: light.id, name: light.name || light.id, room: light.room || '' }));
    for (const id of keep) if (!rows.some(row => row.id === id)) rows.push({ id, name: 'Not listed now', room: id, missing: true });
    for (const row of rows) {
      const label = el('label', `lr-light${row.missing ? ' is-missing' : ''}`);
      const box = el('input');
      box.type = 'checkbox';
      box.value = row.id;
      box.checked = keep.has(row.id);
      label.append(box, el('span', 'lr-light-name', row.name));
      if (row.room) label.append(el('small', 'lr-light-room', row.room));
      lightList.append(label);
    }
    radios('lr-scope').find(input => input.value === 'lights').disabled = rows.length === 0;
  }

  function fillScenes(keep) {
    sceneSelect.replaceChildren();
    const any = builtIns.length + scenes.length > 0;
    const pick = el('option', '', any ? 'Choose a scene' : 'No scenes');
    pick.value = '';
    sceneSelect.append(pick);
    const group = (label, list) => {
      if (!list.length) return;
      const node = document.createElement('optgroup');
      node.label = label;
      for (const scene of list) { const option = el('option', '', scene.name); option.value = scene.id; node.append(option); }
      sceneSelect.append(node);
    };
    group('Built-in', builtIns);
    group('Your scenes', scenes);
    if (keep && !findScene(keep)) { const option = el('option', '', 'A scene that is no longer saved'); option.value = keep; sceneSelect.append(option); }
    sceneSelect.value = keep || '';
    radios('lr-look').find(input => input.value === 'scene').disabled = !any && !keep;
    sceneNote.textContent = scenes.length
      ? 'A built-in scene changes every light. Your own scenes change the lights they saved.'
      : 'A built-in scene changes every light. Save your own on the Lights page.';
  }

  // ── The editor ───────────────────────────────────────────────────────────
  function setPressed(button, on) { button.classList.toggle('active', on); button.setAttribute('aria-pressed', String(on)); }
  function buildToggles(container, values, text, name) {
    for (const value of values) {
      const button = el('button', 'day-toggle lr-toggle', text(value));
      button.type = 'button';
      button.dataset.value = String(value);
      setPressed(button, false);
      if (name) button.setAttribute('aria-label', name(value));
      button.addEventListener('click', () => { setPressed(button, button.getAttribute('aria-pressed') !== 'true'); clearError(); syncForm(); });
      container.append(button);
    }
  }
  const pressed = id => [...$(id).querySelectorAll('.lr-toggle')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.value);
  function press(id, values) { const set = new Set(values.map(String)); $(id).querySelectorAll('.lr-toggle').forEach(b => setPressed(b, set.has(b.dataset.value))); }

  function readForm() {
    return {
      label: nameInput.value,
      repeat: repeatSelect.value,
      time: timeInput.value,
      date: dateInput.value,
      days: pressed('lr-days'),
      monthDays: pressed('lr-monthdays').map(Number),
      months: pressed('lr-months').map(Number),
      mode: radioValue('lr-mode'),
      look: radioValue('lr-look'),
      level: Number(levelInput.value),
      white: whiteSelect.value === '' ? null : Number(whiteSelect.value),
      scene: sceneSelect.value,
      scope: radioValue('lr-scope'),
      room: roomSelect.value,
      ids: [...lightList.querySelectorAll('input:checked')].map(input => input.value),
      timing: timingSelect.value,
      offset: Number(offsetSelect.value),
      fade: fadeSelect ? Number(fadeSelect.value) || 0 : 0
    };
  }

  function writeForm(values) {
    nameInput.value = values.label;
    repeatSelect.value = values.repeat;
    timeInput.value = values.time;
    timingSelect.value = M.SUN_EVENTS.includes(values.timing) ? values.timing : 'time';
    offsetSelect.querySelectorAll('option[data-custom]').forEach(option => option.remove());
    if (!M.SUN_OFFSETS.includes(values.offset)) {
      const option = el('option', '', `${values.offset} min`);
      option.value = String(values.offset);
      option.dataset.custom = '1';
      offsetSelect.append(option);
    }
    offsetSelect.value = String(values.offset || 0);
    if (fadeSelect) fadeSelect.value = String(M.FADE_MINUTES.includes(values.fade) ? values.fade : 0);
    dateInput.value = values.date;
    dateInput.min = today();
    press('lr-days', values.days);
    press('lr-monthdays', values.monthDays);
    press('lr-months', values.months);
    setRadio('lr-mode', values.mode);
    setRadio('lr-look', values.look);
    levelInput.value = String(values.level);
    whiteSelect.querySelectorAll('option[data-custom]').forEach(option => option.remove());
    if (values.white !== null && !M.WARMTH_PRESETS.some(p => p.white === values.white)) {
      const option = el('option', '', `${values.white} K`);
      option.value = String(values.white);
      option.dataset.custom = '1';
      whiteSelect.append(option);
    }
    whiteSelect.value = values.white === null ? '' : String(values.white);
    setRadio('lr-scope', values.scope);
    fillRooms(values.room);
    fillScenes(values.scene);
    fillLights(values.ids);
  }

  // Shows the fields that apply and the line that says what will happen.
  function syncForm() {
    const values = readForm();
    form.querySelectorAll('[data-repeat]').forEach(field => { field.hidden = !field.dataset.repeat.split(' ').includes(values.repeat); });
    const sunTimed = M.SUN_EVENTS.includes(values.timing);
    offsetField.hidden = !sunTimed;
    timeLabel.textContent = sunTimed ? 'Time with no location' : 'Time';
    const off = values.mode === 'off';
    const scene = !off && values.look === 'scene';
    $('lr-look-set').hidden = off;
    $('lr-level-fields').hidden = scene;
    $('lr-scene-fields').hidden = !scene;
    $('lr-lights-set').hidden = scene;
    if (fadeField) fadeField.hidden = scene;
    if ($('lr-fade-help')) $('lr-fade-help').hidden = scene || !values.fade;
    roomSelect.hidden = values.scope !== 'room';
    lightList.hidden = values.scope !== 'lights';
    levelOut.textContent = `${values.level}%`;
    levelInput.setAttribute('aria-valuetext', `${values.level} percent`);
    modeHelp.textContent = MODE_HELP[values.mode] || '';
    // The line does not show the name, so it shows before one is typed.
    const built = M.ruleFromForm({ ...values, label: values.label.trim() ? values.label : 'Light rule' }, { id: editingId || 'light-preview', today: today() });
    preview.textContent = built.ok
      ? `${M.whenText(built.rule)}, ${built.rule.sun ? `${M.sunText(built.rule.sun).toLowerCase()}${sunPlaceText()}` : `at ${clock(built.rule.time)}`}: ${M.whatText(built.rule, { sceneName, lightName, sceneOnlyOn })}.`
        + (runOn ? '' : ' Run light rules is off, so this will not change a light until you turn it on.')
      : '';
  }

  function clearError() {
    formError.hidden = true;
    formError.textContent = '';
    form.querySelectorAll('[aria-invalid]').forEach(node => node.removeAttribute('aria-invalid'));
  }

  const FIELD_FOCUS = {
    name: () => nameInput, time: () => timeInput, offset: () => offsetSelect, date: () => dateInput, days: () => $('lr-days').querySelector('button'),
    monthdays: () => $('lr-monthdays').querySelector('button'), months: () => $('lr-months').querySelector('button'),
    mode: () => radios('lr-mode')[0], scene: () => sceneSelect, room: () => roomSelect,
    lights: () => lightList.querySelector('input'), level: () => levelInput
  };

  function showError(error, field) {
    formError.textContent = error;
    formError.hidden = false;
    const target = FIELD_FOCUS[field] && FIELD_FOCUS[field]();
    if (target) { target.setAttribute('aria-invalid', 'true'); target.focus(); }
  }

  // onDate (the month planner's day sheet): a new rule starts as a one-date
  // rule on that day ("YYYY-MM-DD"), ready to switch to a repeat.
  function openForm(id, opener, onDate = null) {
    disarmDelete();
    editingId = id || null;
    returnFocus = opener || btnAdd;
    const rule = id ? rules.find(r => r.id === id) : null;
    formTitle.textContent = rule ? `Edit “${rule.label}”` : 'New light rule';
    btnSave.textContent = rule ? 'Save changes' : 'Save light rule';
    clearError();
    const values = M.formFromRule(rule, today());
    if (!rule && M.validDate(onDate)) { values.repeat = 'once'; values.date = onDate; }
    writeForm(values);
    form.hidden = false;
    btnAdd.setAttribute('aria-expanded', 'true');
    syncForm();
    nameInput.focus({ preventScroll: true });
    form.scrollIntoView({ block: 'nearest' });
    void readScenes().then(() => { if (!form.hidden) { fillScenes(sceneSelect.value); syncForm(); } });
    void readLights();
  }

  function closeForm() {
    form.hidden = true;
    editingId = null;
    lightsSeq++;
    btnAdd.setAttribute('aria-expanded', 'false');
    clearError();
    const target = returnFocus && document.contains(returnFocus) ? returnFocus : btnAdd;
    returnFocus = null;
    target.focus();
  }

  async function saveForm() {
    clearError();
    const editing = editingId ? rules.find(r => r.id === editingId) : null;
    const id = editing ? editing.id : M.newRuleId(rules);
    const built = M.ruleFromForm(readForm(), { id, enabled: editing ? editing.enabled !== false : true, today: today() });
    if (!built.ok) { showError(built.error, built.field); return; }
    if (!editing && rules.length >= maxRules) { showError(`You have ${maxRules} light rules, the most Lights Out keeps.`, null); return; }
    const first = !editing && rules.length === 0;
    const saved = await persist(current => (editing ? current.map(rule => rule.id === id ? built.rule : rule) : [...current, built.rule]), btnSave);
    if (!saved) { showError(status.textContent || 'Nothing was saved.', null); return; }
    form.hidden = true;
    editingId = null;
    lightsSeq++;
    btnAdd.setAttribute('aria-expanded', 'false');
    render();
    const message = `Saved “${built.rule.label}”.`;
    if (!runOn && first) {
      showStatus(`${message} Run light rules is off, so it will not change a light yet.`, 'info',
        { label: 'Turn on Run light rules', run: () => { void setRun(true); } });
    } else {
      showStatus(runOn ? message : `${message} Run light rules is off.`);
    }
    (list.querySelector(`li[data-id="${CSS.escape(id)}"] .lr-edit`) || btnAdd).focus();
  }

  // ── Wiring ───────────────────────────────────────────────────────────────
  buildToggles($('lr-days'), M.DAYS, day => M.DAY_SHORT[day]);
  buildToggles($('lr-monthdays'), [...Array.from({ length: 31 }, (_, i) => i + 1), -1], day => (day === -1 ? 'Last' : String(day)),
    day => (day === -1 ? 'Last day of the month' : `Day ${day}`));
  buildToggles($('lr-months'), M.ALL_MONTHS, month => M.MONTH_SHORT[month - 1]);
  const keepWhite = el('option', '', 'Keep each light’s warmth');
  keepWhite.value = '';
  whiteSelect.replaceChildren(keepWhite);
  for (const preset of M.WARMTH_PRESETS) { const option = el('option', '', `${preset.name} · ${preset.white} K`); option.value = String(preset.white); whiteSelect.append(option); }

  if (fadeSelect) {
    const now = el('option', '', 'At once');
    now.value = '0';
    fadeSelect.replaceChildren(now, ...M.FADE_MINUTES.map(minutes => {
      const option = el('option', '', `Over ${minutes} min`);
      option.value = String(minutes);
      return option;
    }));
  }
  for (const offset of M.SUN_OFFSETS) {
    const option = el('option', '', offset === 0 ? 'Right at it' : `${Math.abs(offset)} min ${offset < 0 ? 'before' : 'after'}`);
    option.value = String(offset);
    offsetSelect.append(option);
  }
  $('btn-lr-sun-change').addEventListener('click', () => { sunForm.hidden = !sunForm.hidden; if (!sunForm.hidden) $('lr-sun-lat').focus(); });
  $('btn-lr-sun-clear').addEventListener('click', () => { void saveSun(null); });
  sunForm.addEventListener('submit', event => {
    event.preventDefault();
    const lat = Number($('lr-sun-lat').value);
    const lon = Number($('lr-sun-lon').value);
    if ($('lr-sun-lat').value.trim() === '' || $('lr-sun-lon').value.trim() === '' || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      showStatus('Enter a latitude and a longitude, for example 51.5 and -0.1.', 'error');
      return;
    }
    void saveSun({ lat, lon });
  });
  btnAdd.addEventListener('click', () => { if (form.hidden || editingId) openForm(null, btnAdd); else nameInput.focus(); });
  btnCancel.addEventListener('click', closeForm);
  form.addEventListener('submit', event => { event.preventDefault(); void saveForm(); });
  form.addEventListener('input', () => { if (!formError.hidden) clearError(); syncForm(); });
  form.addEventListener('change', syncForm);
  form.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); closeForm(); } });
  runSwitch.addEventListener('change', () => { void setRun(runSwitch.checked); });
  if (typeof api.onLightRuleOutcome === 'function') {
    api.onLightRuleOutcome(() => {
      refreshNextLabels();
      if (typeof api.getCalendarSettings !== 'function') return;
      api.getCalendarSettings().then(cal => {
        if (cal && typeof renderRoutineOutcomes === 'function') renderRoutineOutcomes(cal.routineOutcomes || []);
      }).catch(() => {});
    });
  }

  // The Schedule page re-reads the list each time it opens. While it is open,
  // each card's "Next" moves on once its time has passed.
  window.refreshLightRules = () => { if (form.hidden) void load(); };
  // A copy of the saved rules, for the month planner (renderer-calendar.js).
  window.plannerLightRules = () => rules.map(rule => ({ ...rule }));
  // The day sheet's words for when a rule runs ("Sunset", "30 min before
  // sunset") and its door into this editor for one date or one rule.
  window.plannerLightRuleWhen = rule => (rule && rule.sun ? M.sunText(rule.sun) : null);
  window.plannerOpenLightRule = (id, onDate, opener) => {
    if (id && !rules.some(r => r.id === id)) return false;
    openForm(id || null, opener || null, id ? null : onDate);
    return true;
  };
  setInterval(() => { if (!document.hidden) refreshNextLabels(); }, 30000);
  void load();
  wireHueBridge();

  // ── Also on the Hue Bridge ───────────────────────────────────────────────
  // What the bridge confirmed, never what was sent (hueBridgeRules.js).
  function wireHueBridge() {
    const bridgeSwitch = $('chk-hue-bridge-rules');
    const bridgeStatus = $('lr-bridge-status');
    if (!bridgeSwitch || !bridgeStatus || typeof api.getHueBridgeRules !== 'function') return;
    const show = (status, enabled, hueReady) => {
      bridgeSwitch.checked = enabled === true;
      bridgeSwitch.disabled = !hueReady && !enabled;
      const text = describeHueBridgeStatus(status, enabled, hueReady, runOn);
      bridgeStatus.textContent = text;
      bridgeStatus.hidden = !text;
      bridgeStatus.dataset.tone = status && status.success === false ? 'warn' : 'info';
    };
    let enabledNow = false;
    let readyNow = false;
    const read = async () => {
      let result;
      try { result = await api.getHueBridgeRules(); } catch { result = null; }
      if (!result || !result.success) return;
      enabledNow = result.enabled === true;
      readyNow = result.hueReady === true;
      show(result.status, enabledNow, readyNow);
    };
    bridgeSwitch.addEventListener('change', async () => {
      const wanted = bridgeSwitch.checked;
      bridgeSwitch.disabled = true;
      bridgeStatus.hidden = false;
      bridgeStatus.textContent = wanted ? 'Putting your light rules on the Hue Bridge...' : 'Taking Lights Out rules off the Hue Bridge...';
      let result;
      try { result = await api.setHueBridgeRules(wanted); } catch { result = null; }
      if (result && result.success) { enabledNow = result.enabled === true; show(result.status, enabledNow, true); }
      else { bridgeSwitch.checked = enabledNow; show(null, enabledNow, readyNow); showStatus((result && result.message) || 'That could not be saved. Nothing was changed.', 'error'); }
    });
    if (typeof api.onHueBridgeRulesStatus === 'function') api.onHueBridgeRulesStatus(status => show(status, enabledNow, readyNow));
    void read();
  }
})();

// One line for the Hue Bridge status under the switch. Pure, for tests.
function describeHueBridgeStatus(status, enabled, hueReady, runOn) {
  if (!enabled) return hueReady ? '' : 'Set up a Hue Bridge in Settings › Smart lights to use this.';
  if (!runOn) return 'Run light rules is off, so the bridge holds no Lights Out rules.';
  if (!status) return 'On. The bridge is brought in line when you save a rule.';
  if (status.removedOnly) return status.success ? 'Lights Out rules are off the Hue Bridge.' : (status.message || 'The Hue Bridge did not confirm the removal.');
  const parts = [];
  if (status.success) parts.push(`${status.onBridge} light rule${status.onBridge === 1 ? '' : 's'} on the Hue Bridge, confirmed by the bridge.`);
  else parts.push(status.message || 'The Hue Bridge did not confirm the rules.');
  if (Array.isArray(status.skipped) && status.skipped.length) {
    parts.push(`On this PC only: ${status.skipped.slice(0, 3).map(item => `${item.label} (${item.reason})`).join('; ')}${status.skipped.length > 3 ? ` and ${status.skipped.length - 3} more` : ''}.`);
  }
  if (status.timeZoneWarning) parts.push(status.timeZoneWarning);
  return parts.join(' ');
}
if (typeof module === 'object' && module && module.exports) module.exports = { ...module.exports, describeHueBridgeStatus };
