'use strict';

// The Lights page (docs/LIGHT_CONTROL_V1.md, step 2).
//
// - LightsPanelModel (renderer-lights.js) is pure and runs here directly:
//   state lines never claim an unread state, controls follow what a light can
//   do now, bulk actions skip a webhook a run holds, and every change a
//   control sends is one main accepts.
// - applyMainPanelVisibility (renderer.js) runs in a vm sandbox: the live
//   read starts only for the Lights page and stops for every other page.
// - A few structural checks cover the claims that are structural: the page
//   writes names with textContent only, sends only IDs and a change, and
//   never reaches for a timer, power, Wi-Fi or settings API.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const M = require('../renderer-lights.js');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const pageSource = read('renderer-lights.js');
const rendererSource = read('renderer.js');
const html = read('index.html');

function wiz(overrides = {}) {
  return {
    id: '127.0.0.21', provider: 'wiz', name: 'Bedside', room: 'Bedroom', reachable: true, stateKnown: true,
    on: true, level: 40, white: 2700, color: null, scene: null, canColor: true, canWhite: true, canScene: true,
    readOnly: false, ...overrides
  };
}
const webhook = (readOnly = false) => ({
  id: 'webhook', provider: 'http', name: 'Webhook light', room: '', reachable: false, stateKnown: false,
  on: null, level: null, white: null, color: null, scene: null, canColor: null, canWhite: true, canScene: false, readOnly
});

// ── State lines ─────────────────────────────────────────────────────────────

test('state line: on with level and warmth, scene by name, colour, off', () => {
  assert.equal(M.stateText(wiz()), 'On · 40% · 2700 K');
  assert.equal(M.stateText(wiz({ white: null, scene: 16 })), 'On · 40% · Relax');
  assert.equal(M.stateText(wiz({ white: null, color: '#ff0000' })), 'On · 40% · Colour');
  assert.equal(M.stateText(wiz({ on: false })), 'Off');
});

test('state line never claims a state that was not read', () => {
  assert.equal(M.stateText(wiz({ reachable: false, stateKnown: false, on: null })), 'Not answering');
  assert.equal(M.stateText(wiz({ stateKnown: false, on: null })), 'State unknown');
  assert.equal(M.stateText(webhook()), 'State unknown: the webhook cannot report it');
  assert.equal(M.stateText(webhook(true)), 'A run is using it');
  // A WiZ reply with no level still says On, never a made-up level.
  assert.equal(M.stateText(wiz({ level: null, white: null })), 'On');
});

test('state tone: on, off, not answering, unknown', () => {
  assert.equal(M.stateTone(wiz()), 'on');
  assert.equal(M.stateTone(wiz({ on: false })), 'off');
  assert.equal(M.stateTone(wiz({ reachable: false, stateKnown: false })), 'bad');
  assert.equal(M.stateTone(webhook()), 'unknown');
});

test('WiZ scenes: 28 built-in scenes with IDs 1 to 28, each named once', () => {
  assert.equal(M.WIZ_SCENES.length, 28);
  assert.deepEqual(M.WIZ_SCENES.map(scene => scene.id), Array.from({ length: 28 }, (_, i) => i + 1));
  assert.equal(new Set(M.WIZ_SCENES.map(scene => scene.name)).size, 28);
  assert.equal(M.sceneName(14), 'Night light');
  assert.equal(M.sceneName(99), '');
});

// ── Controls ────────────────────────────────────────────────────────────────

test('controls: a light that is on can be switched and adjusted', () => {
  const c = M.controlsFor(wiz());
  assert.equal(c.power, 'switch');
  assert.equal(c.powerEnabled, true);
  assert.equal(c.lookEnabled, true);
  assert.equal(c.hint, '');
});

test('controls: a light that is off takes On first; level and look wait', () => {
  const c = M.controlsFor(wiz({ on: false }));
  assert.equal(c.powerEnabled, true);
  assert.equal(c.lookEnabled, false);
  assert.match(c.hint, /Switch it on/);
});

