'use strict';
// One tap (v11.8): the Timer screen leads with "Put the house to bed", first
// run is two screens, a first-night guide follows, and the install guide
// walks the SmartScreen moment. These tests pin what each surface promises.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const repo = path.join(root, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const M = require('../renderer-one-tap.js');
const html = read('index.html');
const source = read('renderer-one-tap.js');

const mode = (over = {}) => ({
  id: 'house-quiet', name: 'Quiet Evening', lights: { kind: 'builtin', id: 'night' }, wifi: 'block', minutes: 30, action: 'sleep',
  plan: { lights: { run: true }, wifi: { run: true } }, ...over
});

test('the button runs the first whole-house Mode', () => {
  assert.equal(M.primary([]), null);
  assert.equal(M.primary(null), null);
  assert.equal(M.primary([mode(), mode({ id: 'house-b' })]).id, 'house-quiet');
});

test('each line says what one tap really does, from main\'s plan', () => {
  const real = M.parts(mode(), { sceneName: 'Night' });
  assert.deepEqual(real.map(p => [p.key, p.state]), [['pc', 'on'], ['lights', 'on'], ['wifi', 'on']]);
  assert.match(real[0].text, /In 30 min, this PC sleeps/);
  assert.match(real[1].text, /Night/);

  const test = M.parts(mode({ plan: { lights: { run: false, reason: 'Test Mode leaves the lights as they are' }, wifi: { run: false, reason: 'Test Mode keeps Wi-Fi on' } } }), { dryRun: true });
  assert.deepEqual(test.map(p => p.state), ['test', 'test', 'test']);
  assert.match(test[0].text, /would sleep/);
  assert.match(test[0].note, /nothing powers off/);

  const setup = M.parts(mode({ plan: { lights: { run: false, reason: 'smart lights are not set up' }, wifi: { run: false, reason: 'Wi-Fi Guard is off' } } }));
  assert.deepEqual(setup.slice(1).map(p => [p.state, p.fix]), [['setup', 'lights'], ['setup', 'wifi']]);

  const plain = M.parts(mode({ lights: null, wifi: 'leave', action: 'shutdown', minutes: 90 }));
  assert.match(plain[0].text, /1 h 30 min, this PC shuts down/);
  assert.deepEqual(plain.slice(1).map(p => p.state), ['off', 'off']);
});

test('the button\'s line names the mode, the time and Test Mode', () => {
  const now = new Date(2026, 11, 8, 22, 0);
  const fmt = d => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  assert.equal(M.buttonSub(mode(), { now, formatClock: fmt }), 'Quiet Evening · PC sleeps at 22:30');
  assert.equal(M.buttonSub(mode({ action: 'shutdown' }), { now, formatClock: fmt }), 'Quiet Evening · PC shuts down at 22:30');
  assert.equal(M.buttonSub(mode(), { now, formatClock: fmt, dryRun: true }), 'Quiet Evening · pretends to sleep at 22:30');
});

test('the proof line shows only a finished run', () => {
  const now = new Date(2026, 11, 8, 8, 0);
  const fmt = d => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  assert.equal(M.proofLine(null), null);
  assert.equal(M.proofLine({ result: 'running', startedAt: now.toISOString() }), null);
  const last = M.proofLine({ result: 'completed', endedAt: new Date(2026, 11, 7, 23, 42).toISOString() }, { now, formatClock: fmt });
  assert.equal(last, 'Last run finished last night at 23:42. See the receipt');
  assert.match(M.proofLine({ result: 'dry_run_completed', endedAt: new Date(2026, 11, 8, 7, 0).toISOString() }, { now, formatClock: fmt }), /^Last test finished today at /);
});

test('the notice after a tap is short and repeats only real failures', () => {
  assert.equal(M.startToast({ success: true, dryRun: true, steps: { wifi: { status: 'skipped', reason: 'Wi-Fi Guard is off' } } }, mode()), 'Test run started. Nothing will power off.');
  assert.equal(M.startToast({ success: true, dryRun: false, steps: { lights: { status: 'failed', reason: 'the lights did not confirm' }, wifi: { status: 'pending' } } }, mode()),
    'The house is winding down. This PC sleeps in 30 min; cancel any time. Lights: the lights did not confirm. Wi-Fi paused until the timer ends.');
  assert.equal(M.startToast({ success: false, message: 'A Lights Out run is already active.' }), 'A Lights Out run is already active.');
});

