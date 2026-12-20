/* global api, showToast */
// Whole-house Modes on the Modes page (houseModes.js): one tap starts the
// timer and, for that run, sets the lights and Wi-Fi Guard.
//
// - Main validates every mode again on save and start; nothing here is
//   trusted for safety.
// - Names and scene names come from the user: they are written with
//   textContent only. No markup is built from data.
// - A browser preview (no Electron bridge) hides the section.

// ── Model (pure; unit-tested in test/house-modes.test.js) ──────────────────
const HouseModesModel = (() => {
  'use strict';
  const ACTIONS = Object.freeze([['sleep', 'Sleep'], ['shutdown', 'Shut down'], ['hibernate', 'Hibernate'], ['lock', 'Lock']]);
  const MAX_NAME = 32;
  const ID = /^house-[a-z0-9-]{1,40}$/;

  function newId(modes, random = Math.random) {
    const taken = new Set((modes || []).map(mode => mode && mode.id));
    for (let n = 0; n < 64; n++) {
      const id = `house-${Math.floor(random() * 0x7fffffff).toString(36)}`;
      if (ID.test(id) && !taken.has(id)) return id;
    }
    return `house-${Date.now().toString(36)}`;
  }

  // Editor fields -> a stored mode (main checks it again).
  function fromFields(fields) {
    const name = String(fields.name || '').replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    let lights = null;
    const scene = String(fields.scene || '');
    const match = /^(builtin|saved):([a-z0-9][a-z0-9-]{0,39})$/.exec(scene);
    if (match) lights = { kind: match[1], id: match[2] };
    const minutes = Math.round(Number(fields.minutes));
    return {
      id: fields.id,
      name,
      lights,
      wifi: fields.wifi === 'block' ? 'block' : 'leave',
      minutes: Number.isFinite(minutes) ? minutes : 0,
      action: ACTIONS.some(([value]) => value === fields.action) ? fields.action : 'sleep'
    };
  }

  // What the start notice says, from main's answer.
  function startMessage(result) {
    if (!result || !result.success) return (result && result.message) || 'The house mode did not start. Nothing was changed.';
    const s = result.steps || {};
    const bits = [`${result.name} started${result.dryRun ? ' in Test Mode, nothing will power off' : ''}.`];
    if (s.lights && s.lights.status === 'done') bits.push('Lights set.');
    else if (s.lights && s.lights.status === 'failed') bits.push(`Lights: ${s.lights.reason}.`);
    if (s.wifi && s.wifi.status === 'pending') bits.push('Blocking Wi-Fi until the timer ends.');
    else if (s.wifi && s.wifi.reason && s.wifi.reason !== 'left as it is') bits.push(`Wi-Fi not blocked: ${s.wifi.reason}.`);
    return bits.join(' ');
  }

  // The card's honest line for what will be skipped right now.
  function caveats(plan) {
    const out = [];
    if (!plan) return out;
    if (plan.lights && !plan.lights.run && plan.lights.reason !== 'left as they are') out.push(`Lights skipped: ${plan.lights.reason}`);
    if (plan.wifi && !plan.wifi.run && plan.wifi.reason !== 'left as it is') out.push(`Wi-Fi skipped: ${plan.wifi.reason}`);
    return out;
  }

  // The card's three lines: what this Mode does to the lights, the Wi-Fi and
  // this PC. state: 'on' it will run, 'held' it is wanted but skipped right now
  // (why says so in a few words, reason in full), 'off' it is left alone.
  const VERBS = Object.freeze({ sleep: 'Sleeps', shutdown: 'Shuts down', hibernate: 'Hibernates', lock: 'Locks' });
  function why(step) {
    return /^Test Mode/.test(step.reason || '') ? 'Skipped in Test Mode' : /QA launch/.test(step.reason || '') ? 'Skipped' : 'Not set up, skipped';
  }
  // "Desk lamp, Ceiling, Bedside and 2 more". all: every name, for the tooltip.
  function nameList(names, unnamed = 0, one = 'unnamed device') {
    const shown = names.slice(0, 3);
    const more = names.length - shown.length;
    const parts = more ? [...shown, `${more} more`] : [...shown];
    if (unnamed) parts.push(`${unnamed} ${one}${unnamed === 1 ? '' : 's'}`);
    const join = list => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);
    return { text: join(parts), all: join([...names, ...(unnamed ? [`${unnamed} ${one}${unnamed === 1 ? '' : 's'}`] : [])]) };
  }
  // Which lights this Mode touches. lights: [{ id, name }] as last read, or null.
  function whichLights(mode, lights) {
    if (!mode.lights) return null;
    const ids = mode.lightIds;
    if (!lights) return ids ? { text: `${ids.length} light${ids.length === 1 ? '' : 's'}`, all: '' } : { text: 'Every light you set up', all: '' };
    const chosen = ids ? lights.filter(light => ids.includes(String(light.id))) : lights;
    const names = chosen.map(light => light.name).filter(Boolean);
    return nameList(names, (ids ? ids.length : chosen.length) - names.length, 'other light');
  }
  function whichDevices(mode, devices) {
    if (mode.wifi !== 'block' || !devices) return null;
    if (devices.webhook) return { text: 'The devices your webhook controls', all: '' };
    return devices.names.length || devices.unnamed ? nameList(devices.names, devices.unnamed) : { text: 'No devices chosen yet', all: '' };
  }
  function steps(mode, { lights = null, wifiDevices = null } = {}) {
    const plan = (mode && mode.plan) || {};
    const scene = /^Lights: (.*) · Wi-Fi (?:blocked|left on) · /.exec(mode.summary || '');
    const step = (key, name, value, wanted, planned) => {
      const held = Boolean(wanted && planned && !planned.run);
      return { key, name, value, state: !wanted ? 'off' : held ? 'held' : 'on', ...(held ? { why: why(planned), reason: planned.reason } : {}) };
    };
    const h = Math.floor(mode.minutes / 60);
    const m = mode.minutes % 60;
    const length = h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
    const list = [
      step('lights', 'Lights', mode.lights ? (scene ? scene[1] : 'Your scene') : 'Left as they are', Boolean(mode.lights), plan.lights),
      step('wifi', 'Wi-Fi', mode.wifi === 'block' ? `Blocked for ${length}, then back on` : 'Left on', mode.wifi === 'block', plan.wifi),
      step('pc', 'This PC', `${VERBS[mode.action] || VERBS.sleep} after ${length}`, true, null)
    ];
    // Names only where there is something to name: not set up says it all.
    const named = item => !/^Not set up/.test(item.why || '');
    if (named(list[0])) list[0].who = whichLights(mode, lights);
    if (named(list[1])) list[1].who = whichDevices(mode, wifiDevices);
    return list;
  }

  return { ACTIONS, MAX_NAME, newId, fromFields, startMessage, caveats, steps };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = HouseModesModel;

// ── Page ───────────────────────────────────────────────────────────────────
(function initHouseModes() {
  'use strict';
  if (typeof document === 'undefined') return;
  const $ = id => document.getElementById(id);
  const section = $('house-modes-section');
  if (!section) return;
  const hasApi = typeof api !== 'undefined' && api && typeof api.listHouseModes === 'function';
  if (!hasApi) { section.hidden = true; return; }

  let state = { modes: [], max: 8 };
  let scenes = { builtIn: [], saved: [] };
  let editing = null; // id or 'new'
  let busy = false;
  let lightNames = null; // [{ id, name }] once the lights were read
  let lightNamesAt = 0;

  // Names come from the lights themselves, read once while the Modes page is
  // open and again after five minutes. Without them the card gives a count.
  async function readLightNames() {
    const wanted = state.lightsReady && state.modes.some(mode => mode.lights);
    if (!wanted || typeof api.listLights !== 'function' || Date.now() - lightNamesAt < 300000) return;
    lightNamesAt = Date.now();
    try {
      const res = await api.listLights();
      if (!res || !res.success || !Array.isArray(res.lights) || !res.lights.length) return;
      lightNames = res.lights.map(light => ({ id: String(light.id), name: String(light.name || '').trim() }));
      if (editing === null) render();
    } catch { /* the count stays */ }
  }

  const toast = (msg, type = 'info') => {
    if (typeof showToast === 'function') showToast(msg, type, 5000);
  };
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  async function load() {
    try {
      const res = await api.listHouseModes();
      if (!res || !res.success) { section.hidden = true; return; }
      state = res;
      section.hidden = false;
      render();
      const page = $('ns-panel-modes');
      if (page && page.style.display !== 'none') void readLightNames();
    } catch { section.hidden = true; }
  }

  async function loadScenes() {
    try {
      const res = typeof api.listLightScenes === 'function' ? await api.listLightScenes() : null;
      if (res && res.success) scenes = { builtIn: res.builtIn || [], saved: (res.saved || []).filter(s => s.matchesProvider !== false) };
    } catch { /* the editor still offers "Leave lights alone" */ }
  }

  function card(mode) {
    const li = el('li', 'hm-card');
    li.dataset.id = mode.id;
    // The window: the room as this Mode leaves it (house-modes.css draws the
    // light from data-look), its name, and how long it takes.
    li.dataset.look = !mode.lights ? 'none' : mode.lights.kind === 'builtin' ? mode.lights.id : 'saved';
    const view = el('div', 'hm-window');
    view.appendChild(el('strong', 'hm-card-name', mode.name));
    const length = el('span', 'hm-length', String(mode.minutes));
    length.setAttribute('aria-hidden', 'true');
    length.appendChild(el('small', null, 'min'));
    view.appendChild(length);
    li.appendChild(view);
    // What it does, one line each, and what is skipped right now.
    const steps = el('ul', 'hm-steps');
    for (const step of HouseModesModel.steps(mode, { lights: lightNames, wifiDevices: state.wifiDevices })) {
      const row = el('li', 'hm-step');
      row.dataset.step = step.key;
      row.dataset.state = step.state;
      const what = el('span', 'hm-step-what', step.value);
      if (step.who && step.who.text) { const who = el('small', 'hm-step-who', step.who.text); if (step.who.all) who.title = step.who.all; what.appendChild(who); }
      if (step.why) { const why = el('small', 'hm-step-why', step.why); why.title = step.reason; what.appendChild(why); }
      row.append(el('span', 'hm-step-name', step.name), what);
      steps.appendChild(row);
    }
    li.appendChild(steps);
    const actions = el('div', 'hm-card-actions');
    const start = el('button', 'btn-primary btn-compact hm-start', 'Start');
    start.type = 'button';
    start.setAttribute('aria-label', `Start ${mode.name}`);
    start.addEventListener('click', () => startMode(mode.id));
    const edit = el('button', 'btn-quiet btn-compact hm-edit', 'Edit');
    edit.type = 'button';
    edit.setAttribute('aria-label', `Edit ${mode.name}`);
    edit.addEventListener('click', async () => { await loadScenes(); editing = mode.id; render(); });
    actions.append(start, edit);
    li.appendChild(actions);
    return li;
  }

  function field(labelText, input) {
    const label = el('label', 'hm-field');
    label.appendChild(el('span', 'hm-field-label', labelText));
    label.appendChild(input);
    return label;
  }

  function option(select, value, text, selected) {
    const opt = el('option', null, text);
    opt.value = value;
    if (selected) opt.selected = true;
    select.appendChild(opt);
  }

  function editor(mode) {
    const form = el('form', 'hm-editor');
    form.noValidate = true;
    const name = el('input', null);
    name.type = 'text';
    name.autocomplete = 'off';
    name.spellcheck = false;
    name.maxLength = HouseModesModel.MAX_NAME;
    name.value = mode ? mode.name : '';
    name.placeholder = 'e.g. Quiet Evening';
    const scene = el('select', null);
    const current = mode && mode.lights ? `${mode.lights.kind}:${mode.lights.id}` : '';
    option(scene, '', 'Leave lights alone', !current);
    for (const s of scenes.builtIn) option(scene, `builtin:${s.id}`, s.name, current === `builtin:${s.id}`);
    for (const s of scenes.saved) option(scene, `saved:${s.id}`, s.name, current === `saved:${s.id}`);
    if (current && !scene.value) option(scene, current, 'Current scene', true);
    const wifi = el('select', null);
    option(wifi, 'leave', 'Leave Wi-Fi on', !mode || mode.wifi !== 'block');
    option(wifi, 'block', 'Block Wi-Fi Guard devices until the timer ends', mode && mode.wifi === 'block');
    const minutes = el('input', null);
    minutes.type = 'number'; minutes.min = '1'; minutes.max = '1440'; minutes.step = '1';
    minutes.value = String(mode ? mode.minutes : 30);
    const action = el('select', null);
    for (const [value, text] of HouseModesModel.ACTIONS) option(action, value, text, (mode ? mode.action : 'sleep') === value);
    form.append(field('Name', name), field('Lights', scene), field('Wi-Fi', wifi), field('Timer (minutes)', minutes), field('Then the PC', action));
    if (!state.wifiReady) form.appendChild(el('p', 'hm-hint', 'To block Wi-Fi, turn on Wi-Fi Guard with a router or webhook in Settings › Blocking.'));
    const row = el('div', 'hm-editor-actions');
    const save = el('button', 'btn-primary btn-compact', 'Save');
    save.type = 'submit';
    const cancel = el('button', 'btn-quiet btn-compact', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => { editing = null; render(); });
    row.append(save, cancel);
    if (mode) {
      const del = el('button', 'btn-quiet btn-compact hm-delete', 'Delete');
      del.type = 'button';
      del.addEventListener('click', () => {
        if (del.dataset.confirm !== '1') { del.dataset.confirm = '1'; del.textContent = 'Press again to delete'; return; }
        persist(state.modes.filter(m => m.id !== mode.id));
      });
      row.appendChild(del);
    }
    form.appendChild(row);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const next = HouseModesModel.fromFields({
        id: mode ? mode.id : HouseModesModel.newId(state.modes),
        name: name.value, scene: scene.value, wifi: wifi.value, minutes: minutes.value, action: action.value
      });
      const list = state.modes.map(strip);
      const at = list.findIndex(m => m.id === next.id);
      if (at >= 0) list[at] = next; else list.push(next);
      persist(list);
    });
    return form;
  }

  const strip = mode => ({ id: mode.id, name: mode.name, lights: mode.lights, wifi: mode.wifi, minutes: mode.minutes, action: mode.action });

  async function persist(list) {
    if (busy) return;
    busy = true;
    try {
      const res = await api.saveHouseModes(list.map(strip));
      if (!res || !res.success) { toast((res && res.message) || 'Lights Out could not save your house modes.', 'error'); return; }
      editing = null;
      await load();
    } finally { busy = false; }
  }

  async function startMode(id) {
    if (busy) return;
    busy = true;
    try {
      const res = await api.startHouseMode(id);
      toast(HouseModesModel.startMessage(res), res && res.success ? 'success' : 'error');
    } catch {
      toast('The house mode did not start. Nothing was changed.', 'error');
    } finally { busy = false; }
  }

  function render() {
    const list = $('house-modes-list');
    const add = $('btn-add-house-mode');
    list.replaceChildren();
    // The new one opens first in the list, where the button is, not below every card.
    if (editing === 'new') { const li = el('li', 'hm-card hm-card--editing'); li.appendChild(editor(null)); list.appendChild(li); }
    for (const mode of state.modes) {
      if (editing === mode.id) { const li = el('li', 'hm-card hm-card--editing'); li.appendChild(editor(mode)); list.appendChild(li); }
      else list.appendChild(card(mode));
    }
    $('house-modes-empty').hidden = state.modes.length > 0 || editing === 'new';
    add.disabled = editing !== null || state.modes.length >= (state.max || 8);
  }

  $('btn-add-house-mode').addEventListener('click', async () => { await loadScenes(); editing = 'new'; render(); $('house-modes-list').querySelector('.hm-editor input')?.focus(); });
  if (typeof api.onHouseModeWifi === 'function') {
    api.onHouseModeWifi(data => {
      if (data && !data.success && !data.skipped) toast('Wi-Fi Guard could not confirm the block. Check Settings › Blocking.', 'error');
    });
  }
  // Settings (Wi-Fi Guard, smart lights, Test Mode) can change elsewhere:
  // re-read whenever the Modes page is shown.
  const panel = $('ns-panel-modes');
  if (panel && typeof MutationObserver === 'function') {
    new MutationObserver(() => { if (panel.style.display !== 'none' && editing === null) load(); })
      .observe(panel, { attributes: true, attributeFilter: ['style'] });
  }
  load();
})();