test('controls: a light that is not answering can only be read again', () => {
  const c = M.controlsFor(wiz({ reachable: false, stateKnown: false, on: null }));
  assert.equal(c.powerEnabled, false);
  assert.equal(c.lookEnabled, false);
  assert.match(c.hint, /Not answering/);
  assert.deepEqual([c.level, c.white, c.color, c.scene], [false, false, false, false], 'no made-up level or look');
});

test('controls: colour only for a known colour bulb, warmth unless known not to take it', () => {
  assert.equal(M.controlsFor(wiz({ canColor: null })).color, false);
  assert.equal(M.controlsFor(wiz({ canColor: false })).color, false);
  assert.equal(M.controlsFor(wiz({ canColor: true })).color, true);
  assert.equal(M.controlsFor(wiz({ canWhite: null })).white, true);
  assert.equal(M.controlsFor(wiz({ canWhite: false })).white, false);
  assert.equal(M.controlsFor(wiz({ provider: 'hue', canScene: false })).scene, false);
});

test('controls: the webhook gets On and Off, and is read-only while a run holds it', () => {
  const free = M.controlsFor(webhook());
  assert.equal(free.power, 'buttons');
  assert.equal(free.powerEnabled, true);
  assert.equal(free.color, false);
  assert.equal(free.scene, false);
  assert.match(free.hint, /sent with On/);
  const held = M.controlsFor(webhook(true));
  assert.equal(held.powerEnabled, false);
  assert.equal(held.lookEnabled, false);
  assert.match(held.hint, /run is using the webhook/);
});

// ── Bulk and rooms ──────────────────────────────────────────────────────────

test('room filter and bulk IDs: only the lights shown, never a webhook a run holds', () => {
  const lights = [wiz(), wiz({ id: '127.0.0.22', room: 'Office' }), wiz({ id: '127.0.0.23', room: 'Bedroom', reachable: false })];
  assert.deepEqual(M.bulkIds(lights, ''), ['127.0.0.21', '127.0.0.22', '127.0.0.23']);
  assert.deepEqual(M.bulkIds(lights, 'Bedroom'), ['127.0.0.21', '127.0.0.23']);
  assert.deepEqual(M.bulkIds(lights, 'Kitchen'), []);
  assert.deepEqual(M.bulkIds([webhook(true)], ''), []);
  assert.deepEqual(M.bulkIds([webhook(false)], ''), ['webhook']);
  assert.deepEqual(M.filterByRoom(null, ''), []);
});

// ── Changes and results ─────────────────────────────────────────────────────

test('changes are ones main accepts: one look at a time, clamped values', () => {
  assert.deepEqual(M.changeFor('on'), { on: true });
  assert.deepEqual(M.changeFor('off'), { on: false });
  assert.deepEqual(M.changeFor('level', '5'), { level: 10 });
  assert.deepEqual(M.changeFor('level', '150'), { level: 100 });
  assert.deepEqual(M.changeFor('white', '1000'), { white: 2200 });
  assert.deepEqual(M.changeFor('white', '9000'), { white: 6500 });
  assert.deepEqual(M.changeFor('color', '#FFAA00'), { color: '#ffaa00' });
  assert.deepEqual(M.changeFor('scene', '16'), { scene: 16 });
  assert.equal(M.changeFor('nonsense'), null);
});

test('the webhook switches on with its level and warmth; an empty warmth is left out', () => {
  assert.deepEqual(M.changeFor('webhook-on', null, { level: '35', white: '2700' }), { on: true, level: 35, white: 2700 });
  assert.deepEqual(M.changeFor('webhook-on', null, { level: '35', white: '' }), { on: true, level: 35 });
  assert.deepEqual(M.changeFor('webhook-on', null, { level: 'x' }), { on: true, level: 100 });
});

