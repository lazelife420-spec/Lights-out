/* global api, loGlyph, schClockFromHHMM, renderRoutineOutcomes, PrivateWifiAddress */
// Wi-Fi timers on the Schedule page (docs/WIFI_TIMERS_V1.md): block chosen
// devices for a window, then give Wi-Fi back.
//
// - A Wi-Fi timer never starts a countdown and never touches power or lights.
//   Main checks every timer again before it saves (wifiTimers.js); nothing
//   here is trusted for safety.
// - "Run Wi-Fi timers" is off by default and separate from Auto-start and Run
//   light rules. While it is off, timers are listed but never block a device.
// - Names come from the user: they are written with textContent only. The
//   only markup is the fixed LO_GLYPHS set.

// ── Model (pure; unit-tested in test/wifi-timers-ui.test.js) ───────────────
const WifiTimersModel = (() => {
  'use strict';
  const DAYS = Object.freeze(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']);
  const DAY_SHORT = Object.freeze({ sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat' });
  const MONTH_SHORT = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  const ALL_MONTHS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const TIMER_ID = /^wifi-[a-z0-9-]{1,60}$/;
  const MAX_LABEL = 40;
  const MIN_MINUTES = 5;
  const MAX_MINUTES = 16 * 60;

  const cleanLabel = value => typeof value === 'string'
    ? value.replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL) : '';
  const minutesOf = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
  const windowMinutes = (start, end) => (minutesOf(end) - minutesOf(start) + 1440) % 1440;

  function dateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
    const [y, m, d] = value.split('-').map(Number);
    return y >= 2000 && y <= 2199 && dateKey(new Date(y, m - 1, d)) === value;
  }
  function newTimerId(timers, random = Math.random) {
    const taken = new Set((timers || []).map(t => t && t.id));
    for (let n = 0; n < 64; n++) {
      const id = `wifi-${Math.floor(random() * 0x7fffffff).toString(36)}`;
      if (TIMER_ID.test(id) && !taken.has(id)) return id;
    }
    return `wifi-${Date.now().toString(36)}`;
  }
  function blankForm(today) {
    return { label: '', repeat: 'weekly', start: '21:00', end: '07:00', date: today || '',
      days: ['sun', 'mon', 'tue', 'wed', 'thu'], monthDays: [1], months: ALL_MONTHS.slice(), devices: [] };
  }
  function formFromTimer(timer, today) {
    const form = blankForm(today);
    if (!timer) return form;
    form.label = timer.label || '';
    form.repeat = ['weekly', 'monthly', 'once'].includes(timer.repeat) ? timer.repeat : 'weekly';
    if (TIME.test(timer.start || '')) form.start = timer.start;
    if (TIME.test(timer.end || '')) form.end = timer.end;
    if (timer.date) form.date = timer.date;
    if (Array.isArray(timer.days)) form.days = DAYS.filter(d => timer.days.includes(d));
    if (Array.isArray(timer.monthDays)) form.monthDays = timer.monthDays.slice();
    if (Array.isArray(timer.months)) form.months = timer.months.slice();
    if (Array.isArray(timer.devices)) form.devices = timer.devices.slice();
    return form;
  }
  // The editor's fields -> { ok, timer } | { ok: false, error, field }.
  function timerFromForm(form, { id, enabled = true, today } = {}) {
    const fail = (error, field) => ({ ok: false, error, field });
    const label = cleanLabel(form.label);
    if (!label) return fail('Name the Wi-Fi timer.', 'name');
    if (!TIME.test(form.start || '')) return fail('Choose when Wi-Fi is blocked.', 'start');
    if (!TIME.test(form.end || '')) return fail('Choose when Wi-Fi comes back.', 'end');
    const minutes = windowMinutes(form.start, form.end);
    if (minutes < MIN_MINUTES) return fail(`Block Wi-Fi for at least ${MIN_MINUTES} minutes.`, 'end');
    if (minutes > MAX_MINUTES) return fail('A Wi-Fi timer can block for at most 16 hours.', 'end');
    const timer = { id, label, repeat: form.repeat, start: form.start, end: form.end, enabled };
    if (form.repeat === 'weekly') {
      const days = DAYS.filter(d => (form.days || []).includes(d));
      if (!days.length) return fail('Choose the days for this Wi-Fi timer.', 'days');
      timer.days = days;
    } else if (form.repeat === 'monthly') {
      const monthDays = [...new Set(form.monthDays || [])].filter(n => n === -1 || (Number.isInteger(n) && n >= 1 && n <= 31));
      if (!monthDays.length) return fail('Choose the days of the month.', 'monthdays');
      timer.monthDays = monthDays.sort((a, b) => a - b);
    } else if (form.repeat === 'once') {
      if (!validDate(form.date)) return fail('Choose a date.', 'date');
      if (today && form.date < today) return fail('Choose today or a later date.', 'date');
      timer.date = form.date;
    } else return fail('Choose how this Wi-Fi timer repeats.', null);
    if (form.repeat !== 'once') {
      const months = ALL_MONTHS.filter(m => (form.months || []).includes(m));
      if (!months.length) return fail('Choose at least one month.', 'months');
      if (months.length < 12) timer.months = months;
    }
    const devices = [...new Set(form.devices || [])];
    if (!devices.length) return fail('Choose the devices this Wi-Fi timer blocks.', 'devices');
    timer.devices = devices;
    return { ok: true, timer };
  }
  function listText(items) {
    if (items.length <= 1) return items.join('');
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
  }
  function whenText(timer) {
    if (timer.repeat === 'once') return `On ${timer.date}`;
    let base;
    if (timer.repeat === 'monthly') base = `Monthly on ${listText((timer.monthDays || []).map(n => (n === -1 ? 'the last day' : `day ${n}`)))}`;
    else {
      const days = timer.days || [];
      base = days.length === 7 ? 'Every day'
        : days.length === 5 && ['mon', 'tue', 'wed', 'thu', 'fri'].every(d => days.includes(d)) ? 'Weekdays'
          : listText(days.map(d => DAY_SHORT[d]));
    }
    if (Array.isArray(timer.months) && timer.months.length < 12) base += ` in ${listText(timer.months.map(m => MONTH_SHORT[m - 1]))}`;
    return base;
  }
  function spanText(timer, clock = v => v) {
    const nextDay = minutesOf(timer.end) <= minutesOf(timer.start);
    return `${clock(timer.start)} to ${clock(timer.end)}${nextDay ? ' the next day' : ''}`;
  }
  // Per device: the timers that block it, so each device's off-times read on
  // one line. -> [{ mac, name, timers: [timer] }] in Wi-Fi Guard's order.
  function byDevice(devices, timers, names = {}) {
    return (devices || []).map(mac => ({
      mac,
      name: (names && names[mac]) || '',
      timers: (timers || []).filter(timer => (timer.devices || []).includes(mac))
    }));
  }
  // "Sam's tablet off-times", trimmed to the label limit.
  function deviceTimerLabel(name, mac) {
    return cleanLabel(`${name || mac.toUpperCase()} off-times`);
  }
  function devicesText(timer) {
    const n = (timer.devices || []).length;
    return n === 1 ? 'Blocks 1 device' : `Blocks ${n} devices`;
  }
  return { DAYS, DAY_SHORT, MONTH_SHORT, ALL_MONTHS, cleanLabel, windowMinutes, dateKey, validDate, newTimerId,
    blankForm, formFromTimer, timerFromForm, whenText, spanText, devicesText, byDevice, deviceTimerLabel };
})();
if (typeof module === 'object' && module.exports) module.exports = WifiTimersModel;

// ── The section ────────────────────────────────────────────────────────────
(() => {
  'use strict';
  if (typeof document === 'undefined' || typeof api === 'undefined') return;
  const $ = id => document.getElementById(id);
  const section = $('sch-wifi-timers');
  if (!section) return;
  const M = WifiTimersModel;
  const list = $('wt-list');
  const empty = $('wt-empty');
  const status = $('wt-status');
  const btnAdd = $('btn-add-wifi-timer');
  const runSwitch = $('chk-run-wifi-timers');
  const runHint = $('wt-arm-hint');
  const form = $('wt-form');
  const formTitle = $('wt-form-title');
  const nameInput = $('wt-name');
  const startInput = $('wt-start');
  const endInput = $('wt-end');
  const repeatSelect = $('wt-repeat');
  const dateInput = $('wt-date');
  const deviceList = $('wt-device-list');
  const devicesNote = $('wt-devices-note');
  const preview = $('wt-preview');
  const formError = $('wt-error');
  const btnSave = $('btn-wt-save');
  const btnCancel = $('btn-wt-cancel');

  let view = { timers: [], runTimers: false, max: 16, devices: [], deviceNames: {}, held: [], setupProblem: null };
  const byDeviceList = $('wt-by-device');
  const byDeviceSection = $('wt-by-device-section');
  const deviceName = mac => (view.deviceNames && view.deviceNames[mac]) || '';
  let renaming = null;
  let loaded = false;
  let editingId = null;
  let saveChain = Promise.resolve();
  const today = () => M.dateKey(new Date());
  const clock = hhmm => (typeof schClockFromHHMM === 'function' ? schClockFromHHMM(hhmm) : hhmm);

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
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
  function apply(result) {
    if (!result || !result.success) return false;
    view = { ...view, ...result };
    loaded = true;
    return true;
  }

  function heldFor(timer) { return (view.held || []).find(w => w.timerId === timer.id) || null; }

  function card(timer) {
    const off = timer.enabled === false;
    const item = el('li', `lr-card${off ? ' is-off' : ''}`);
    item.dataset.id = timer.id;
    const time = el('div', 'lr-card-time');
    time.setAttribute('aria-hidden', 'true');
    const [hm, ampm] = clock(timer.start).split(' ');
    time.append(el('span', 'lr-card-hm', hm));
    if (ampm) time.append(el('small', 'lr-card-ampm', ampm));
    const info = el('div', 'lr-card-info');
    const name = el('div', 'lr-card-name', timer.label);
    if (off) name.append(el('span', 'lr-card-off', 'Off'));
    info.append(name, el('div', 'lr-card-what', `${M.devicesText(timer)}, ${M.spanText(timer, clock)}`));
    const when = el('div', 'lr-card-when', M.whenText(timer));
    const held = heldFor(timer);
    if (held) {
      const back = new Date(held.endsAt);
      when.append(el('span', 'lr-card-next', held.restoreFailed
        ? ' · Could not give Wi-Fi back yet; trying every minute'
        : ` · Blocking now, Wi-Fi back at ${back.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`));
    }
    info.append(when);
    const actions = el('div', 'lr-card-actions');
    const toggle = el('input', 'rule-enabled-toggle lr-enabled');
    toggle.type = 'checkbox';
    toggle.checked = !off;
    toggle.setAttribute('aria-label', `${timer.label} enabled`);
    toggle.addEventListener('change', () => { void persist(current => current.map(t => (t.id === timer.id ? { ...t, enabled: toggle.checked } : t))); });
    const edit = el('button', 'btn-quiet sch-rule-icon lr-edit');
    edit.type = 'button';
    edit.innerHTML = loGlyph('edit');
    edit.setAttribute('aria-label', `Edit ${timer.label}`);
    edit.addEventListener('click', () => openForm(timer.id));
    const del = el('button', 'btn-quiet btn-quiet--danger sch-rule-icon lr-delete');
    del.type = 'button';
    del.innerHTML = loGlyph('trash');
    del.setAttribute('aria-label', `Delete ${timer.label}`);
    del.addEventListener('click', () => {
      if (!del.classList.contains('is-confirming')) {
        del.classList.add('is-confirming');
        del.textContent = 'Delete?';
        del.setAttribute('aria-label', `Confirm delete ${timer.label}`);
        return;
      }
      void persist(current => current.filter(t => t.id !== timer.id));
    });
    del.addEventListener('blur', () => { del.classList.remove('is-confirming'); del.innerHTML = loGlyph('trash'); del.setAttribute('aria-label', `Delete ${timer.label}`); });
    actions.append(toggle, edit, del);
    item.append(time, info, actions);
    return item;
  }

  function render() {
    runSwitch.checked = view.runTimers === true;
    runHint.textContent = view.runTimers
      ? 'On: each one turns its devices off while Lights Out is open, and back on at the end.'
      : 'Off: the times are listed but never turn anything off.';
    section.dataset.run = view.runTimers ? 'on' : 'off';
    list.replaceChildren(...view.timers.map(card));
    renderByDevice();
    list.hidden = view.timers.length === 0;
    empty.hidden = view.timers.length !== 0 || !loaded;
    btnAdd.disabled = !loaded || view.timers.length >= view.max || Boolean(view.setupProblem);
    btnAdd.title = view.setupProblem ? `${view.setupProblem}.` : '';
    // 11.9: the empty line never says "Add one" while Add is disabled.
    empty.textContent = view.setupProblem
      ? 'No off-times yet. Once the steps above are done, add one, such as school nights from 9 PM to 7 AM.'
      : 'No off-times yet. Add one, such as school nights from 9 PM to 7 AM.';
    // The Devices page shows the timers on the Wi-Fi Guard card.
    if (typeof applyWifiGuardCard === 'function') { try { applyWifiGuardCard(); } catch { /* display only */ } }
    // The month planner shows Wi-Fi timers too.
    if (typeof renderMonthPlanner === 'function') renderMonthPlanner();
    if (typeof window.renderWifiPage === 'function') window.renderWifiPage();
  }

  // ── By device: each Wi-Fi Guard device and the times it is off ───────────
  function renderByDevice() {
    if (!byDeviceList) return;
    const rows = M.byDevice(view.devices, view.timers, view.deviceNames);
    byDeviceSection.hidden = !loaded || rows.length === 0 || Boolean(view.setupProblem);
    byDeviceList.replaceChildren(...rows.map(row => {
      const item = el('li', 'wt-device');
      item.dataset.mac = row.mac;
      const info = el('div', 'wt-device-info');
      if (renaming === row.mac) {
        const input = el('input', 'wt-device-name-input');
        input.type = 'text';
        input.maxLength = 32;
        input.value = row.name;
        input.placeholder = 'e.g. Sam\u2019s tablet';
        input.setAttribute('aria-label', `Name for ${row.mac.toUpperCase()}`);
        const save = () => { void saveName(row.mac, input.value); };
        input.addEventListener('keydown', event => {
          if (event.key === 'Enter') { event.preventDefault(); save(); }
          if (event.key === 'Escape') { event.preventDefault(); renaming = null; render(); }
        });
        input.addEventListener('blur', save);
        info.append(input);
        setTimeout(() => input.focus(), 0);
      } else {
        info.append(el('div', 'lr-card-name', row.name || row.mac.toUpperCase()));
      }
      if (row.name) info.append(el('div', 'wt-device-mac', row.mac.toUpperCase()));
      if (typeof PrivateWifiAddress !== 'undefined' && PrivateWifiAddress.isPrivate(row.mac)) {
        const warn = el('details', 'wt-device-private');
        warn.append(el('summary', '', `${PrivateWifiAddress.SHORT}: check it stays the same`), el('p', '', PrivateWifiAddress.WHY), el('p', '', PrivateWifiAddress.FIX));
        info.append(warn);
      }
      const times = row.timers.filter(t => t.enabled !== false);
      info.append(el('div', 'lr-card-what', times.length
        ? times.map(t => `${M.whenText(t)}, ${M.spanText(t, clock)}`).join(' · ')
        : 'Wi-Fi on all the time. No timer blocks this device.'));
      const actions = el('div', 'lr-card-actions');
      const rename = el('button', 'btn-quiet btn-compact', row.name ? 'Rename' : 'Name');
      rename.type = 'button';
      rename.addEventListener('click', () => { renaming = row.mac; render(); });
      const add = el('button', 'btn-quiet btn-compact', 'Add off-time');
      add.type = 'button';
      add.disabled = view.timers.length >= view.max;
      add.addEventListener('click', () => openForm(null, { devices: [row.mac], label: M.deviceTimerLabel(row.name, row.mac) }));
      actions.append(rename, add);
      item.append(info, actions);
      return item;
    }));
  }
  async function saveName(mac, value) {
    if (renaming !== mac) return;
    renaming = null;
    const names = { ...(view.deviceNames || {}) };
    const clean = M.cleanLabel(value).slice(0, 32);
    if (clean) names[mac] = clean; else delete names[mac];
    let result;
    try { result = await api.saveWifiDeviceNames(names); } catch { result = null; }
    if (!apply(result)) showStatus((result && result.message) || 'Lights Out could not save the device name. Nothing was changed.', 'warn');
    render();
  }

  async function load() {
    let result;
    try { result = await api.getWifiTimers(); } catch { result = null; }
    if (!apply(result)) {
      loaded = false;
      render();
      showStatus((result && result.message) || 'Wi-Fi timers could not be read.', 'warn');
      return;
    }
    render();
    if (view.setupProblem) {
      // The page above already says which step is missing.
      showStatus(view.provider === 'adapter' ? 'Off-times need a router or webhook. This PC\u2019s own Wi-Fi cannot be used for them.' : '', 'warn');
    }
    else if (view.dropped) showStatus(`${view.dropped === 1 ? '1 Wi-Fi timer was' : `${view.dropped} Wi-Fi timers were`} not valid and will not run.`, 'warn');
    else showStatus('');
  }

  function persist(makeNext) {
    const run = saveChain.then(async () => {
      let result;
      try { result = await api.saveWifiTimers(makeNext(view.timers.map(t => ({ ...t })))); } catch { result = null; }
      if (!apply(result)) {
        showStatus((result && result.message) || 'Lights Out could not save your Wi-Fi timers. Nothing was changed.', 'warn');
        render();
        return false;
      }
      render();
      return true;
    });
    saveChain = run.catch(() => false);
    return run;
  }

  async function setRun(enabled) {
    let result;
    try { result = await api.setRunWifiTimers(enabled); } catch { result = null; }
    if (!apply(result)) {
      showStatus((result && result.message) || 'Lights Out could not save that. Nothing was changed.', 'warn');
    } else {
      showStatus(enabled ? 'Off-times are on.' : 'Off-times are switched off. Anything they had turned off is back on.');
    }
    render();
  }

  // ── Editor ───────────────────────────────────────────────────────────────
  function setPressed(button, on) { button.classList.toggle('active', on); button.setAttribute('aria-pressed', String(on)); }
  function buildToggles(container, values, text) {
    for (const value of values) {
      const button = el('button', 'day-toggle lr-toggle', text(value));
      button.type = 'button';
      button.dataset.value = String(value);
      setPressed(button, false);
      button.addEventListener('click', () => { setPressed(button, button.getAttribute('aria-pressed') !== 'true'); syncForm(); });
      container.append(button);
    }
  }
  const pressed = id => [...$(id).querySelectorAll('.lr-toggle')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.value);
  function press(id, values) { const set = new Set(values.map(String)); $(id).querySelectorAll('.lr-toggle').forEach(b => setPressed(b, set.has(b.dataset.value))); }

  function deviceText(mac, known) {
    const name = deviceName(mac);
    const base = name ? `${name} (${mac.toUpperCase()})` : mac.toUpperCase();
    return known ? base : `${base} (no longer picked)`;
  }
  function fillDevices(chosen) {
    deviceList.replaceChildren();
    const known = view.devices || [];
    for (const mac of new Set([...known, ...chosen])) {
      const label = el('label', 'lr-choice');
      const input = el('input');
      input.type = 'checkbox';
      input.value = mac;
      input.checked = chosen.includes(mac);
      label.append(input, el('span', '', deviceText(mac, known.includes(mac))));
      deviceList.append(label);
    }
    devicesNote.textContent = known.length ? 'These are the devices you picked in step 3.'
      : 'No devices yet. Pick them in step 3.';
  }
  function readForm() {
    return { label: nameInput.value, repeat: repeatSelect.value, start: startInput.value, end: endInput.value, date: dateInput.value,
      days: pressed('wt-days'), monthDays: pressed('wt-monthdays').map(Number), months: pressed('wt-months').map(Number),
      devices: [...deviceList.querySelectorAll('input:checked')].map(input => input.value) };
  }
  function syncForm() {
    const values = readForm();
    form.querySelectorAll('[data-repeat]').forEach(field => { field.hidden = !field.dataset.repeat.split(' ').includes(values.repeat); });
    const built = M.timerFromForm({ ...values, label: values.label.trim() ? values.label : 'Wi-Fi timer' }, { id: editingId || 'wifi-preview', today: today() });
    preview.textContent = built.ok
      ? `${M.whenText(built.timer)}, ${M.spanText(built.timer, clock)}: ${M.devicesText(built.timer).toLowerCase()}.`
        + (view.runTimers ? '' : ' Off-times are switched off, so nothing happens until you turn them on.')
      : '';
  }
  function clearError() { formError.hidden = true; formError.textContent = ''; }
  // preset (By device): { devices, label } for a new timer.
  function openForm(id, preset = null) {
    editingId = id || null;
    const timer = id ? view.timers.find(t => t.id === id) : null;
    formTitle.textContent = timer ? `Edit “${timer.label}”` : 'New off-time';
    btnSave.textContent = timer ? 'Save changes' : 'Save off-time';
    const values = M.formFromTimer(timer, today());
    if (!timer && preset) {
      if (Array.isArray(preset.devices)) values.devices = preset.devices.slice();
      if (preset.label) values.label = preset.label;
      // The month planner's day sheet: one date, ready to switch to a repeat.
      if (M.validDate(preset.date)) { values.repeat = 'once'; values.date = preset.date; }
    }
    nameInput.value = values.label;
    repeatSelect.value = values.repeat;
    startInput.value = values.start;
    endInput.value = values.end;
    dateInput.value = values.date;
    dateInput.min = today();
    press('wt-days', values.days);
    press('wt-monthdays', values.monthDays);
    press('wt-months', values.months);
    fillDevices(values.devices);
    clearError();
    form.hidden = false;
    btnAdd.setAttribute('aria-expanded', 'true');
    syncForm();
    nameInput.focus({ preventScroll: true });
    form.scrollIntoView({ block: 'nearest' });
  }
  function closeForm() {
    form.hidden = true;
    editingId = null;
    btnAdd.setAttribute('aria-expanded', 'false');
    clearError();
    btnAdd.focus();
  }
  async function saveForm() {
    clearError();
    const editing = editingId ? view.timers.find(t => t.id === editingId) : null;
    const id = editing ? editing.id : M.newTimerId(view.timers);
    const built = M.timerFromForm(readForm(), { id, enabled: editing ? editing.enabled !== false : true, today: today() });
    if (!built.ok) { formError.textContent = built.error; formError.hidden = false; return; }
    const first = !editing && view.timers.length === 0;
    const saved = await persist(current => (editing ? current.map(t => (t.id === id ? built.timer : t)) : [...current, built.timer]));
    if (!saved) { formError.textContent = status.textContent || 'Nothing was saved.'; formError.hidden = false; return; }
    closeForm();
    const message = `Saved “${built.timer.label}”.`;
    if (!view.runTimers && first) {
      showStatus(`${message} Off-times are switched off, so nothing happens yet.`, 'info',
        { label: 'Turn them on', run: () => { void setRun(true); } });
    } else showStatus(view.runTimers ? message : `${message} Off-times are switched off.`);
  }

  buildToggles($('wt-days'), M.DAYS, day => M.DAY_SHORT[day]);
  buildToggles($('wt-monthdays'), [...Array.from({ length: 31 }, (_, i) => i + 1), -1], day => (day === -1 ? 'Last' : String(day)));
  buildToggles($('wt-months'), M.ALL_MONTHS, month => M.MONTH_SHORT[month - 1]);
  btnAdd.addEventListener('click', () => openForm(null));
  btnCancel.addEventListener('click', closeForm);
  form.addEventListener('submit', event => { event.preventDefault(); void saveForm(); });
  form.addEventListener('input', () => { clearError(); syncForm(); });
  form.addEventListener('change', syncForm);
  form.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); closeForm(); } });
  runSwitch.addEventListener('change', () => { void setRun(runSwitch.checked); });
  if (typeof api.onWifiTimerOutcome === 'function') {
    api.onWifiTimerOutcome(() => {
      if (form.hidden) void load();
      if (typeof api.getCalendarSettings !== 'function') return;
      api.getCalendarSettings().then(cal => {
        if (cal && typeof renderRoutineOutcomes === 'function') renderRoutineOutcomes(cal.routineOutcomes || []);
      }).catch(() => {});
    });
  }
  window.refreshWifiTimers = () => { if (form.hidden) void load(); };
  // For the month planner (renderer-calendar.js): a copy of the saved timers,
  // whether a new one can be added yet, and a door into this editor.
  window.plannerWifiTimers = () => (view.timers || []).map(timer => ({ ...timer }));
  window.plannerWifiReady = () => !btnAdd.disabled;
  // One line for the Devices page Wi-Fi Guard card (11.9).
  window.wifiTimersSummary = () => {
    if (!loaded) return '\u2014';
    const on = (view.timers || []).filter(t => t.enabled !== false);
    const held = (view.held || [])[0];
    if (held) return `Blocking now: ${held.label}, Wi-Fi back at ${clock(new Date(held.endsAt).toTimeString().slice(0, 5))}`;
    if (!on.length) return view.timers.length ? 'All paused' : 'None';
    if (!view.runTimers) return `${on.length === 1 ? '1 timer' : `${on.length} timers`} saved \u00b7 switched off`;
    return on.length === 1 ? `${on[0].label}, ${M.spanText(on[0], clock)}` : `${on.length} timers on`;
  };
  // For the Wi-Fi page: what an off-time holds now, and the device names.
  window.wifiTimersHeld = () => (view.held || []).map(w => ({ ...w }));
  window.wifiDeviceNames = () => ({ ...(view.deviceNames || {}) });
  window.plannerWifiText = timer => `${M.spanText(timer, clock)} · ${M.devicesText(timer)}`;
  window.plannerOpenWifiTimer = (id, onDate) => {
    if (id && !(view.timers || []).some(t => t.id === id)) return false;
    if (!id && btnAdd.disabled) return false;
    openForm(id || null, id ? null : { date: onDate });
    return true;
  };
  void load();
})();