test('the goodnight pre-check names only what the card could not know', () => {
  const real = M.parts(mode(), { sceneName: 'Night' });
  const wiz = (...reach) => ({ success: true, ready: true, provider: 'wiz', lights: reach.map((r, i) => ({ id: String(i), reachable: r })) });
  assert.deepEqual(M.preCheck(real, wiz(true, true)), { ok: true, heads: [], line: null });
  assert.equal(M.preCheck(real, null).ok, true, 'a slow or failed read says nothing');
  assert.equal(M.preCheck(real, wiz(true, false, false)).line, 'Heads up: 2 of 3 lights did not answer just now.');
  assert.equal(M.preCheck(real, wiz(false)).line, 'Heads up: your light did not answer just now.');
  assert.equal(M.preCheck(real, wiz(false, false)).line, 'Heads up: none of your 2 lights answered just now.');
  assert.equal(M.preCheck(real, { success: false, ready: true, provider: 'hue' }).line, 'Heads up: your Hue Bridge did not answer just now.');
  assert.equal(M.preCheck(real, { success: true, ready: true, provider: 'http', lights: [{ reachable: false }] }).ok, true, 'a webhook cannot report, so it is not flagged');
  const test = M.parts(mode({ plan: { lights: { run: false, reason: 'Test Mode' }, wifi: { run: false, reason: 'Test Mode' } } }), { dryRun: true });
  assert.equal(M.preCheck(test, wiz(false)).ok, true, 'Test Mode never flags lights');
  const unset = M.parts(mode({ plan: { lights: { run: false, reason: 'not set up' }, wifi: { run: false, reason: 'off' } } }));
  assert.equal(M.preCheck(unset, null).ok, true, 'steps the card shows as not set up are not repeated');
});

test('the pre-check reads lights only on a real run, never changes them, and never blocks long', () => {
  const fn = source.slice(source.indexOf('async function goodnightCheck'), source.indexOf('function chime'));
  assert.match(fn, /lightsOn && !dryRun\(\) && typeof api\.listLights === 'function'/);
  assert.match(fn, /Promise\.race/);
  assert.match(source, /const PRECHECK_MS = 2500;/);
  assert.doesNotMatch(fn, /setLights|applyLightScene|startHouseMode/);
  const start = source.slice(source.indexOf('async function start()'), source.indexOf('async function pickPrimary'));
  assert.ok(start.indexOf('goodnightCheck(') < start.indexOf('api.startHouseMode('), 'the check runs before the start');
  assert.match(source, /if \(ok\) SoundSystem\.playStart\(\); else SoundSystem\.playWarning\(\);/);
});

test('the first-night guide ticks from real state; optional steps never block', () => {
  const none = M.firstNightSteps({ dryRun: true });
  assert.deepEqual(none.map(s => s.id), ['rehearse', 'lights', 'tonight', 'proof'], 'router control is not part of setup until it is proven');
  assert.equal(none[0].go, 'rehearse');
  assert.equal(M.guideDone(none), false);
  const real = M.firstNightSteps({ dryRun: false });
  assert.equal(real[0].go, undefined, 'no 1-minute rehearsal is offered in Real mode');
  const done = M.firstNightSteps({ dryRun: true, hasFinishedRun: true, oneTapUsed: true, proofSeen: true });
  assert.equal(M.guideDone(done), true);
});

test('the rehearsal only ever starts in Test Mode', () => {
  assert.match(source, /where === 'rehearse'\) \{\s*if \(!dryRun\(\)\) return;/);
});

test('it starts only through main\'s house-mode path and writes no markup from data', () => {
  const calls = [...source.matchAll(/\bapi\.(\w+)\(/g)].map(m => m[1]);
  assert.deepEqual([...new Set(calls)].sort(), ['listHouseModes', 'listLightScenes', 'listLights', 'listReceipts', 'saveHouseModes', 'startHouseMode']);
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|outerHTML/);
});

test('the Timer card is one plan: what runs, how it ends, one Start, then tonight\'s extras', () => {
  const card = html.slice(html.indexOf('id="ns-hero-card"'), html.indexOf('<!-- Session console'));
  const order = ['id="one-tap-pick"', 'id="action-chips-row"', 'id="one-tap"', 'id="one-tap-btn"', 'id="ns-play-btn"', 'id="first-night"', 'id="overnight-stay"', 'id="btn-after-video"', 'id="custom-timer-toggle"', 'id="custom-timer"', 'id="setup-controls"', 'id="sch-once"', 'id="btn-ritual"', 'id="plan-last"'];
  let at = -1;
  for (const id of order) {
    const next = card.indexOf(id);
    assert.ok(next > at, `${id} is in order`);
    at = next;
  }
  assert.match(card, />Put the house to bed</);
  // Never two Starts: the page shows the one that fits the plan.
  assert.match(source, /\$\('one-tap-btn'\)\.hidden = !mode;\s*\$\('ns-play-btn'\)\.hidden = Boolean\(mode\);/);
  // One set of time presets (the dial's keys), one video button.
  assert.doesNotMatch(card, /plan-quick-start|class="chip" data-min/);
  assert.equal((card.match(/>When my video ends </g) || []).length, 1);
});