test('changes match lightControl.validateRequest', () => {
  const lightControl = require('../lightControl.js');
  for (const change of [M.changeFor('on'), M.changeFor('off'), M.changeFor('level', '40'), M.changeFor('white', '2700'),
    M.changeFor('color', '#ff8800'), M.changeFor('scene', '14'), M.changeFor('webhook-on', null, { level: '40', white: '3000' })]) {
    assert.equal(lightControl.validateRequest({ ids: ['127.0.0.21'], change }).success, true, JSON.stringify(change));
  }
});

test('result tone and per-light lines follow the acknowledgements', () => {
  assert.equal(M.resultTone({ success: true, code: 'OK' }), 'ok');
  assert.equal(M.resultTone({ success: false, code: 'PARTIAL' }), 'warn');
  assert.equal(M.resultTone({ success: false, code: 'SKIPPED' }), 'warn');
  assert.equal(M.resultTone({ success: false, code: 'FAILED' }), 'bad');
  assert.equal(M.resultTone({ success: false, code: 'UNKNOWN_LIGHT' }), 'bad');
  assert.equal(M.resultTone(null), 'bad');

  assert.equal(M.itemText({ id: 'a', ok: true }), 'Confirmed.');
  assert.match(M.itemText({ id: 'a', ok: true }, ['a']), /now yours; the current run will leave it alone/);
  assert.doesNotMatch(M.itemText({ id: 'a', ok: false, code: 'NO_ANSWER' }, ['a']), /now yours/);
  assert.match(M.itemText({ id: 'a', ok: false, code: 'NO_ANSWER' }), /Did not confirm/);
  assert.match(M.itemText({ id: 'a', ok: false, skipped: 'off', code: 'OFF' }), /left off/);
  assert.match(M.itemText({ id: 'webhook', ok: false, skipped: 'unknown' }), /state is unknown/);
  assert.match(M.itemText({ id: 'a', ok: false, code: 'UNSUPPORTED' }), /cannot do that/);
  assert.equal(M.itemTone({ ok: true }), 'ok');
  assert.equal(M.itemTone({ ok: false, skipped: 'off' }), 'warn');
  assert.equal(M.itemTone({ ok: false }), 'bad');
});

test('scenes: Night and Dim are not offered for the webhook; a scene from other lights cannot be applied', () => {
  const night = { id: 'night', name: 'Night', onlyLightsAlreadyOn: true };
  const bright = { id: 'bright', name: 'Bright', onlyLightsAlreadyOn: false };
  assert.equal(M.builtInSceneState(night, 'wiz').enabled, true);
  assert.equal(M.builtInSceneState(night, 'hue').enabled, true);
  assert.equal(M.builtInSceneState(night, 'http').enabled, false);
  assert.match(M.builtInSceneState(night, 'http').hint, /cannot report whether its light is on/);
  assert.equal(M.builtInSceneState(bright, 'http').enabled, true);
  assert.equal(M.savedSceneState({ provider: 'wiz', matchesProvider: true }).enabled, true);
  const other = M.savedSceneState({ provider: 'wiz', matchesProvider: false });
  assert.equal(other.enabled, false);
  assert.match(other.hint, /Saved from your WiZ lights/);
  assert.equal(M.savedSceneMeta({ lightCount: 1 }), '1 light');
  assert.equal(M.savedSceneMeta({ lightCount: 3, onlyLightsAlreadyOn: true }), '3 lights · only lights already on');
});

test('scenes: Save current is offered unless the lights are the webhook or there are 16 scenes', () => {
  assert.deepEqual(M.saveSceneState('wiz', 0, 16), { enabled: true, hint: '' });
  assert.equal(M.saveSceneState('hue', 15, 16).enabled, true);
  assert.equal(M.saveSceneState('wiz', 16, 16).enabled, false);
  assert.match(M.saveSceneState('wiz', 16, 16).hint, /Delete one to save another/);
  assert.equal(M.saveSceneState('http', 0, 16).enabled, false);
  assert.equal(M.resultTone({ success: false, code: 'NOTHING_TO_CHANGE' }), 'warn');
});

