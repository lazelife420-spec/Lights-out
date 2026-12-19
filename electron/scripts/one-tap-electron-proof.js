#!/usr/bin/env node
/* global state, api, document */
'use strict';
// One-tap proof (v11.8): runs the real Electron app on a fresh profile with
// the QA power lock and checks the new-user path end to end:
//   first run (three screens) -> one-tap card -> first-night rehearsal in Test
//   Mode -> Put the house to bed in Test Mode -> receipts.
// Nothing can power off (LIGHTS_OUT_QA_POWER_LOCK=1, and the run is Test
// Mode); no lights or Wi-Fi are set up, so none are touched.
//
//   node scripts/one-tap-electron-proof.js [--out DIR]
// Linux CI/containers: run under xvfb-run -a. Needs Playwright (global is fine).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PORT = 9338;
const outArg = process.argv.indexOf('--out');
const OUT = outArg > 0 ? path.resolve(process.argv[outArg + 1]) : null;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function electronBinary() {
  const dist = path.join(ROOT, 'node_modules', 'electron', 'dist');
  if (process.platform === 'win32') return path.join(dist, 'electron.exe');
  if (process.platform === 'darwin') return path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron');
  return path.join(dist, 'electron');
}

function check(cond, message) {
  if (!cond) throw new Error(`FAIL ${message}`);
  console.log(`PASS  ${message}`);
}

async function main() {
  let chromium;
  try { ({ chromium } = require('playwright')); } catch { throw new Error('Playwright is needed: npm i -g playwright (no browser download needed).'); }
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lights-out-one-tap-'));
  const env = { ...process.env, LIGHTS_OUT_SUPPRESS_TRAY: '1', LIGHTS_OUT_QA_POWER_LOCK: '1' };
  delete env.NODE_OPTIONS;
  const args = [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`, '--no-auto-start'];
  if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu', '--password-store=basic');
  const child = spawn(electronBinary(), args, { env, stdio: 'ignore' });
  let browser;
  try {
    for (let i = 0; i < 60 && !browser; i++) {
      try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); } catch { await wait(500); }
    }
    if (!browser) throw new Error('Lights Out did not open a DevTools port');
    const page = browser.contexts()[0].pages()[0];
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.waitForFunction(() => typeof state !== 'undefined' && state.settingsLoaded === true, null, { timeout: 30000 });
    const shot = async name => { if (OUT) await page.screenshot({ path: path.join(OUT, `${name}.png`) }); };
    const t0 = Date.now();

    // 1. First run: three screens.
    await page.waitForSelector('#onboarding', { state: 'visible' });
    check((await page.textContent('#onboard-step-count')).trim() === 'Step 1 of 3', 'first run says Step 1 of 3');
    await page.click('.onboard-seg[data-onboard-field="action"] [data-value="lock"]');
    await page.click('.onboard-seg[data-onboard-field="minutes"] [data-value="15"]');
    check(/this PC locks/.test(await page.textContent('#onboard-plan-sentence')), 'the plan sentence follows the choices');
    await shot('01-first-run-plan');
    await page.click('#onboard-next');
    check(await page.isDisabled('#onboard-next'), 'Finish is disabled until Test Mode or Real is chosen');
    await page.click('.onboard-mode-choice[data-run-mode="test"]');
    await shot('02-first-run-mode');
    await page.click('#onboard-next');
    await shot('03-first-run-tonight');
    await page.click('#onboard-next');
    await page.waitForSelector('#onboarding', { state: 'hidden' });
    const firstRunSeconds = (Date.now() - t0) / 1000;
    check(firstRunSeconds < 60, `first run done in ${firstRunSeconds.toFixed(1)} s of automation (well under a minute by hand)`);

    // 2. The one-tap card, from the saved Mode.
    await page.waitForSelector('#one-tap', { state: 'visible', timeout: 10000 });
    await page.waitForFunction(() => /pretends to /.test(document.getElementById('one-tap-btn-sub')?.textContent || '') && document.querySelector('.action-chip[data-action="lock"]')?.getAttribute('aria-pressed') === 'true' && document.getElementById('timer-input')?.value === '15', null, { timeout: 10000 });
    const modes = await page.evaluate(() => api.listHouseModes());
    check(modes.modes[0].action === 'lock' && modes.modes[0].minutes === 15, 'first run saved lock / 15 min on the one-tap Mode');
    check(await page.evaluate(() => state.dryRun === true), 'Test Mode is on');
    check(await page.isHidden('#custom-timer'), 'More ways to set it starts folded away');
    check(await page.isVisible('#first-night'), 'the first-night guide is showing');
    await shot('03-home');

    // 3. Rehearse: a 1-minute Test Mode run, then cancel it.
    await page.click('#first-night [data-step="rehearse"] .first-night-go');
    await page.waitForFunction(() => state.running === true, null, { timeout: 10000 });
    check(await page.evaluate(() => state.totalSeconds === 60 && state.dryRun), 'Rehearse starts a 1-minute Test Mode run');
    await shot('04-rehearsal-running');
    await page.click('#btn-stop');
    await page.waitForFunction(() => !state.running && !state.paused, null, { timeout: 10000 });
    // Cancel may ask to confirm; whichever path, the run must end.
    await wait(2500);
    await page.waitForFunction(() => !document.querySelector('#first-night [data-step="rehearse"]') && Boolean(document.querySelector('#first-night [data-step="tonight"]')), null, { timeout: 15000 });
    check(true, 'the guide moves on to tonight from the new receipt');

    // 4. Put the house to bed (Test Mode).
    await page.click('#one-tap-btn');
    await page.waitForFunction(() => state.running === true, null, { timeout: 10000 });
    check(await page.evaluate(() => state.totalSeconds === 900 && state.action === 'lock' && state.dryRun), 'one tap starts the Mode: 15 min, Lock, Test Mode');
    await shot('05-house-running');
    await page.click('#btn-stop');
    await page.waitForFunction(() => !state.running && !state.paused, null, { timeout: 10000 });
    await wait(2500);
    const receipts = await page.evaluate(() => api.listReceipts(5));
    check(receipts.length >= 2 && receipts.every(r => r.dryRun === true), 'both runs left Test Mode receipts');
    await page.waitForFunction(() => !document.querySelector('#first-night [data-step="tonight"]') && Boolean(document.querySelector('#first-night [data-step="proof"]')), null, { timeout: 15000 });
    check(true, 'the guide moves on to the receipt after one tap');
    check(!(await page.isHidden('#one-tap-proof')), 'the home screen shows the last run with a link to its receipt');
    await shot('06-home-after');
    check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  } finally {
    try { await browser?.close(); } catch { /* closing */ }
    child.kill();
    await wait(800);
    try { fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* temp */ }
  }
}

main().then(() => { console.log('one-tap proof: all checks passed'); process.exit(0); })
  .catch(error => { console.error(error.message || error); process.exit(1); });
