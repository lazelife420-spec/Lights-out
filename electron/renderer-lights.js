/* global api, state, openSettingsCategory, handleSidebarNavigation */
// The Lights page (docs/LIGHT_CONTROL_V1.md, step 2): see and change each
// light now.
//
// - The renderer sends light IDs only (api.setLights). Main maps every ID to a
//   configured light, clamps every value and refuses anything else
//   (lightControl.js); nothing here is trusted for safety.
// - Live state is read when the page opens, every 5 s while it is the visible
//   page of a visible window, and after each change. Reads never change a
//   light. Nothing is read while the page or the window is hidden.
// - Each change says what happened, from main's acknowledgements: a light that
//   did not confirm is marked, never shown as changed.
// - Names and rooms come from the user's setup and the Hue bridge: they are
//   written with textContent only.
// - This page never starts, pauses or ends a timer, and never touches power,
//   Wi-Fi or settings.

// ── Model (pure; unit-tested in test/lights-panel.test.js) ─────────────────
const LightsPanelModel = (() => {
  'use strict';

  const REFRESH_MS = 5000;
  const LEVEL_RANGE = [10, 100];
  const WHITE_RANGE = [2200, 6500];

  // WiZ's built-in scenes 1-28, by the IDs the bulbs use.
  const WIZ_SCENES = Object.freeze([
    [1, 'Ocean'], [2, 'Romance'], [3, 'Sunset'], [4, 'Party'], [5, 'Fireplace'],
    [6, 'Cozy'], [7, 'Forest'], [8, 'Pastel colors'], [9, 'Wake up'], [10, 'Bedtime'],
    [11, 'Warm white'], [12, 'Daylight'], [13, 'Cool white'], [14, 'Night light'],
    [15, 'Focus'], [16, 'Relax'], [17, 'True colors'], [18, 'TV time'], [19, 'Plant growth'],
    [20, 'Spring'], [21, 'Summer'], [22, 'Fall'], [23, 'Deep dive'], [24, 'Jungle'],
    [25, 'Mojito'], [26, 'Club'], [27, 'Christmas'], [28, 'Halloween']
  ].map(([id, name]) => Object.freeze({ id, name })));
  const sceneName = id => (WIZ_SCENES.find(scene => scene.id === id) || {}).name || '';

  const isWebhook = light => Boolean(light && light.provider === 'http');
  const isNumber = value => typeof value === 'number' && Number.isFinite(value);
  const clampTo = (value, [min, max]) => Math.max(min, Math.min(max, Math.round(value)));

  // One line of live state per light. Never claims a state that was not read.
  function stateText(light) {
    if (!light) return '';
    if (isWebhook(light)) {
      return light.readOnly ? 'A run is using it' : 'State unknown: the webhook cannot report it';
    }
    if (!light.reachable) return 'Not answering';
    if (!light.stateKnown) return 'State unknown';
    if (light.on !== true) return 'Off';
    const parts = ['On'];
    if (isNumber(light.level)) parts.push(`${light.level}%`);
    if (light.scene) parts.push(sceneName(light.scene) || `Scene ${light.scene}`);
    else if (isNumber(light.white)) parts.push(`${light.white} K`);
    else if (light.color) parts.push('Colour');
    return parts.join(' · ');
  }

  // 'on' | 'off' | 'unknown' | 'bad': the row's dot.
  function stateTone(light) {
    if (!light) return 'unknown';
    if (isWebhook(light)) return 'unknown';
    if (!light.reachable) return 'bad';
    if (!light.stateKnown) return 'unknown';
    return light.on === true ? 'on' : 'off';
  }

  // Which controls a row shows, and which are usable right now.
  // - A light that is off takes On first: level and look adjust lights that
  //   are on (main never switches one on without `on: true`).
  // - The webhook cannot report its state: it gets On and Off buttons, and its
  //   level and warmth are sent with On.
  // - A light that is not answering, or the webhook while a run holds it, can
  //   only be read again. A light that is not answering shows no level or look
  //   at all: its values are unknown, so none is made up.
  function controlsFor(light) {
    const webhook = isWebhook(light);
    const out = {
      power: webhook ? 'buttons' : 'switch',
      level: true,
      white: light.canWhite !== false,
      color: light.canColor === true,
      scene: light.canScene === true,
      powerEnabled: true,
      lookEnabled: true,
      hint: ''
    };
    if (webhook) {
      out.hint = light.readOnly
        ? 'A run is using the webhook light. Change it after the run ends or is cancelled.'
        : 'Level and warmth are sent with On.';
      out.powerEnabled = !light.readOnly;
      out.lookEnabled = !light.readOnly;
      return out;
    }
    if (!light.reachable || !light.stateKnown) {
      out.powerEnabled = false;
      out.lookEnabled = false;
      out.level = false;
      out.white = false;
      out.color = false;
      out.scene = false;
      out.hint = 'Not answering. Check that it has power, then Refresh.';
      return out;
    }
    if (light.on !== true) {
      out.lookEnabled = false;
      out.hint = 'Switch it on to change its level or look.';
    }
    return out;
  }

  function filterByRoom(lights, room) {
    const list = Array.isArray(lights) ? lights : [];
    return room ? list.filter(light => light.room === room) : list;
  }

  // The lights All on / All off act on: those shown, minus a webhook a run holds.
  function bulkIds(lights, room) {
    return filterByRoom(lights, room).filter(light => !light.readOnly).map(light => light.id);
  }

  // 'ok' | 'warn' | 'bad' for a set-lights or apply-scene result.
  function resultTone(result) {
    if (!result) return 'bad';
    if (result.success) return 'ok';
    return ['PARTIAL', 'SKIPPED', 'NOTHING_TO_CHANGE'].includes(result.code) ? 'warn' : 'bad';
  }

  // ── Scenes ──
  const PROVIDER_NAMES = Object.freeze({ wiz: 'WiZ', hue: 'Hue', http: 'webhook' });

  // A built-in scene with the current lights: Night and Dim adjust only lights
  // that are on, and the webhook cannot say whether its light is on.
  function builtInSceneState(scene, provider) {
    if (provider === 'http' && scene && scene.onlyLightsAlreadyOn) {
      return { enabled: false, hint: 'The webhook cannot report whether its light is on, so this scene cannot be used with it.' };
    }
    return { enabled: true, hint: '' };
  }

  // A saved scene's line under its name.
  function savedSceneMeta(scene) {
    if (!scene) return '';
    const count = Number(scene.lightCount) || 0;
    const parts = [`${count} light${count === 1 ? '' : 's'}`];
    if (scene.onlyLightsAlreadyOn) parts.push('only lights already on');
    return parts.join(' · ');
  }

  // A saved scene can be applied only with the kind of lights it was saved from.
  function savedSceneState(scene) {
    if (scene && scene.matchesProvider === false) {
      const made = PROVIDER_NAMES[scene.provider] || 'other';
      return { enabled: false, hint: `Saved from your ${made} lights, which are no longer set up, so it cannot be applied.` };
    }
    return { enabled: true, hint: '' };
  }

  // Whether Save current as scene can be used, and why not.
  function saveSceneState(provider, savedCount, max) {
    if (provider === 'http') return { enabled: false, hint: 'The webhook cannot report its state, so its look cannot be saved as a scene.' };
    if (Number(savedCount) >= Number(max)) return { enabled: false, hint: `You have ${max} scenes, the most Lights Out keeps. Delete one to save another.` };
    return { enabled: true, hint: '' };
  }

  // One light's line after a change, from main's acknowledgement.
  function itemText(item, releasedFromRun) {
    if (!item) return '';
    let text;
    if (item.ok) text = 'Confirmed.';
    else if (item.skipped === 'off') text = 'It was off, so it was left off.';
    else if (item.skipped === 'unknown') text = 'Not sent: its state is unknown. Use On.';
    else if (item.code === 'UNSUPPORTED') text = 'This light cannot do that.';
    else text = 'Did not confirm. It may not have changed.';
    if (item.ok && Array.isArray(releasedFromRun) && releasedFromRun.includes(item.id)) {
      text += ' This light is now yours; the current run will leave it alone.';
    }
    return text;
  }

  function itemTone(item) {
    if (!item) return '';
    if (item.ok) return 'ok';
    return item.skipped ? 'warn' : 'bad';
  }

  // The change a control sends. Values are clamped again in main.
  function changeFor(kind, value, extra = {}) {
    switch (kind) {
      case 'on': return { on: true };
      case 'off': return { on: false };
      case 'level': return { level: clampTo(Number(value), LEVEL_RANGE) };
      case 'white': return { white: clampTo(Number(value), WHITE_RANGE) };
      case 'color': return { color: String(value).toLowerCase() };
      case 'scene': return { scene: Number(value) };
      // The webhook cannot be adjusted, only switched on with a look.
      case 'webhook-on': {
        const level = Number(extra.level);
        const white = Number(extra.white);
        const change = { on: true, level: Number.isFinite(level) ? clampTo(level, LEVEL_RANGE) : 100 };
        if (extra.white !== undefined && extra.white !== '' && Number.isFinite(white)) change.white = clampTo(white, WHITE_RANGE);
        return change;
      }
      default: return null;
    }
  }

  // Why the page cannot list lights, and whether Settings › Lights fixes it.
  // What the page says when it cannot list lights. Main's messages for these
  // codes are written for a refused change ("Nothing was changed."); here
  // nothing was asked for, so the page says what to do instead.
  function setupMessage(result) {
    if (!result) return { text: 'Lights could not be read.', link: false };
    if (result.code === 'NOT_SET_UP') return { text: 'Choose your lights in Settings › Lights and verify them to see them here.', link: true };
    if (result.code === 'NOT_VERIFIED') return { text: 'Verify your lights in Settings › Lights to see them here.', link: true };
    return { text: result.message || 'Lights could not be read.', link: false };
  }

  return Object.freeze({
    REFRESH_MS, LEVEL_RANGE, WHITE_RANGE, WIZ_SCENES,
    sceneName, stateText, stateTone, controlsFor, filterByRoom, bulkIds,
    resultTone, itemText, itemTone, changeFor, setupMessage,
    builtInSceneState, savedSceneMeta, savedSceneState, saveSceneState
  });
})();