test('Start sends the time and ending on screen, and says what they are', () => {
  assert.match(source, /const plan = \{ seconds: planSeconds\(\), action: planAction\(\) \};/);
  assert.match(source, /api\.startHouseMode\(mode\.id, plan\)/);
  const formatClock = () => '11:00 PM';
  assert.equal(M.buttonSub({ name: 'Quiet Evening', minutes: 60, action: 'shutdown' }, { formatClock }), 'Quiet Evening · PC shuts down at 11:00 PM');
  assert.equal(M.buttonSub({ minutes: 60, action: 'sleep' }, { formatClock }), 'PC sleeps at 11:00 PM');
  assert.equal(M.buttonSub({ minutes: 60, action: 'none' }, { formatClock }), 'Ends at 11:00 PM, PC stays on');
  assert.equal(M.buttonSub({ minutes: 60, action: 'sleep' }, { formatClock, dryRun: true }), 'Pretends to sleep at 11:00 PM');
});

test('the first-night step names the button that is on screen', () => {
  const title = house => M.firstNightSteps({ dryRun: true, house }).find(s => s.id === 'tonight').title;
  assert.match(title(true), /Put the house to bed/);
  assert.match(title(false), /Start test run/);
  assert.match(M.firstNightSteps({ dryRun: false, house: false }).find(s => s.id === 'tonight').title, /Start timer/);
});

test('it ships: loaded after the house modes, packaged, linted', () => {
  assert.ok(html.indexOf('src="renderer-one-tap.js"') > html.indexOf('src="renderer-house-modes.js"'));
  assert.ok(html.indexOf('src="renderer-one-tap.js"') < html.indexOf('src="renderer-hero.js"'));
  assert.match(html, /href="one-tap.css"/);
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.build.files.includes('renderer-one-tap.js'));
  assert.ok(pkg.build.files.includes('one-tap.css'));
  assert.match(read('eslint.config.js'), /'renderer-one-tap\.js'/);
  assert.match(read('one-tap.css'), /prefers-reduced-motion/);
});

test('first run is three screens, asks Test Mode or Real explicitly, and ends on tonight', () => {
  const onb = html.slice(html.indexOf('id="onboarding"'), html.indexOf('<!-- Main Cockpit Container -->'));
  assert.equal((onb.match(/class="onboarding-step-dot/g) || []).length, 3);
  assert.equal((onb.match(/class="onboarding-panel/g) || []).length, 3);
  assert.match(onb, /data-run-mode="test" aria-pressed="false"/);
  assert.match(onb, /data-run-mode="real" aria-pressed="false"/);
  assert.match(onb, /Step 1 of 3/);
  // No bedtime-only wording and no reminder/app-closing/finale questions.
  assert.doesNotMatch(onb, /bedtime|What distracts you|Pick a Last Light finale|onboard-custom-bed/i);
  const js = read('renderer-onboarding-updater.js');
  assert.match(js, /els\.onboardNext\.disabled = !onboardStepReady\(\);/);
  assert.match(js, /if \(!onboardStepReady\(\)\) return;/, 'and the button cannot be forced past it');
});

test('the install guide walks the SmartScreen moment honestly', () => {
  const page = fs.readFileSync(path.join(repo, 'docs', 'install.html'), 'utf8');
  for (const must of ['Get-FileHash', 'SHA256SUMS.txt', 'More info', 'Run anyway', 'Unknown publisher', 'No administrator prompt', 'ssh-keygen -Y verify', 'Stop if anything else shows up']) {
    assert.ok(page.includes(must), must);
  }
  // Illustrations are labelled, and the page never pushes buying trust.
  assert.match(page, /content: 'Illustration'/);
  assert.doesNotMatch(page, /buy a certificate to|purchase a certificate/i);
  // The per-user claim matches the installer.
  assert.match(fs.readFileSync(path.join(root, 'scripts', 'windows-installer.nsi'), 'utf8'), /RequestExecutionLevel user/);
  // Linked from the download section, the trust page and the sitemap.
  assert.match(fs.readFileSync(path.join(repo, 'docs', 'index.html'), 'utf8'), /href="install.html"/);
  assert.match(fs.readFileSync(path.join(repo, 'docs', 'trust.html'), 'utf8'), /href="install.html"/);
  assert.match(fs.readFileSync(path.join(repo, 'docs', 'sitemap.xml'), 'utf8'), /lights-out\/install\.html/);
});

test('the phone Timer page leads with one tap and states its scope', () => {
  const phone = path.join(repo, 'companion-android', 'app', 'src', 'main', 'assets', 'phone');
  const pHtml = fs.readFileSync(path.join(phone, 'index.html'), 'utf8');
  const pJs = fs.readFileSync(path.join(phone, 'phone.js'), 'utf8');
  assert.ok(pHtml.indexOf('id="one-tap"') < pHtml.indexOf('class="timer-panel"'));
  assert.match(pHtml, /never switches off this phone or a PC/);
  // It reuses the existing Quick lights and Start buttons; no new native action.
  assert.match(pJs, /warm\.click\(\)/);
  assert.match(pJs, /\$\('start'\)\.click\(\)/);
});
