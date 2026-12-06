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
  //   only be read again.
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

  // 'ok' | 'warn' | 'bad' for a set-lights result.
  function resultTone(result) {
    if (!result) return 'bad';
    if (result.success) return 'ok';
    return result.code === 'PARTIAL' || result.code === 'SKIPPED' ? 'warn' : 'bad';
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
      text += ' This light is now yours; tonight\'s run will leave it alone.';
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

  // Why the page cannot list lights, and whether Settings › Lighting fixes it.
  function setupMessage(result) {
    if (!result) return { text: 'Lights could not be read.', link: false };
    const link = result.code === 'NOT_SET_UP' || result.code === 'NOT_VERIFIED';
    return { text: result.message || 'Lights could not be read.', link };
  }

  return Object.freeze({
    REFRESH_MS, LEVEL_RANGE, WHITE_RANGE, WIZ_SCENES,
    sceneName, stateText, stateTone, controlsFor, filterByRoom, bulkIds,
    resultTone, itemText, itemTone, changeFor, setupMessage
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
      if (!seen.has(id)) { row.li.remove(); rows.delete(id); }
    }
    // Keep the list in the order main reports it.
    for (const light of result.lights || []) list.appendChild(rows.get(light.id).li);
    applyRoomFilter();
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
    const anyBusy = ids.some(id => busy.has(id));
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

  function setRowResult(id, text, tone) {
    const row = rows.get(id);
    if (!row) return;
    row.refs.result.textContent = text;
    row.refs.result.dataset.tone = tone || '';
    row.refs.result.hidden = !text;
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
  }

  function stopLightsRefresh() {
    if (timer !== null) clearInterval(timer);
    timer = null;
    // A read still in flight is dropped: the page is no longer shown.
    readSeq++;
  }

  btnRefresh.addEventListener('click', () => { statusSource = 'read'; void readLights(); });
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