if (typeof module === 'object' && module && module.exports) module.exports = LightsPanelModel;

// ── Page ───────────────────────────────────────────────────────────────────
if (typeof document !== 'undefined' && document.getElementById('ns-panel-lights')) (function setupLightsPage() {
  'use strict';
  const M = LightsPanelModel;
  const $ = id => document.getElementById(id);
  const panel = $('ns-panel-lights');
  const list = $('lights-list');
  const status = $('lights-status');
  const toolbar = $('lights-toolbar');
  const setup = $('lights-setup');
  const setupText = $('lights-setup-text');
  const btnSetup = $('btn-lights-setup');
  const btnRefresh = $('btn-lights-refresh');
  const btnAllOn = $('btn-lights-all-on');
  const btnAllOff = $('btn-lights-all-off');
  const roomWrap = $('lights-room-wrap');
  const roomSelect = $('lights-room');
  const testNote = $('lights-testmode-note');
  const runNote = $('lights-run-note');

  let current = null;          // the last successful list result
  const rows = new Map();      // light id -> { li, refs, light }
  const busy = new Set();      // light ids with a change in flight
  let timer = null;
  let reading = false;
  let readAgain = false;
  let readSeq = 0;
  // Polls refresh the status line only while it shows a read, never over the
  // result of the user's last change.
  let statusSource = 'read';
  let sceneBusy = false;       // a scene is being applied, saved or changed

  // Mini mode shows only the timer puck, so the page counts as hidden there.
  const pageVisible = () => panel.style.display !== 'none' && !document.hidden
    && !document.body.classList.contains('mini-mode');

  function setStatus(text, tone, source) {
    if (status.textContent !== text) status.textContent = text;
    status.dataset.tone = tone || '';
    statusSource = source;
  }

  function syncTestModeNote() {
    const dryRun = typeof state === 'object' && state && state.settingsLoaded && state.dryRun === true;
    testNote.hidden = !dryRun;
  }

  // ── Reading ──────────────────────────────────────────────────────────────

  async function readLights() {
    if (reading) { readAgain = true; return; }
    reading = true;
    const seq = ++readSeq;
    let result;
    try {
      result = typeof api === 'object' && api && typeof api.listLights === 'function'
        ? await api.listLights()
        : { success: false, code: 'PREVIEW', ready: false, message: 'Light control needs the Lights Out app.' };
    } catch (_) {
      result = { success: false, code: 'READ_FAILED', ready: true, message: 'Lights could not be read. Try Refresh.' };
    } finally {
      reading = false;
    }
    if (seq === readSeq) applyList(result);
    if (readAgain) { readAgain = false; if (pageVisible()) void readLights(); }
  }

  function clearRows() {
    for (const row of rows.values()) clearTimeout(row.resultTimer);
    rows.clear();
    list.replaceChildren();
  }

  function applyList(result) {
    syncTestModeNote();
    if (!result || !result.ready) {
      const message = M.setupMessage(result);
      setupText.textContent = message.text;
      btnSetup.hidden = !message.link;
      setup.hidden = false;
      toolbar.hidden = true;
      runNote.hidden = true;
      current = null;
      clearRows();
      renderScenes();
      setStatus('', '', 'read');
      return;
    }
    setup.hidden = true;
    runNote.hidden = !result.runHoldsLights;
    if (!result.success) {
      // The provider answered with an error (for example the Hue bridge).
      toolbar.hidden = true;
      current = null;
      clearRows();
      renderScenes();
      setStatus(result.message || 'Lights could not be read.', 'bad', 'read');
      return;
    }
    current = result;
    toolbar.hidden = false;
    syncRooms(result.rooms || []);
    const seen = new Set();
    for (const light of result.lights || []) {
      seen.add(light.id);
      upsertRow(light);
    }
    for (const [id, row] of rows) {
      if (!seen.has(id)) { clearTimeout(row.resultTimer); row.li.remove(); rows.delete(id); }
    }
    // Keep the list in the order main reports it.
    for (const light of result.lights || []) list.appendChild(rows.get(light.id).li);
    applyRoomFilter();
    renderScenes();
    if (statusSource === 'read') setStatus(result.message || '', '', 'read');
  }

  function syncRooms(rooms) {
    const wanted = ['', ...rooms];
    const have = [...roomSelect.options].map(option => option.value);
    if (wanted.join('\u0000') !== have.join('\u0000')) {
      const chosen = roomSelect.value;
      roomSelect.replaceChildren(...wanted.map(room => {
        const option = document.createElement('option');
        option.value = room;
        option.textContent = room || 'All rooms';
        return option;
      }));
      roomSelect.value = rooms.includes(chosen) ? chosen : '';
    }
    roomWrap.hidden = rooms.length === 0;
  }

  function applyRoomFilter() {
    const room = roomSelect.value;
    for (const { li, light } of rows.values()) li.hidden = Boolean(room) && light.room !== room;
    const ids = current ? M.bulkIds(current.lights, room) : [];
    const anyBusy = sceneBusy || ids.some(id => busy.has(id));
    btnAllOn.disabled = !ids.length || anyBusy;
    btnAllOff.disabled = !ids.length || anyBusy;
    btnAllOn.setAttribute('aria-label', room ? `Turn on every light in ${room}` : 'Turn on every light');
    btnAllOff.setAttribute('aria-label', room ? `Turn off every light in ${room}` : 'Turn off every light');
  }

  // ── Rows ─────────────────────────────────────────────────────────────────

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function range(min, max, step) {
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    return input;
  }

  function buildRow(light) {
    const li = el('li', 'light-row');
    li.dataset.provider = light.provider;
    const head = el('div', 'light-head');
    const dot = el('span', 'light-dot');
    dot.setAttribute('aria-hidden', 'true');
    const titles = el('div', 'light-title-wrap');
    const name = el('span', 'light-name');
    const room = el('span', 'light-room');
    titles.append(name, room);
    const stateLine = el('span', 'light-state');
    const power = el('div', 'light-power');
    const toggle = el('button', 'light-switch');
    toggle.type = 'button';
    toggle.setAttribute('role', 'switch');
    const onBtn = el('button', 'peer-act', 'On');
    onBtn.type = 'button';
    const offBtn = el('button', 'peer-act peer-act--stop', 'Off');
    offBtn.type = 'button';
    power.append(toggle, onBtn, offBtn);
    head.append(dot, titles, stateLine, power);

    const controls = el('div', 'light-controls');
    const levelField = el('label', 'light-field light-field--level');
    const levelName = el('span', 'light-field-name', 'Level');
    const level = range(10, 100, 1);
    const levelOut = el('output', 'light-field-value');
    levelField.append(levelName, level, levelOut);
    const whiteField = el('label', 'light-field light-field--white');
    const white = range(2200, 6500, 100);
    const whiteOut = el('output', 'light-field-value');
    whiteField.append(el('span', 'light-field-name', 'Warmth'), white, whiteOut);
    const colorField = el('label', 'light-field light-field--color');
    const color = document.createElement('input');
    color.type = 'color';
    colorField.append(el('span', 'light-field-name', 'Colour'), color);
    const sceneField = el('label', 'light-field light-field--scene');
    const scene = document.createElement('select');
    scene.append(el('option', '', 'Choose…'));
    scene.options[0].value = '';
    for (const item of M.WIZ_SCENES) {
      const option = el('option', '', item.name);
      option.value = String(item.id);
      scene.append(option);
    }
    sceneField.append(el('span', 'light-field-name', 'Scene'), scene);
    controls.append(levelField, whiteField, colorField, sceneField);

    const hint = el('p', 'light-hint');
    const result = el('p', 'light-result');
    result.setAttribute('role', 'status');
    li.append(head, controls, hint, result);

    const refs = { dot, name, room, stateLine, toggle, onBtn, offBtn, level, levelOut, white, whiteOut,
      color, scene, levelField, whiteField, colorField, sceneField, hint, result };
    const row = { li, refs, light };

    const id = light.id;
    toggle.addEventListener('click', () => {
      const live = rows.get(id)?.light;
      if (live) void sendChange([id], M.changeFor(live.on === true ? 'off' : 'on'));
    });
    onBtn.addEventListener('click', () => void sendChange([id], M.changeFor('webhook-on', null, { level: level.value, white: white.value })));
    offBtn.addEventListener('click', () => void sendChange([id], M.changeFor('off')));
    level.addEventListener('input', () => { levelOut.value = `${level.value}%`; });
    white.addEventListener('input', () => { whiteOut.value = `${white.value} K`; });
    // The webhook's level and warmth wait for On; every other light changes now.
    level.addEventListener('change', () => { if (!isWebhookRow(id)) void sendChange([id], M.changeFor('level', level.value)); });
    white.addEventListener('change', () => { if (!isWebhookRow(id)) void sendChange([id], M.changeFor('white', white.value)); });
    color.addEventListener('change', () => void sendChange([id], M.changeFor('color', color.value)));
    scene.addEventListener('change', () => { if (scene.value) void sendChange([id], M.changeFor('scene', scene.value)); });
    return row;
  }

  const isWebhookRow = id => rows.get(id)?.light?.provider === 'http';

  function upsertRow(light) {
    let row = rows.get(light.id);
    if (!row) {
      row = buildRow(light);
      rows.set(light.id, row);
      list.appendChild(row.li);
      // A new row starts from the live values.
      writeValues(row, light, true);
    }
    row.light = light;
    paintRow(row);
  }

  // Control values follow the live state, except while the user holds or has
  // just used a control, or a change is in flight.
  function writeValues(row, light, force) {
    const { refs } = row;
    const held = node => !force && (document.activeElement === node || busy.has(light.id));
    if (!held(refs.level)) {
      const value = Number.isFinite(light.level) ? Math.max(10, light.level) : 100;
      refs.level.value = String(value);
      refs.levelOut.value = `${refs.level.value}%`;
    }
    if (!held(refs.white)) {
      refs.white.value = String(Number.isFinite(light.white) ? light.white : 2700);
      refs.whiteOut.value = `${refs.white.value} K`;
    }
    // A bulb in white or scene mode reports no colour: the picker starts from
    // warm white rather than black.
    if (!held(refs.color) && (light.color || force)) refs.color.value = light.color || '#ffd2a1';
    if (!held(refs.scene)) refs.scene.value = light.scene ? String(light.scene) : '';
  }

  function paintRow(row) {
    const { refs, light } = row;
    const controls = M.controlsFor(light);
    const isBusy = busy.has(light.id);
    row.li.dataset.state = M.stateTone(light);
    // The lens shows the bulb's own colour and level (hardware.css).
    const lamp = typeof window !== 'undefined' ? window.lightsOutHardware?.lampColor(light) : null;
    if (lamp) {
      row.li.style.setProperty('--lv', String(light.on === true ? (Number.isFinite(light.level) ? light.level : 100) / 100 : 0));
      row.li.style.setProperty('--bulb', lamp);
    }
    row.li.setAttribute('aria-busy', String(isBusy));
    if (refs.name.textContent !== light.name) refs.name.textContent = light.name;
    if (refs.room.textContent !== light.room) refs.room.textContent = light.room;
    refs.room.hidden = !light.room;
    const text = M.stateText(light);
    if (refs.stateLine.textContent !== text) refs.stateLine.textContent = text;
    const label = light.name || 'Light';

    refs.toggle.hidden = controls.power !== 'switch';
    refs.onBtn.hidden = controls.power !== 'buttons';
    refs.offBtn.hidden = controls.power !== 'buttons';
    refs.toggle.setAttribute('aria-checked', String(light.on === true));
    refs.toggle.setAttribute('aria-label', `${label}: ${light.on === true ? 'on' : 'off'}`);
    const switchText = light.on === true ? 'On' : 'Off';
    if (refs.toggle.textContent !== switchText) refs.toggle.textContent = switchText;
    refs.toggle.disabled = !controls.powerEnabled || isBusy;
    refs.onBtn.disabled = !controls.powerEnabled || isBusy;
    refs.offBtn.disabled = !controls.powerEnabled || isBusy;
    refs.onBtn.setAttribute('aria-label', `Turn on ${label}`);
    refs.offBtn.setAttribute('aria-label', `Turn off ${label}`);

    refs.levelField.hidden = !controls.level;
    refs.whiteField.hidden = !controls.white;
    refs.colorField.hidden = !controls.color;
    refs.sceneField.hidden = !controls.scene;
    for (const input of [refs.level, refs.white, refs.color, refs.scene]) input.disabled = !controls.lookEnabled || isBusy;
    refs.level.setAttribute('aria-label', `Level for ${label}`);
    refs.white.setAttribute('aria-label', `Warmth for ${label}`);
    refs.color.setAttribute('aria-label', `Colour for ${label}`);
    refs.scene.setAttribute('aria-label', `WiZ scene for ${label}`);
    writeValues(row, light, false);

    if (refs.hint.textContent !== controls.hint) refs.hint.textContent = controls.hint;
    refs.hint.hidden = !controls.hint;
  }

  // A row's message is about its last change. "Confirmed." has done its job
  // once seen and fades; a problem stays until the next change or Refresh.
  const CONFIRMED_SHOWN_MS = 6000;
  function setRowResult(id, text, tone) {
    const row = rows.get(id);
    if (!row) return;
    clearTimeout(row.resultTimer);
    row.resultTimer = null;
    row.refs.result.textContent = text;
    row.refs.result.dataset.tone = tone || '';
    row.refs.result.hidden = !text;
    if (text && tone === 'ok') row.resultTimer = setTimeout(() => setRowResult(id, '', ''), CONFIRMED_SHOWN_MS);
  }

  // ── Changing ─────────────────────────────────────────────────────────────

  async function sendChange(ids, change) {
    if (!change || !ids.length || ids.some(id => busy.has(id))) return;
    if (typeof api !== 'object' || !api || typeof api.setLights !== 'function') {
      setStatus('Light control needs the Lights Out app. Nothing was changed.', 'bad', 'change');
      return;
    }
    for (const id of ids) { busy.add(id); setRowResult(id, '', ''); }
    for (const id of ids) { const row = rows.get(id); if (row) paintRow(row); }
    applyRoomFilter();
    setStatus(`Changing ${ids.length} light${ids.length === 1 ? '' : 's'}…`, '', 'change');
    let result;
    try {
      result = await api.setLights({ ids, change });
    } catch (_) {
      result = { success: false, code: 'FAILED', message: 'The change could not be sent. Nothing was confirmed.' };
    }
    for (const id of ids) busy.delete(id);
    const tone = M.resultTone(result);
    setStatus((result && result.message) || 'Nothing was confirmed.', tone, 'change');
    if (result && Array.isArray(result.lights)) {
      for (const item of result.lights) setRowResult(item.id, M.itemText(item, result.releasedFromRun), M.itemTone(item));
    } else if (ids.length === 1) {
      // A refusal before any light was touched names no light; one row says it.
      setRowResult(ids[0], (result && result.message) || 'Nothing was changed.', 'bad');
    }
    for (const id of ids) { const row = rows.get(id); if (row) paintRow(row); }
    applyRoomFilter();
    // Show what the lights really did (only while the page is shown).
    if (pageVisible()) void readLights();
  }

  function sendBulk(kind) {
    if (!current) return;
    const ids = M.bulkIds(current.lights, roomSelect.value);
    if (!ids.length) return;
    void sendChange(ids, M.changeFor(kind));
  }

  // ── Scenes ───────────────────────────────────────────────────────────────
  // Built-in and saved scenes, each one chip that applies it. Edit scenes
  // shows the saved ones with Rename, Delete and "Only lights already on".
  // The list is read when the page opens and after each save, rename or
  // delete; applying a scene reads the lights again.

  const scenesBox = $('lights-scenes');
  const sceneChips = $('lights-scene-chips');
  const sceneList = $('lights-scene-list');
  const btnSceneEdit = $('btn-lights-scene-edit');
  const sceneEmpty = $('lights-scene-empty');
  const sceneForm = $('lights-scene-form');
  const sceneNameInput = $('lights-scene-name');
  const sceneOnlyOn = $('lights-scene-only-on');
  const btnSceneNew = $('btn-lights-scene-new');
  const btnSceneSave = $('btn-lights-scene-save');
  const btnSceneCancel = $('btn-lights-scene-cancel');
  const sceneSaveHint = $('lights-scene-save-hint');

  let scenes = null;        // the last list-light-scenes result
  let scenesKey = '';       // what the scene buttons were last built from
  let scenesSeq = 0;
  let armedDelete = null;   // { id, timer } while Delete waits for its second press
  let renaming = null;      // the saved scene ID being renamed
  let editing = false;      // Edit scenes is open

  const hasApi = name => typeof api === 'object' && api && typeof api[name] === 'function';

  async function readScenes() {
    const seq = ++scenesSeq;
    let result = null;
    try {
      if (hasApi('listLightScenes')) result = await api.listLightScenes();
    } catch (_) { result = null; }
    if (seq !== scenesSeq) return;
    scenes = result && result.success ? result : null;
    renderScenes();
  }

  function button(className, text) {
    const node = el('button', className, text);
    node.type = 'button';
    return node;
  }

  // Rebuilds the buttons only when the scenes, the lights' kind or a rename
  // changed, keeping focus on the same control; otherwise only syncs states.
  function renderScenes() {
    const show = Boolean(current && scenes);
    scenesBox.hidden = !show;
    if (!show) { scenesKey = ''; return; }
    const saved = scenes.saved || [];
    // Edit scenes closes when the last saved scene is deleted.
    if (!saved.length) { editing = false; renaming = null; }
    const key = JSON.stringify([current.provider, scenes.builtIn, saved, renaming, editing]);
    if (key !== scenesKey) {
      const focused = document.activeElement && scenesBox.contains(document.activeElement)
        ? document.activeElement.dataset.focusKey : '';
      scenesKey = key;
      buildChips();
      buildEditList();
      btnSceneEdit.hidden = !saved.length;
      btnSceneEdit.setAttribute('aria-pressed', String(editing));
      btnSceneEdit.textContent = editing ? 'Done' : 'Edit scenes';
      sceneList.hidden = !editing;
      sceneEmpty.hidden = saved.length > 0;
      const again = focused && scenesBox.querySelector(`[data-focus-key="${CSS.escape(focused)}"]`);
      if (again) again.focus();
    }
    syncSceneControls();
  }

  function chip(kind, scene, usable, desc) {
    const node = button(`scene-chip scene-chip--${kind}`);
    node.dataset.focusKey = `${kind}:${scene.id}`;
    // A built-in's own look (lights-panel.css); a saved scene has none.
    if (kind === 'builtin') node.dataset.scene = scene.id;
    node.dataset.usable = String(usable.enabled);
    const text = usable.enabled ? desc : usable.hint;
    node.append(el('span', 'scene-chip-name', scene.name), el('span', 'scene-chip-desc', text));
    node.setAttribute('aria-label', `Apply ${scene.name}. ${text}`);
    node.addEventListener('click', () => void applyScene({ kind: kind === 'builtin' ? 'builtin' : 'saved', id: scene.id }, scene.name));
    return node;
  }

  function buildChips() {
    sceneChips.replaceChildren(
      ...scenes.builtIn.map(scene => chip('builtin', scene, M.builtInSceneState(scene, current.provider), scene.description)),
      ...(scenes.saved || []).map(scene => chip('saved', scene, M.savedSceneState(scene), M.savedSceneMeta(scene)))
    );
  }

  function buildEditList() {
    const saved = editing ? scenes.saved || [] : [];
    sceneList.replaceChildren(...saved.map(scene => {
      const usable = M.savedSceneState(scene);
      const li = el('li', 'scene-row');
      li.dataset.usable = String(usable.enabled);
      const text = el('div', 'scene-row-text');
      if (renaming === scene.id) {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'scene-rename';
        input.maxLength = 60;
        input.value = scene.name;
        input.dataset.focusKey = `rename:${scene.id}`;
        input.setAttribute('aria-label', `New name for ${scene.name}`);
        input.addEventListener('keydown', event => {
          if (event.key === 'Enter') { event.preventDefault(); void renameScene(scene, input.value); }
          if (event.key === 'Escape') { event.preventDefault(); stopRename(scene.id); }
        });
        text.append(input);
        queueMicrotask(() => { if (renaming === scene.id && document.activeElement !== input) { input.focus(); input.select(); } });
      } else {
        text.append(el('span', 'scene-row-name', scene.name));
      }
      text.append(el('span', 'scene-row-meta', M.savedSceneMeta(scene)));
      if (usable.hint) text.append(el('span', 'scene-row-hint', usable.hint));

      const onlyOn = el('label', 'lights-check scene-row-only-on');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = scene.onlyLightsAlreadyOn === true;
      check.dataset.focusKey = `only:${scene.id}`;
      check.setAttribute('aria-label', `${scene.name}: only lights already on`);
      check.addEventListener('change', () => void changeScene(scene, { onlyLightsAlreadyOn: check.checked }));
      onlyOn.append(check, document.createTextNode(' Only lights already on'));

      const actions = el('div', 'scene-row-actions');
      let rename;
      let cancel = null;
      if (renaming === scene.id) {
        rename = button('btn-quiet scene-rename-save', 'Save name');
        rename.setAttribute('aria-label', `Save the new name for ${scene.name}`);
        rename.addEventListener('click', () => {
          const input = li.querySelector('.scene-rename');
          void renameScene(scene, input ? input.value : '');
        });
        cancel = button('btn-quiet', 'Cancel');
        cancel.dataset.focusKey = `cancel-rename:${scene.id}`;
        cancel.setAttribute('aria-label', `Keep the name ${scene.name}`);
        cancel.addEventListener('click', () => stopRename(scene.id));
      } else {
        rename = button('btn-quiet', 'Rename');
        rename.setAttribute('aria-label', `Rename ${scene.name}`);
        rename.addEventListener('click', () => { disarmDelete(); renaming = scene.id; renderScenes(); });
      }
      rename.dataset.focusKey = `rename-btn:${scene.id}`;
      const del = button('btn-quiet scene-delete', 'Delete');
      del.dataset.focusKey = `delete:${scene.id}`;
      del.dataset.sceneId = scene.id;
      del.setAttribute('aria-label', `Delete ${scene.name}`);
      del.addEventListener('click', () => void deleteScene(scene, del));
      actions.append(rename);
      if (cancel) actions.append(cancel);
      actions.append(del);
      li.append(text, onlyOn, actions);
      return li;
    }));
  }

  // Enables what can be used now: nothing while a scene is applied or saved.
  function syncSceneControls() {
    if (scenesBox.hidden || !scenes || !current) return;
    for (const node of scenesBox.querySelectorAll('button, input')) {
      if (node === btnSceneCancel) continue;
      node.disabled = sceneBusy || node.dataset.usable === 'false';
    }
    const canSave = M.saveSceneState(current.provider, (scenes.saved || []).length, scenes.max);
    btnSceneNew.disabled = sceneBusy || !canSave.enabled;
    btnSceneSave.disabled = sceneBusy || !canSave.enabled;
    sceneSaveHint.textContent = canSave.hint;
    sceneSaveHint.hidden = !canSave.hint;
    if (!canSave.enabled && !sceneForm.hidden) closeSceneForm(false);
    scenesBox.setAttribute('aria-busy', String(sceneBusy));
  }

  function setSceneBusy(on) {
    sceneBusy = on;
    syncSceneControls();
    applyRoomFilter();
  }

  async function applyScene(ref, name) {
    if (sceneBusy || !current || !hasApi('applyLightScene')) return;
    const ids = current.lights.map(light => light.id);
    if (ids.some(id => busy.has(id))) return;
    disarmDelete();
    for (const id of ids) { busy.add(id); setRowResult(id, '', ''); const row = rows.get(id); if (row) paintRow(row); }
    setSceneBusy(true);
    setStatus(`Applying ${name}…`, '', 'change');
    let result;
    try {
      result = await api.applyLightScene(ref);
    } catch (_) {
      result = { success: false, code: 'FAILED', message: 'The scene could not be sent. Nothing was confirmed.' };
    }
    for (const id of ids) busy.delete(id);
    setStatus((result && result.message) || 'Nothing was confirmed.', M.resultTone(result), 'change');
    if (result && Array.isArray(result.lights)) {
      for (const item of result.lights) setRowResult(item.id, M.itemText(item, result.releasedFromRun), M.itemTone(item));
    }
    for (const id of ids) { const row = rows.get(id); if (row) paintRow(row); }
    setSceneBusy(false);
    if (result && result.code === 'UNKNOWN_SCENE') void readScenes();
    if (pageVisible()) void readLights();
  }

  function openSceneForm() {
    disarmDelete();
    sceneForm.hidden = false;
    btnSceneNew.setAttribute('aria-expanded', 'true');
    sceneNameInput.removeAttribute('aria-invalid');
    sceneNameInput.focus();
  }

  function closeSceneForm(returnFocus) {
    sceneForm.hidden = true;
    btnSceneNew.setAttribute('aria-expanded', 'false');
    sceneNameInput.value = '';
    sceneOnlyOn.checked = false;
    sceneNameInput.removeAttribute('aria-invalid');
    if (returnFocus) btnSceneNew.focus();
  }

  async function saveScene() {
    if (sceneBusy || !hasApi('saveLightScene')) return;
    const name = sceneNameInput.value.trim();
    if (!name) {
      sceneNameInput.setAttribute('aria-invalid', 'true');
      setStatus('Give the scene a name.', 'bad', 'change');
      sceneNameInput.focus();
      return;
    }
    setSceneBusy(true);
    setStatus(`Reading your lights to save ${name}…`, '', 'change');
    let result;
    try {
      result = await api.saveLightScene({ name, onlyLightsAlreadyOn: sceneOnlyOn.checked });
    } catch (_) {
      result = { success: false, code: 'FAILED', message: 'The scene could not be saved.' };
    }
    setSceneBusy(false);
    const ok = Boolean(result && result.success);
    setStatus((result && result.message) || 'The scene could not be saved.', ok ? 'ok' : 'bad', 'change');
    if (!ok) {
      if (result && (result.code === 'NAME_TAKEN' || result.code === 'BAD_NAME')) sceneNameInput.setAttribute('aria-invalid', 'true');
      sceneNameInput.focus();
      return;
    }
    closeSceneForm(false);
    await readScenes();
    const id = result.scene && result.scene.id;
    const made = id && scenesBox.querySelector(`[data-focus-key="${CSS.escape(`saved:${id}`)}"]`);
    (made || btnSceneNew).focus();
  }

  async function changeScene(scene, patch) {
    if (sceneBusy || !hasApi('updateLightScene')) return;
    setSceneBusy(true);
    let result;
    try {
      result = await api.updateLightScene({ id: scene.id, ...patch });
    } catch (_) {
      result = { success: false, code: 'FAILED', message: 'The scene could not be saved. Nothing was changed.' };
    }
    setSceneBusy(false);
    const ok = Boolean(result && result.success);
    setStatus((result && result.message) || 'Nothing was changed.', ok ? 'ok' : 'bad', 'change');
    if (ok && 'name' in patch) renaming = null;
    // Rebuild even when nothing changed, so a refused change shows the saved value.
    scenesKey = '';
    await readScenes();
    return ok;
  }

  function renameScene(scene, value) {
    const name = String(value || '').trim();
    if (!name || name === scene.name) { stopRename(scene.id); return; }
    void changeScene(scene, { name }).then(ok => {
      if (ok) {
        const again = scenesBox.querySelector(`[data-focus-key="${CSS.escape(`rename-btn:${scene.id}`)}"]`);
        if (again) again.focus();
      }
    });
  }

  function stopRename(id) {
    if (renaming !== id) return;
    renaming = null;
    renderScenes();
    const again = scenesBox.querySelector(`[data-focus-key="${CSS.escape(`rename-btn:${id}`)}"]`);
    if (again) again.focus();
  }

  // Delete asks once: the first press arms it for 5 s, the second deletes.
  function disarmDelete() {
    if (!armedDelete) return;
    clearTimeout(armedDelete.timer);
    const node = scenesBox.querySelector(`.scene-delete[data-scene-id="${CSS.escape(armedDelete.id)}"]`);
    if (node) {
      node.textContent = 'Delete';
      node.classList.remove('is-armed');
      node.setAttribute('aria-label', `Delete ${armedDelete.name}`);
    }
    // The prompt goes with the armed button.
    if (status.textContent === armedDelete.prompt) setStatus('', '', 'read');
    armedDelete = null;
  }

  async function deleteScene(scene, node) {
    if (sceneBusy || !hasApi('deleteLightScene')) return;
    if (!armedDelete || armedDelete.id !== scene.id) {
      disarmDelete();
      const prompt = `Press Confirm delete to delete ${scene.name}. Your lights are not changed.`;
      armedDelete = { id: scene.id, name: scene.name, prompt, timer: setTimeout(disarmDelete, 5000) };
      node.textContent = 'Confirm delete';
      node.classList.add('is-armed');
      node.setAttribute('aria-label', `Confirm: delete ${scene.name}`);
      setStatus(prompt, 'warn', 'change');
      return;
    }
    disarmDelete();
    setSceneBusy(true);
    let result;
    try {
      result = await api.deleteLightScene({ id: scene.id });
    } catch (_) {
      result = { success: false, code: 'FAILED', message: 'The scene could not be deleted. Nothing was changed.' };
    }
    setSceneBusy(false);
    setStatus((result && result.message) || 'Nothing was changed.', result && result.success ? 'ok' : 'bad', 'change');
    if (renaming === scene.id) renaming = null;
    await readScenes();
    (btnSceneEdit.hidden ? btnSceneNew : btnSceneEdit).focus();
  }

  btnSceneEdit.addEventListener('click', () => {
    disarmDelete();
    editing = !editing;
    renaming = null;
    renderScenes();
  });
  btnSceneNew.addEventListener('click', () => {
    if (sceneForm.hidden) openSceneForm(); else closeSceneForm(true);
  });
  btnSceneCancel.addEventListener('click', () => closeSceneForm(true));
  sceneForm.addEventListener('submit', event => { event.preventDefault(); void saveScene(); });
  sceneForm.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); closeSceneForm(true); }
  });
  sceneNameInput.addEventListener('input', () => sceneNameInput.removeAttribute('aria-invalid'));

  // ── Refresh while visible ────────────────────────────────────────────────

  function tick() {
    if (!pageVisible() || reading) return;
    void readLights();
  }

  function startLightsRefresh() {
    syncTestModeNote();
    if (timer === null) timer = setInterval(tick, M.REFRESH_MS);
    statusSource = 'read';
    void readLights();
    void readScenes();
  }

  function stopLightsRefresh() {
    if (timer !== null) clearInterval(timer);
    timer = null;
    // A read still in flight is dropped: the page is no longer shown.
    readSeq++;
    scenesSeq++;
    disarmDelete();
  }

  btnRefresh.addEventListener('click', () => {
    statusSource = 'read';
    // A fresh read replaces what the last change said.
    for (const id of rows.keys()) if (!busy.has(id)) setRowResult(id, '', '');
    void readLights();
  });
  btnSetup.addEventListener('click', () => { if (typeof openSettingsCategory === 'function') void openSettingsCategory('lighting'); });
  btnAllOn.addEventListener('click', () => sendBulk('on'));
  btnAllOff.addEventListener('click', () => sendBulk('off'));
  roomSelect.addEventListener('change', applyRoomFilter);
  document.addEventListener('visibilitychange', () => { if (pageVisible() && timer !== null) void readLights(); });
  // Devices › Smart Lights links here once lights are set up.
  $('btn-device-lights-open')?.addEventListener('click', () => {
    if (typeof handleSidebarNavigation === 'function') void handleSidebarNavigation('lights');
  });

  window.startLightsRefresh = startLightsRefresh;
  window.stopLightsRefresh = stopLightsRefresh;
})();
