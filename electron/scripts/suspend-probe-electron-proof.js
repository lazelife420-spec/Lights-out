'use strict';

// Pre-start Sleep/Hibernate probe proof in the real Electron app (main process,
// preload, IPC, WindowsSuspend.exe --probe, and Tonight UI), not browser preview.
//
// Safety: isolated throwaway profile (--user-data-dir), QA power lock, Test Mode
// seeded on, tray suppressed, no LAN features, input events ignored. Verifies
// zero real Windows power actions.
//
// Usage: node scripts/suspend-probe-electron-proof.js [--source] [--out <dir>]

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const WebSocket = require('ws');

const source = process.argv.includes('--source');
const outIndex = process.argv.indexOf('--out');
const outDir = outIndex > 0 ? path.resolve(process.argv[outIndex + 1]) : null;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const THEMES = ['midnight', 'carbon', 'aurora', 'ember', 'tide', 'dawn'];

function executable() {
  if (source) return require('electron');
  return require('./packaged-artifact-resolver').requirePackagedArtifact().executable;
}

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function until(check, message, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await wait(100);
  }
  throw new Error(message);
}

async function main() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-suspend-probe-'));
  const settingsFile = path.join(userData, 'settings.json');
  fs.writeFileSync(settingsFile, JSON.stringify({
    app: { dryRun: true, onboarded: true, sound: 'Off', action: 'shutdown', durationSeconds: 28 * 60 },
    companion: { enabled: false },
    family: { enabled: false },
    remoteControl: { enabled: false, mode: 'off' },
    smartLights: { enabled: false },
    wifiGuard: { enabled: false },
    contentBlocker: { enabled: false }
  }, null, 2));

  const port = await freePort();
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userData}`,
    '--no-auto-start',
    '--desktop-ux-proof',
    '--disable-features=CalculateNativeWinOcclusion'
  ];
  if (source) args.unshift(path.resolve(__dirname, '..'));
  const env = {
    ...process.env,
    LIGHTS_OUT_SUPPRESS_TRAY: '1',
    LIGHTS_OUT_QA_POWER_LOCK: '1',
    LIGHTS_OUT_DESKTOP_UX_GATE: '1'
  };
  if (env.LIGHTS_OUT_QA_POWER_LOCK !== '1') throw new Error('refusing to run without the QA power lock');

  const exe = executable();
  const child = spawn(exe, args, { windowsHide: true, stdio: 'ignore', env });
  const results = { executable: exe, userData, checks: [], themes: [] };
  const pass = name => { results.checks.push(name); console.log(`  PASS  ${name}`); };
  let ws;
  let send;

  try {
    let page;
    await until(async () => {
      try {
        page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(item => item.type === 'page');
        return Boolean(page);
      } catch {
        return false;
      }
    }, 'Lights Out page did not become ready');

    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    let id = 0;
    const pending = new Map();
    ws.on('message', data => {
      const message = JSON.parse(data);
      const item = pending.get(message.id);
      if (!item) return;
      pending.delete(message.id);
      if (message.error) item.reject(new Error(message.error.message));
      else item.resolve(message.result);
    });
    send = (method, params = {}) => new Promise((resolve, reject) => {
      const requestId = ++id;
      pending.set(requestId, { resolve, reject });
      ws.send(JSON.stringify({ id: requestId, method, params }));
    });
    const evaluate = async expression => {
      const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (response.exceptionDetails) {
        throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      }
      return response.result?.value;
    };

    await send('Runtime.enable');
    await send('Input.setIgnoreInputEvents', { ignore: true });
    await until(() => evaluate(`typeof api !== 'undefined' && state.settingsLoaded === true && state.suspendCapabilities?.known === true`),
      'Settings and suspend probe did not load');

    // 1. IPC returns known probe capabilities with hibernate: false on this host.
    const caps = await evaluate(`api.getSuspendCapabilities()`);
    assert.equal(caps.ok, true);
    assert.equal(caps.known, true);
    assert.equal(typeof caps.capabilities.sleep, 'boolean');
    assert.equal(caps.capabilities.hibernate, false, 'expected hibernate: false on this host');
    results.capabilities = caps;
    pass('getSuspendCapabilities() returns known: true with hibernate: false');

    // 2. Shutdown hides the warning; Hibernate surfaces #plan-suspend-warning visibly.
    const shutdownState = await evaluate(`(() => {
      const el = document.getElementById('plan-suspend-warning');
      return { hidden: el.hidden, text: el.textContent };
    })()`);
    assert.equal(shutdownState.hidden, true);
    assert.equal(shutdownState.text, '');

    await evaluate(`document.querySelector('#action-chips-row [data-action="hibernate"]').click()`);
    const hibernateWarn = await evaluate(`(() => {
      const el = document.getElementById('plan-suspend-warning');
      const play = document.getElementById('ns-play-btn');
      const rect = el.getBoundingClientRect();
      return {
        action: state.action,
        hidden: el.hidden,
        text: el.textContent,
        height: rect.height,
        playDisabled: play.disabled
      };
    })()`);
    assert.equal(hibernateWarn.action, 'hibernate');
    assert.equal(hibernateWarn.hidden, false);
    assert.match(hibernateWarn.text, /Hibernate is unavailable/);
    assert.ok(hibernateWarn.height > 0, 'warning element must be visibly laid out');
    assert.equal(hibernateWarn.playDisabled, false, 'Start must remain enabled');
    pass('selecting Hibernate surfaces #plan-suspend-warning visibly without disabling Start');

    // 3. 900x640 layout check across all themes while #plan-suspend-warning is visible.
    await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 640, deviceScaleFactor: 1, mobile: false });
    for (const theme of THEMES) {
      await evaluate(`document.body.dataset.theme = ${JSON.stringify(theme)}; typeof render === 'function' && render();`);
      await wait(120);
      const layout = await evaluate(`(() => {
        const panel = document.getElementById('ns-panel-lib');
        const dashboard = document.querySelector('.dashboard');
        const rail = panel.querySelector('.readiness-strip');
        const footerTop = document.querySelector('.app-footer').getBoundingClientRect().top;
        const warn = document.getElementById('plan-suspend-warning');
        const btn = document.getElementById('ns-play-btn');
        btn.scrollIntoView({ block: 'nearest' });
        const b = btn.getBoundingClientRect();
        return {
          theme: document.body.dataset.theme,
          warnVisible: !warn.hidden && warn.getBoundingClientRect().height > 0,
          railFits: !rail || rail.getBoundingClientRect().bottom <= footerTop + 1,
          startVisible: b.top >= 0 && b.bottom <= footerTop,
          horizontalOverflow: dashboard.scrollWidth > dashboard.clientWidth + 1,
          panelOverflow: panel.scrollWidth > panel.clientWidth + 1
        };
      })()`);
      assert.equal(layout.warnVisible, true, `${theme}: suspend warning must stay visible`);
      assert.equal(layout.railFits, true, `${theme}: readiness strip must fit above footer at 900x640`);
      assert.equal(layout.startVisible, true, `${theme}: Start must be reachable above footer at 900x640`);
      assert.equal(layout.horizontalOverflow, false, `${theme}: no dashboard horizontal overflow`);
      assert.equal(layout.panelOverflow, false, `${theme}: no panel horizontal overflow`);
      results.themes.push(layout);
    }
    pass(`900x640 layout fits across all ${THEMES.length} themes with warning visible`);

    // 4. Start works cleanly in Test Mode and triggers zero real power actions.
    await evaluate(`api.desktopUxProof.clearStartInvocations()`);
    await evaluate(`document.getElementById('ns-play-btn').click()`);
    await until(() => evaluate(`state.running === true`), 'Test Mode timer did not start');
    const invocations = await evaluate(`api.desktopUxProof.getStartInvocations()`);
    assert.equal(invocations.length, 1);
    assert.equal(invocations[0].options?.action, 'hibernate');
    assert.equal(invocations[0].options?.dryRun, true);
    await evaluate(`api.cancelTimer()`);
    await until(() => evaluate(`state.running === false`), 'Test Mode timer did not cancel');
    const realPowerActions = await evaluate(`api.desktopUxProof.getRealPowerActions()`);
    assert.deepEqual(realPowerActions, [], 'zero real power actions permitted');
    results.realPowerActions = realPowerActions;
    pass('Start launches Test Mode timer for Hibernate and records zero real power actions');

    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(outDir, `suspend-probe-${source ? 'source' : 'packaged'}.png`), Buffer.from(data, 'base64'));
    }
    results.ok = true;
  } finally {
    try { if (send) await Promise.race([send('Browser.close'), wait(2000)]); } catch {}
    try { ws?.close(); } catch {}
    await wait(1500);
    if (child.exitCode === null) { try { child.kill(); } catch {} }
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, `suspend-probe-${source ? 'source' : 'packaged'}.json`), JSON.stringify(results, null, 2));
    }
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }
  console.log(`Suspend probe Electron proof: ${results.checks.length} checks passed (${source ? 'source' : 'packaged'})`);
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