test('setup message links to Settings only when Settings can fix it', () => {
  assert.equal(M.setupMessage({ code: 'NOT_SET_UP', message: 'x' }).link, true);
  assert.equal(M.setupMessage({ code: 'NOT_VERIFIED', message: 'x' }).link, true);
  assert.equal(M.setupMessage({ code: 'NOT_PRIMARY_WINDOW', message: 'x' }).link, false);
  assert.equal(M.setupMessage({ code: 'PREVIEW', message: 'x' }).link, false);
  assert.equal(M.setupMessage(null).text, 'Lights could not be read.');
});

// ── Live read only while the page is shown ──────────────────────────────────

function extractFunction(source, name) {
  const header = source.match(new RegExp(`(?:async\\s+)?function ${name}\\s*\\(`));
  if (!header) throw new Error(`function ${name} not found`);
  const start = header.index;
  // Skip the parameter list (it may hold a destructuring `{`).
  let i = start + header[0].length;
  let parens = 1;
  while (parens > 0 && i < source.length) {
    if (source[i] === '(') parens++;
    else if (source[i] === ')') parens--;
    i++;
  }
  i = source.indexOf('{', i);
  let depth = 1;
  i++;
  while (depth > 0 && i < source.length) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    i++;
  }
  return source.slice(start, i);
}

test('applyMainPanelVisibility starts the live read only for Lights and stops it for every other page', () => {
  const calls = [];
  const panel = () => ({ style: { display: 'none' } });
  const context = vm.createContext({
    document: { body: { dataset: {} } },
    els: { panelLib: panel(), panelModes: panel(), panelSch: panel(), panelDevices: panel(), panelLights: panel(), panelStats: panel(), panelSet: panel() },
    startLightsRefresh: () => calls.push('start'),
    stopLightsRefresh: () => calls.push('stop')
  });
  vm.runInContext(extractFunction(rendererSource, 'applyMainPanelVisibility'), context);
  context.applyMainPanelVisibility('lights');
  assert.deepEqual(calls, ['start']);
  assert.equal(context.els.panelLights.style.display, '');
  assert.equal(context.els.panelLib.style.display, 'none');
  for (const other of ['lib', 'modes', 'sch', 'devices', 'stats', 'set']) {
    calls.length = 0;
    context.applyMainPanelVisibility(other);
    assert.deepEqual(calls, ['stop'], other);
    assert.equal(context.els.panelLights.style.display, 'none', other);
  }
});

test('the Lights tab navigates, persists like the other pages and names itself on Back', () => {
  const router = extractFunction(rendererSource, 'handleSidebarNavigation');
  assert.match(router, /if \(tab === 'lights'\) \{\s*\/\/[^\n]*\n\s*applyMainPanelVisibility\('lights'\);\s*handled = true;/);
  assert.match(router, /\['lib', 'lights', 'modes', 'sch', 'devices', 'stats'\]\.includes\(tab\)/);
  assert.match(rendererSource, /NS_TAB_DISPLAY_NAME = \{[^}]*lights: 'Lights'/);
});

// ── Structure: the page's boundaries ────────────────────────────────────────

test('the page writes names and rooms as text, never as markup', () => {
  assert.doesNotMatch(pageSource, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});

test('the page reaches main only through the light and scene calls, with IDs, a change or a scene reference', () => {
  const apiCalls = [...pageSource.matchAll(/\bapi\.([A-Za-z]+)/g)].map(m => m[1]);
  assert.deepEqual([...new Set(apiCalls)].sort(), ['applyLightScene', 'deleteLightScene', 'listLightScenes', 'listLights',
    'saveLightScene', 'setLights', 'updateLightScene']);
  assert.match(pageSource, /api\.setLights\(\{ ids, change \}\)/);
  assert.match(pageSource, /api\.applyLightScene\(ref\)/);
  assert.match(pageSource, /void applyScene\(\{ kind: kind === 'builtin' \? 'builtin' : 'saved', id: scene\.id \}, scene\.name\)/);
  assert.match(pageSource, /api\.saveLightScene\(\{ name, onlyLightsAlreadyOn: sceneOnlyOn\.checked \}\)/);
  assert.match(pageSource, /api\.deleteLightScene\(\{ id: scene\.id \}\)/);
  // No timer, power, Wi-Fi or settings call, and no window.electronAPI detour.
  assert.doesNotMatch(pageSource, /electronAPI|startTimer|cancelTimer|saveAppSettings|wifiGuard|powerAction/i);
});

test('scenes: delete asks twice, the form closes on Escape, and the list is read only when the page opens', () => {
  assert.match(pageSource, /if \(!armedDelete \|\| armedDelete\.id !== scene\.id\) \{/);
  assert.match(pageSource, /setTimeout\(disarmDelete, 5000\)/);
  assert.match(pageSource, /sceneForm\.addEventListener\('keydown', event => \{\s*if \(event\.key === 'Escape'\)/);
  assert.match(pageSource, /void readLights\(\);\s*void readScenes\(\);\s*\}/);
  assert.doesNotMatch(extractFunction(pageSource, 'tick'), /readScenes/, 'the 5 s poll never re-reads the scene list');
  assert.match(html, /<section class="lights-scenes" id="lights-scenes" hidden aria-labelledby="lights-scenes-title">/);
  assert.match(html, /<input type="text" id="lights-scene-name" maxlength="60"/);
  assert.match(html, /id="lights-scene-list" aria-label="Edit your scenes" hidden><\/ul>/, 'rename and delete stay behind Edit scenes');
  assert.match(pageSource, /if \(status\.textContent === armedDelete\.prompt\) setStatus\('', '', 'read'\);/, 'the delete prompt goes when the arm expires');
});

test('the page polls only while visible and stops on hide', () => {
  assert.match(pageSource, /const pageVisible = \(\) => panel\.style\.display !== 'none' && !document\.hidden/);
  assert.match(pageSource, /function tick\(\) \{\s*if \(!pageVisible\(\) \|\| reading\) return;/);
  assert.match(pageSource, /function stopLightsRefresh\(\) \{\s*if \(timer !== null\) clearInterval\(timer\);\s*timer = null;/);
  assert.equal(M.REFRESH_MS, 5000);
});

test('markup: Lights follows Tonight in the navigation; the page, script and styles ship', () => {
  const lib = html.indexOf('id="nav-lib"');
  const lights = html.indexOf('id="nav-lights"');
  const modes = html.indexOf('id="nav-modes"');
  assert.ok(lib > 0 && lib < lights && lights < modes, 'nav-lights sits between Tonight and Night Modes');
  assert.match(html, /<section class="ns-main-panel lights-page" id="ns-panel-lights" style="display:none"/);
  assert.ok(html.indexOf('<script src="renderer.js"></script>') < html.indexOf('<script src="renderer-lights.js"></script>'));
  assert.match(html, /<link rel="stylesheet" href="lights-panel\.css">/);
  assert.match(html, /id="lights-testmode-note" hidden>Test Mode is on\. It governs runs only, so changes here still switch your real lights\./);
  const pkg = JSON.parse(read('package.json'));
  for (const file of ['renderer-lights.js', 'lights-panel.css', 'lightControl.js', 'lightScenes.js']) assert.ok(pkg.build.files.includes(file), file);
});

test('Devices links to the page once lights are verified', () => {
  assert.match(html, /<button type="button" class="device-link" id="btn-device-lights-open" hidden>Open lights/);
  assert.match(rendererSource, /lightsOpen\.hidden = !\(lights\?\.enabled && lights\.verifiedConfigKey && \['wiz', 'hue', 'http'\]\.includes\(lights\.provider\)\)/);
  assert.match(pageSource, /\$\('btn-device-lights-open'\)\?\.addEventListener\('click', \(\) => \{\s*if \(typeof handleSidebarNavigation === 'function'\) void handleSidebarNavigation\('lights'\);/);
});
