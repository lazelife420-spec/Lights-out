#!/usr/bin/env node
'use strict';

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const electronRoot = path.resolve(__dirname, '..');
const captureDocs = process.argv.includes('--capture-docs');

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
    server.on('error', reject);
  });
}

async function runParent() {
  const { spawn } = require('child_process');
  const isolatedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-companion-v2-proof-'));
  const port = await freePort();
  const captureDir = captureDocs
    ? path.resolve(electronRoot, '..', 'docs', 'proof', 'companion-v2-c1')
    : path.join(isolatedDir, 'captures');
  fs.mkdirSync(captureDir, { recursive: true });

  console.log('\nReal Electron Runtime Proof — Companion V2 (C1 + C2)');
  console.log(`Isolated userData: ${isolatedDir}`);
  console.log(`Ephemeral companion port: ${port}`);
  console.log('Dry Run: ENABLED');
  console.log('Real power actions: DISABLED\n');

  const electronBin = require(path.join(electronRoot, 'node_modules', 'electron'));
  const child = spawn(electronBin, [__filename], {
    cwd: electronRoot,
    env: {
      ...process.env,
      LIGHTSOUT_C1_PROOF_CHILD: '1',
      LIGHTSOUT_C1_PROOF_PORT: String(port),
      LIGHTSOUT_C1_PROOF_USERDATA: isolatedDir,
      LIGHTSOUT_C1_PROOF_CAPTURE_DIR: captureDir,
      LIGHTS_OUT_SUPPRESS_TRAY: '1',
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
      ELECTRON_NO_ATTACH_CONSOLE: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });

  child.stdout.on('data', data => process.stdout.write(data));
  child.stderr.on('data', data => {
    const output = data.toString();
    if (!/\[(GPU|ERROR:.*(vulkan|ANGLE|viz|crashpad))/.test(output)) process.stderr.write(output);
  });

  const timeout = setTimeout(() => {
    console.error('\nTimeout: Companion V2 proof did not complete in 90s');
    child.kill();
  }, 90000);

  child.on('close', code => {
    clearTimeout(timeout);
    try { fs.rmSync(isolatedDir, { recursive: true, force: true }); } catch { /* best effort */ }
    process.exit(code ?? 1);
  });
}

async function runElectronProof() {
  const { EventEmitter } = require('events');
  const childProcess = require('child_process');
  const nativeSpawn = childProcess.spawn;
  const { app, BrowserWindow } = require('electron');
  const NodeWebSocket = globalThis.WebSocket;

  const port = Number(process.env.LIGHTSOUT_C1_PROOF_PORT);
  const userData = process.env.LIGHTSOUT_C1_PROOF_USERDATA;
  const captureDir = process.env.LIGHTSOUT_C1_PROOF_CAPTURE_DIR;
  const token = 'COMPANION_V2_C1_PROOF_TOKEN';

  app.setPath('userData', userData);
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('no-sandbox');
  app.setAppPath(electronRoot);
  process.argv.push('--minimized', '--no-auto-start');
  process.chdir(electronRoot);

  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({
    app: {
      dryRun: true,
      forceShutdown: false,
      timerName: 'Last Call',
      nightLightOnDim: false,
      pauseMediaOnDim: false,
      lockoutOnDim: false,
      idleDetectionEnabled: false,
      bedtimeReminderEnabled: false
    },
    remoteControl: { enabled: true, mode: 'local', token },
    lastLight: { enabled: false },
    ritual: { enabled: true }
  }, null, 2));

  // Proof-process-only PowerShell isolation: the production main process still
  // runs, but system probes/firewall calls return an empty successful result.
  // Dry Run separately guarantees that no final Windows power action executes.
  childProcess.spawn = (command, args, options) => {
    if (/powershell/i.test(String(command))) {
      const fake = new EventEmitter();
      fake.stdout = new EventEmitter();
      fake.stderr = new EventEmitter();
      fake.kill = () => {};
      setImmediate(() => fake.emit('close', 0));
      return fake;
    }
    return nativeSpawn(command, args, options);
  };

  const companion = require(path.join(electronRoot, 'companion.js'));
  const nativeCompanionStart = companion.start;
  const nativeCompanionBroadcast = companion.broadcast;
  const nativeCompanionSendToClient = companion.sendToClient;
  let suppressStateBroadcast = false;
  companion.start = options => nativeCompanionStart({ ...options, port });
  companion.broadcast = data => {
    if (suppressStateBroadcast && data?.type === 'state') return;
    nativeCompanionBroadcast(data);
  };
  companion.sendToClient = (client, data) => {
    if (suppressStateBroadcast && data?.type === 'commandAck') return true;
    return nativeCompanionSendToClient(client, data);
  };

  let mainWindow = null;
  const mainReady = new Promise(resolve => {
    app.on('browser-window-created', (_event, win) => {
      if (mainWindow) return;
      mainWindow = win;
      win.webContents.once('did-finish-load', () => setTimeout(() => resolve(win), 500));
    });
  });

  require(path.join(electronRoot, 'main.js'));
  const desktop = await mainReady;
  const profiles = require(path.join(electronRoot, 'profiles.js'));
  const receipts = require(path.join(electronRoot, 'runReceipts.js'));
  const commandLog = [];
  companion.onMessage(message => {
    // Catalogue fetches are not user actions; only log commands that mutate timer state.
    if (message.action === 'getNightModes') return;
    commandLog.push({ ...message });
  });

  let passed = 0;
  let failed = 0;
  const results = [];
  async function check(label, fn) {
    try {
      await fn();
      const result = `  PASS  ${label}`;
      results.push(result);
      console.log(result);
      passed++;
    } catch (error) {
      const result = `  FAIL  ${label} -> ${error.message || error}`;
      results.push(result);
      console.log(result);
      failed++;
    }
  }
  function assert(condition, message) {
    if (!condition) throw new Error(message || 'assertion failed');
  }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function waitFor(fn, message, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    let lastError;
    while (Date.now() < deadline) {
      try {
        const value = await fn();
        if (value) return value;
      } catch (error) { lastError = error; }
      await wait(50);
    }
    throw new Error(`${message}${lastError ? `: ${lastError.message}` : ''}`);
  }
  const desktopEval = code => desktop.webContents.executeJavaScript(code);

  // Secure pairing (audit M2): the socket URL carries no secret; the client
  // answers the PC's challenge with HMAC(phoneKey, nonce) before anything else.
  const pairingCrypto = require(path.join(electronRoot, 'remoteControl.js'));
  const proofPhoneKey = pairingCrypto.derivePhoneKey(token);
  function openAuthenticatedSocket() {
    const client = new NodeWebSocket(`ws://127.0.0.1:${port}/`);
    client.addEventListener('message', event => {
      let data;
      try { data = JSON.parse(String(event.data)); } catch { return; }
      if (data.type === 'challenge') {
        client.send(JSON.stringify({ type: 'auth', proof: pairingCrypto.phoneAuthProof(proofPhoneKey, data.nonce) }));
      } else if (data.type === 'hello') {
        client.dispatchEvent(new globalThis.Event('authenticated'));
      }
    });
    return client;
  }

  async function sendRealWebSocketFrame(message) {
    assert(typeof NodeWebSocket === 'function', 'Node WebSocket client is unavailable');
    return new Promise((resolve, reject) => {
      const client = openAuthenticatedSocket();
      const timeout = setTimeout(() => {
        try { client.close(); } catch {}
        reject(new Error('forged-frame WebSocket timed out'));
      }, 5000);
      client.addEventListener('authenticated', () => {
        client.send(JSON.stringify(message));
        setTimeout(() => {
          clearTimeout(timeout);
          try { client.close(); } catch {}
          resolve();
        }, 150);
      }, { once: true });
      client.addEventListener('error', () => {
        clearTimeout(timeout);
        reject(new Error('forged-frame WebSocket failed'));
      }, { once: true });
    });
  }

  async function sendRealWebSocketFrameForReply(message, replyType) {
    assert(typeof NodeWebSocket === 'function', 'Node WebSocket client is unavailable');
    return new Promise((resolve, reject) => {
      const client = openAuthenticatedSocket();
      const timeout = setTimeout(() => {
        try { client.close(); } catch {}
        reject(new Error(`authenticated command did not return ${replyType}`));
      }, 5000);
      client.addEventListener('authenticated', () => {
        client.send(JSON.stringify(message));
      }, { once: true });
      client.addEventListener('message', event => {
        let data;
        try { data = JSON.parse(String(event.data)); } catch { return; }
        if (data.type !== replyType) return;
        clearTimeout(timeout);
        try { client.close(); } catch {}
        resolve(data);
      });
      client.addEventListener('error', () => {
        clearTimeout(timeout);
        reject(new Error('authenticated command WebSocket failed'));
      }, { once: true });
    });
  }

  await waitFor(() => companion.getStatus().running, 'ephemeral companion server did not start');
  const phone = new BrowserWindow({
    width: 390,
    height: 844,
    useContentSize: true,
    show: false,
    frame: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  await phone.loadURL(`http://127.0.0.1:${port}/#k=${proofPhoneKey}`);
  const phoneEval = code => phone.webContents.executeJavaScript(code);
  await waitFor(() => phoneEval("document.getElementById('status-text').textContent === 'Connected'"), 'phone did not connect');
  await waitFor(() => phoneEval("document.getElementById('freshness').textContent.includes('Updated')"), 'initial authoritative state missing');
  await check('P09: connecting clears is-pairing and shows the link bar', async () => {
    const value = await phoneEval("({ pairing: document.body.classList.contains('is-pairing'), bar: getComputedStyle(document.getElementById('link-bar')).display, inBar: ['status-pill', 'pc-name', 'freshness'].every(id => document.getElementById('link-bar').contains(document.getElementById(id))) })");
    assert(!value.pairing && value.bar !== 'none' && value.inBar, JSON.stringify(value));
  });

  // P09: sheets slide in on open; measure only after the entrance settles.
  async function settleSheets() {
    await phoneEval(`Promise.all([...document.querySelectorAll('.confirm-backdrop, .confirm-card, .night-mode-backdrop, .night-mode-detail')]
      .flatMap(el => el.getAnimations()).map(animation => animation.finished.catch(() => null))).then(() => true)`);
  }

  async function capture(name) {
    const image = await phone.webContents.capturePage();
    fs.writeFileSync(path.join(captureDir, `${name}.png`), image.toPNG());
  }

  async function layoutAt(width, height, name) {
    phone.setContentSize(width, height);
    await wait(100);
    await phoneEval('window.scrollTo(0, 0)');
    const layout = await phoneEval(`(() => {
      const controls = [...document.querySelectorAll('#active-controls button')];
      const boxes = controls.map(button => {
        const box = button.getBoundingClientRect();
        return { text: button.textContent.trim(), key: button.id || ('add-' + button.dataset.addSeconds), left: box.left, right: box.right, top: box.top, bottom: box.bottom, height: box.height };
      });
      return {
        innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        boxes,
        badge: document.getElementById('safety-badge').textContent,
        pc: document.getElementById('pc-name').textContent,
        stop: document.getElementById('btn-cancel').textContent,
        linkBar: ['pc-name', 'freshness'].map(id => {
          const el = document.getElementById(id);
          const box = el.getBoundingClientRect();
          return { id, visible: getComputedStyle(el).display !== 'none' && box.width > 0, inBar: document.getElementById('link-bar').contains(el), left: box.left, right: box.right };
        })
      };
    })()`);
    assert(layout.linkBar.every(item => item.visible && item.inBar && item.left >= 0 && item.right <= layout.innerWidth), `${width}px link bar clips pc-name/freshness ${JSON.stringify(layout.linkBar)}`);
    assert(layout.scrollWidth <= layout.innerWidth, `${width}px has horizontal overflow ${layout.scrollWidth}/${layout.innerWidth}`);
    assert(layout.boxes.every(box => box.left >= 0 && box.right <= layout.innerWidth && box.height >= 48), `${width}px clips or shrinks a primary control`);
    const stopBox = layout.boxes.find(box => box.text === 'Stop this run');
    assert(stopBox && stopBox.top >= 0 && stopBox.bottom <= height, `${width}px Stop this run is outside the initial frame`);
    assert(layout.badge === 'TEST MODE', `${width}px safety badge missing`);
    assert(layout.pc.includes('Target PC:'), `${width}px target PC missing`);
    assert(layout.stop === 'Stop this run', `${width}px stop control missing`);
    await capture(name);
  }

  async function assertReachableLayout(label) {
    const layout = await phoneEval(`(() => {
      const ids = ['timer-main', 'safety-badge', 'pc-name', 'freshness', 'btn-pause', 'btn-cancel', 'details-panel'];
      const elements = ids.map(id => document.getElementById(id));
      const addButtons = [...document.querySelectorAll('[data-add-seconds]')];
      const project = element => {
        const box = element.getBoundingClientRect();
        return { id: element.id || (element.dataset.addSeconds ? ('add-' + element.dataset.addSeconds) : element.textContent.trim()), left: box.left, right: box.right,
          top: box.top + scrollY, bottom: box.bottom + scrollY, height: box.height,
          visible: getComputedStyle(element).display !== 'none' };
      };
      return {
        innerWidth, innerHeight, scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        items: [...elements, ...addButtons].map(project),
        stopBottom: project(document.getElementById('btn-cancel')).bottom,
        detailsTop: project(document.getElementById('details-panel')).top,
        // Fire 05 fix round 1: the dock never overlays the truth (badge row,
        // digits). Measured as rendered, so a sticky dock would fail here.
        dockTop: project(document.getElementById('active-controls')).top,
        truthBottom: Math.max(project(document.getElementById('safety-row')).bottom, project(document.getElementById('timer-main')).bottom)
      };
    })()`);
    assert(layout.scrollWidth <= layout.innerWidth, `${label} has horizontal overflow ${layout.scrollWidth}/${layout.innerWidth}`);
    assert(layout.items.every(item => item.visible && item.left >= 0 && item.right <= layout.innerWidth), `${label} clips a required item`);
    assert(layout.items.filter(item => ['btn-pause', 'btn-cancel', 'add-300', 'add-900', 'add-1800'].includes(item.id)).every(item => item.height >= 48), `${label} shrinks a control below 48px`);
    assert(layout.items.every(item => item.bottom <= layout.scrollHeight + 1), `${label} has an unreachable item`);
    assert(layout.detailsTop >= layout.stopBottom, `${label} Details displaced primary controls`);
    assert(layout.dockTop >= layout.truthBottom - 1, `${label} dock overlays the safety row / digits (${layout.dockTop} < ${layout.truthBottom})`);
    assert(layout.scrollHeight >= layout.innerHeight, `${label} vertical layout is invalid`);
  }

  async function sendKey(keyCode, modifiers = []) {
    phone.show();
    phone.focus();
    phone.webContents.focus();
    if (!phone.webContents.debugger.isAttached()) phone.webContents.debugger.attach('1.3');
    const keys = {
      Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
      Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
      Tab: { key: 'Tab', code: 'Tab', vk: 9, text: '' },
      Escape: { key: 'Escape', code: 'Escape', vk: 27, text: '' }
    };
    const key = keys[keyCode];
    assert(key, `unsupported proof key ${keyCode}`);
    const modifierMask = modifiers.includes('shift') ? 8 : 0;
    const payload = { key: key.key, code: key.code, windowsVirtualKeyCode: key.vk,
      nativeVirtualKeyCode: key.vk, modifiers: modifierMask };
    await phone.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { ...payload, type: 'rawKeyDown' });
    if (key.text) {
      await phone.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {
        ...payload, type: 'char', text: key.text, unmodifiedText: key.text
      });
    }
    await phone.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { ...payload, type: 'keyUp' });
    await wait(25);
  }

  const idleState = await desktopEval('({ running: state.running, paused: state.paused })');
  await check('idle startup remains inert', () => assert(!idleState.running && !idleState.paused, 'timer auto-started'));

  // New installs ship no starter profile, so the proof brings its own.
  if (!profiles.getAll().length) (profiles.create || profiles.addProfile || profiles.add || profiles.save)({ name: 'Proof profile', action: 'sleep', durationMinutes: 15 });
  const profile = profiles.getAll()[0];
  receipts.clearReceipts();
  await desktopEval(`window.electronAPI.startTimer(${JSON.stringify({
    durationSeconds: 900,
    action: 'sleep',
    dryRun: true,
    forceShutdown: false,
    gracePeriod: 0,
    profileId: profile.id,
    nightModeId: 'quick-sleep'
  })})`);
  await waitFor(() => phoneEval("document.getElementById('active-controls').style.display !== 'none'"), 'active phone controller did not appear');

  await check('state projection includes canonical Night Mode identity', async () => {
    const value = await phoneEval("({ title: timerName.textContent, id: latestState.nightModeId, version: latestState.nightModeVersion })");
    assert(value.title === 'Quick Sleep' && value.id === 'quick-sleep' && value.version === 1, JSON.stringify(value));
  });
  await check('state projection includes canonical profile identity', async () => {
    const value = await phoneEval("({ id: latestState.profileId, name: latestState.profileName, label: profileNameEl.textContent })");
    assert(value.id === profile.id && value.name === profile.name && value.label.includes(profile.name), JSON.stringify(value));
  });
  await check('active UI renders desktop-projected Dry Run', async () => {
    const value = await phoneEval("({ dryRun: latestState.dryRun, badge: safetyBadge.textContent })");
    assert(value.dryRun === true && value.badge === 'TEST MODE', JSON.stringify(value));
  });
  await check('missing Night Mode renders Countdown', async () => {
    const title = await phoneEval("handleUpdate({ ...latestState, type: 'state', nightModeId: null, nightModeTitle: null, nightModeVersion: null }); timerName.textContent");
    assert(title === 'Countdown', `title was ${title}`);
  });
  await check('active UI renders Real Action only from projected false', async () => {
    const badge = await phoneEval("handleUpdate({ ...latestState, type: 'state', dryRun: false }); safetyBadge.textContent");
    assert(badge === 'REAL ACTION', `badge was ${badge}`);
  });
  await capture('02-custom-timer-real-action');
  companion.broadcast({
    type: 'state', running: true, paused: false, remainingSeconds: 898, totalSeconds: 900,
    action: 'sleep', phase: 'focus', timerName: 'Last Call', pcName: os.hostname(), dryRun: true,
    nightModeId: 'quick-sleep', nightModeTitle: 'Quick Sleep', nightModeVersion: 1,
    profileId: profile.id, profileName: profile.name
  });
  await waitFor(() => phoneEval("timerName.textContent === 'Quick Sleep' && safetyBadge.textContent === 'TEST MODE'"), 'authoritative identity did not restore');

  const tickOne = await desktopEval('state.remainingSeconds');
  await wait(1150);
  const tickTwo = await desktopEval('state.remainingSeconds');
  await wait(1150);
  const tickThree = await desktopEval('state.remainingSeconds');
  await check('two authoritative countdown ticks decrement', () => assert(tickTwo < tickOne && tickThree < tickTwo, `${tickOne},${tickTwo},${tickThree}`));

  await check('real masked WebSocket frames discard forged trusted fields', async () => {
    const before = await desktopEval('({ remaining: state.remainingSeconds, dryRun: state.dryRun, nightModeId: state.armedNightMode?.nightModeId || null, profileId: state.profileId })');
    const logBefore = commandLog.length;
    await sendRealWebSocketFrame({
      action: 'snooze', seconds: 300, dryRun: true,
      nightModeId: 'forged-mode', nightModeTitle: 'Forged Mode', nightModeVersion: 999,
      profileId: 'forged-profile', profileName: 'Forged Profile', forceShutdown: true,
      logout: true, hibernate: true
    });
    await waitFor(() => commandLog.length === logBefore + 1, 'validated forged frame did not reach main');
    const accepted = commandLog[logBefore];
    assert(JSON.stringify(accepted) === JSON.stringify({ action: 'snooze', seconds: 300 }), JSON.stringify(accepted));
    await waitFor(() => desktopEval(`state.remainingSeconds >= ${before.remaining + 298}`), 'allowed snooze did not execute');
    const after = await desktopEval('({ dryRun: state.dryRun, nightModeId: state.armedNightMode?.nightModeId || null, profileId: state.profileId })');
    assert(after.dryRun === before.dryRun && after.nightModeId === before.nightModeId && after.profileId === before.profileId, JSON.stringify(after));
  });

  await check('real WebSocket rejects unsupported remote power actions', async () => {
    const before = commandLog.length;
    for (const message of [
      { action: 'logout' },
      { action: 'hibernate' },
      { action: 'forceShutdown' },
      { action: 'force-shutdown' },
      { action: 'start', timerAction: 'logout', durationSeconds: 900 },
      { action: 'start', timerAction: 'hibernate', durationSeconds: 900 },
      { action: 'start', timerAction: 'force-shutdown', durationSeconds: 900, forceShutdown: true }
    ]) await sendRealWebSocketFrame(message);
    await wait(250);
    assert(commandLog.length === before, `unsupported frame crossed boundary: ${JSON.stringify(commandLog.slice(before))}`);
  });

  const viewports = [[320,700],[360,800],[390,844],[412,915],[430,932]];
  for (const [width, height] of viewports) {
    await check(`${width}px active layout has no clipping`, () => layoutAt(width, height, `01-active-${width}x${height}`));
  }
  // P09: the link bar holds at 280-430 wide (wraps below 340), no overflow.
  for (const width of [280, 320, 360, 390, 412, 430]) {
    phone.setContentSize(width, 900);
    await wait(100);
    await phoneEval('window.scrollTo(0, 0)');
    await check(`P09: ${width}px link bar keeps pc-name and freshness visible`, () => assertReachableLayout(`${width}px link bar`));
  }

  phone.setContentSize(390, 844);
  await phoneEval("(() => { const panel = document.getElementById('details-panel'); panel.open = true; panel.scrollIntoView({ block: 'start' }); })()");
  await capture('03-details-open');
  await phoneEval("(() => { document.getElementById('details-panel').open = false; window.scrollTo(0, 0); })()");

  await phoneEval("(() => { const button = document.getElementById('btn-pause'); button.click(); button.click(); })()");
  await waitFor(() => desktopEval('state.paused === true'), 'desktop did not pause');
  await waitFor(() => phoneEval("document.getElementById('pending-status').classList.contains('show') === false"), 'pause pending state did not clear');
  await capture('04-paused');
  await wait(500); // let the head's opacity transition settle before reading it
  await check('P09: paused shows an amber ring, no head, and Resume as the primary action', async () => {
    const value = await phoneEval(`({
      paused: document.body.classList.contains('is-paused'),
      running: document.body.classList.contains('is-running'),
      ring: getComputedStyle(document.documentElement).getPropertyValue('--ring').trim().toLowerCase(),
      dash: getComputedStyle(document.getElementById('ring-progress')).strokeDasharray,
      head: getComputedStyle(document.getElementById('ring-head')).opacity,
      label: document.querySelector('#btn-pause .btn-label').textContent,
      primary: document.getElementById('btn-pause').classList.contains('btn-primary')
    })`);
    assert(value.paused && !value.running && value.ring === '#f5b83d' && value.head === '0' && value.label === 'Resume' && value.primary && !String(value.dash).startsWith('6'), JSON.stringify(value));
  });
  await check('Pause sends one explicit V3 pause command', () => {
    const pauses = commandLog.filter(message => message.action === 'pause');
    assert(pauses.length === 1 && pauses[0].protocolVersion === 3 && typeof pauses[0].requestId === 'string', JSON.stringify(pauses));
  });
  await check('Pending Pause clears only after authoritative paused state', async () => {
    const value = await phoneEval("({ paused: latestState.paused, pending: pendingOperation })");
    assert(value.paused === true && value.pending === null, JSON.stringify(value));
  });

  let lastAddCommandDelta = 0;
  async function proveAdd(seconds, doubleTap = false) {
    const before = await desktopEval('state.remainingSeconds');
    const beforeCommands = commandLog.filter(message => message.action === 'snooze' && message.seconds === seconds).length;
    await phoneEval(`(() => { const button = document.querySelector('[data-add-seconds="${seconds}"]'); button.click(); ${doubleTap ? 'button.click();' : ''} })()`);
    if (seconds === 300) {
      await phoneEval("document.getElementById('pending-status').scrollIntoView({ block: 'center' })");
      await capture('05-pending-add-time');
      await phoneEval('window.scrollTo(0, 0)');
    }
    await waitFor(() => desktopEval(`state.remainingSeconds === ${before + seconds}`), `desktop did not add exactly ${seconds}s`);
    await waitFor(() => phoneEval('pendingOperation === null'), `pending add ${seconds}s did not clear`);
    const afterCommands = commandLog.filter(message => message.action === 'snooze' && message.seconds === seconds).length;
    lastAddCommandDelta = afterCommands - beforeCommands;
    assert(lastAddCommandDelta === 1, `${seconds}s produced ${lastAddCommandDelta} messages`);
  }

  await check('+5 sends once and adds exactly 300 seconds', () => proveAdd(300, true));
  await check('rapid double-tap sends one add-time command', () => assert(lastAddCommandDelta === 1, 'double tap duplicated +5'));
  await check('+15 sends once and adds exactly 900 seconds', () => proveAdd(900));
  await check('+30 sends once and adds exactly 1800 seconds', () => proveAdd(1800));

  phone.show();
  phone.focus();
  await check('Snooze tap followed by Enter sends exactly once', async () => {
    const beforeRemaining = await desktopEval('state.remainingSeconds');
    const beforeCommands = commandLog.filter(message => message.action === 'snooze' && message.seconds === 900).length;
    await phoneEval("(() => { const button = document.querySelector('[data-add-seconds=\"900\"]'); button.focus(); button.click(); })()");
    await sendKey('Enter');
    await waitFor(() => desktopEval(`state.remainingSeconds === ${beforeRemaining + 900}`), 'Enter-race snooze did not apply once');
    await waitFor(() => phoneEval('pendingOperation === null'), 'Enter-race pending did not clear');
    const afterCommands = commandLog.filter(message => message.action === 'snooze' && message.seconds === 900).length;
    assert(afterCommands - beforeCommands === 1, `Enter race sent ${afterCommands - beforeCommands}`);
  });

  await check('touch event plus synthetic click sends exactly one Snooze', async () => {
    const beforeRemaining = await desktopEval('state.remainingSeconds');
    const beforeCommands = commandLog.filter(message => message.action === 'snooze' && message.seconds === 300).length;
    await phoneEval("(() => { const button = document.querySelector('[data-add-seconds=\"300\"]'); button.dispatchEvent(new Event('touchend', { bubbles: true })); button.click(); button.click(); })()");
    await waitFor(() => desktopEval(`state.remainingSeconds === ${beforeRemaining + 300}`), 'touch/synthetic snooze did not apply once');
    await waitFor(() => phoneEval('pendingOperation === null'), 'touch/synthetic pending did not clear');
    const afterCommands = commandLog.filter(message => message.action === 'snooze' && message.seconds === 300).length;
    assert(afterCommands - beforeCommands === 1, `touch/synthetic race sent ${afterCommands - beforeCommands}`);
  });

  await check('command timeout does not resend', async () => {
    const before = commandLog.length;
    await phoneEval("beginPending({ kind: 'proof-timeout', success: '', matches: () => false })");
    await wait(6000);
    const value = await phoneEval("({ text: pendingStatus.textContent, pendingKind: pendingOperation && pendingOperation.kind })");
    assert(value.text === 'PC did not confirm the change' && value.pendingKind === null, JSON.stringify(value));
    assert(commandLog.length === before, 'timeout resent or invented a command');
  });

  const resumeBefore = commandLog.filter(message => message.action === 'resume').length;
  await phoneEval("(() => { const button = document.getElementById('btn-pause'); button.focus(); button.click(); })()");
  await sendKey('Space');
  await sendKey('Space');
  await waitFor(() => desktopEval('state.paused === false'), 'desktop did not resume');
  await waitFor(() => phoneEval('pendingOperation === null'), 'resume pending state did not clear');
  await check('Resume tap plus repeated Space sends one explicit V3 resume command', () => {
    const resumes = commandLog.filter(message => message.action === 'resume');
    assert(resumes.length - resumeBefore === 1 && resumes[resumes.length - 1].protocolVersion === 3, 'resume command count changed');
  });
  await check('Pending Resume clears only after authoritative resumed state', async () => {
    const value = await phoneEval("({ paused: latestState.paused, pending: pendingOperation })");
    assert(value.paused === false && value.pending === null, JSON.stringify(value));
  });

  const beforeReloadCommands = commandLog.length;
  const beforeReloadIdentity = await desktopEval('({ nightModeId: state.armedNightMode?.nightModeId || null, remaining: state.remainingSeconds })');
  await phone.reload();
  await waitFor(() => phoneEval("document.getElementById('status-text').textContent === 'Connected'"), 'phone did not reconnect after reload');
  try {
    await waitFor(() => phoneEval("timerName.textContent === 'Quick Sleep'"), 'reconnect did not restore identity');
  } catch (error) {
    const reconnectState = await phoneEval("({ title: timerName.textContent, latestState, status: statusText.textContent, freshness: freshnessEl.textContent })");
    throw new Error(`${error.message}: ${JSON.stringify(reconnectState)}`);
  }
  await check('reconnect does not replay a pending command', () => assert(commandLog.length === beforeReloadCommands, 'reload replayed a command'));
  await check('reload cannot overwrite desktop timer state', async () => {
    const after = await desktopEval('({ running: state.running, remaining: state.remainingSeconds })');
    assert(after.running && after.remaining <= beforeReloadIdentity.remaining, JSON.stringify(after));
  });

  const beforeGenerationState = await phoneEval("({ generation: socketGeneration, title: timerName.textContent, remaining: latestState.remainingSeconds })");
  await phoneEval('window.__proofOldOnMessage = ws.onmessage; true');
  suppressStateBroadcast = true;
  await phoneEval('connect()');
  await waitFor(() => phoneEval("statusText.textContent.includes('waiting for current PC state')"), 'replacement socket did not enter waiting state');
  await capture('06-reconnecting');
  await check('socket open without state remains stale and disabled', async () => {
    const value = await phoneEval("({ awaitingInitialState, authoritativeGeneration, lastStateReceivedAt, stale: document.body.classList.contains('stale-state'), disabled: [...document.querySelectorAll('.timer-mutation')].every(button => button.disabled), status: statusText.textContent, freshness: freshnessEl.textContent })");
    assert(value.awaitingInitialState && value.authoritativeGeneration === null && value.lastStateReceivedAt === 0, JSON.stringify(value));
    assert(value.stale && value.disabled && value.status.includes('waiting for current PC state') && value.freshness.includes('Waiting for current PC state'), JSON.stringify(value));
  });
  await check('replacement socket never inherits old freshness', async () => {
    const value = await phoneEval("({ generation: socketGeneration, authoritativeGeneration, fresh: stateIsAuthoritative() })");
    assert(value.generation > beforeGenerationState.generation && value.authoritativeGeneration === null && !value.fresh, JSON.stringify(value));
  });
  await check('obsolete socket message is ignored', async () => {
    await phoneEval(`window.__proofOldOnMessage({ data: JSON.stringify({ type: 'state', running: true, paused: false,
      remainingSeconds: 99999, totalSeconds: 99999, nightModeTitle: 'Obsolete Socket', dryRun: false, pcName: 'OLD-PC' }) })`);
    const value = await phoneEval("({ title: timerName.textContent, remaining: latestState.remainingSeconds, stale: document.body.classList.contains('stale-state'), pending: pendingOperation, fresh: stateIsAuthoritative() })");
    assert(value.title !== 'Obsolete Socket' && value.remaining === beforeGenerationState.remaining && value.stale && value.pending === null && !value.fresh, JSON.stringify(value));
  });
  suppressStateBroadcast = false;
  await waitFor(() => phoneEval("statusText.textContent === 'Connected' && stateIsAuthoritative()"), 'first current-generation state did not restore trust', 10000);
  await check('first current-generation state enables controls', async () => {
    const value = await phoneEval("({ fresh: stateIsAuthoritative(), stale: document.body.classList.contains('stale-state'), enabled: [...document.querySelectorAll('.timer-mutation')].every(button => !button.disabled) })");
    assert(value.fresh && !value.stale && value.enabled, JSON.stringify(value));
  });

  suppressStateBroadcast = true;
  const pauseDisconnectBefore = commandLog.filter(message => message.action === 'pause').length;
  await phoneEval("document.getElementById('toast').classList.remove('show'); document.getElementById('toast').textContent = ''; document.getElementById('btn-pause').click()");
  await waitFor(() => desktopEval('state.paused === true'), 'pause-before-disconnect did not reach desktop');
  await companion.stop();
  await waitFor(() => phoneEval("statusText.textContent === 'PC unavailable'"), 'pause disconnect did not go offline');
  await check('pending Pause disconnect never resends or claims success', async () => {
    await wait(350);
    const value = await phoneEval("({ pending: pendingOperation, toast: document.getElementById('toast').textContent, shown: document.getElementById('toast').classList.contains('show') })");
    const count = commandLog.filter(message => message.action === 'pause').length - pauseDisconnectBefore;
    assert(value.pending === null && !value.shown && value.toast !== 'Paused' && count === 1, JSON.stringify({ value, count }));
  });
  suppressStateBroadcast = false;
  companion.start({ token, host: '127.0.0.1' });
  await waitFor(() => phoneEval("stateIsAuthoritative() && latestState.paused === true"), 'reconnect did not show processed Pause', 10000);

  suppressStateBroadcast = true;
  const resumeDisconnectBefore = commandLog.filter(message => message.action === 'resume').length;
  await phoneEval("document.getElementById('toast').classList.remove('show'); document.getElementById('toast').textContent = ''; document.getElementById('btn-pause').click()");
  await waitFor(() => desktopEval('state.paused === false'), 'resume-before-disconnect did not reach desktop');
  await companion.stop();
  await waitFor(() => phoneEval("statusText.textContent === 'PC unavailable'"), 'resume disconnect did not go offline');
  await check('pending Resume disconnect never resends or claims success', async () => {
    await wait(350);
    const value = await phoneEval("({ pending: pendingOperation, toast: document.getElementById('toast').textContent, shown: document.getElementById('toast').classList.contains('show') })");
    const count = commandLog.filter(message => message.action === 'resume').length - resumeDisconnectBefore;
    assert(value.pending === null && !value.shown && value.toast !== 'Resumed' && count === 1, JSON.stringify({ value, count }));
  });
  suppressStateBroadcast = false;
  companion.start({ token, host: '127.0.0.1' });
  await waitFor(() => phoneEval("stateIsAuthoritative() && latestState.paused === false"), 'reconnect did not show processed Resume', 10000);

  // Snooze and Stop with the connection cut right after the PC got them: the
  // phone says it was not confirmed, sends nothing again, then reports the PC.
  const pendingText = () => phoneEval("pendingStatus.textContent");
  const cutAfter = async (action, press, reached) => {
    suppressStateBroadcast = true;
    const before = commandLog.filter(message => message.action === action).length;
    await phoneEval(press);
    await waitFor(reached, `${action} did not reach desktop`);
    await companion.stop();
    await waitFor(() => phoneEval("statusText.textContent === 'PC unavailable'"), `${action} disconnect did not go offline`);
    const offline = await pendingText();
    suppressStateBroadcast = false;
    companion.start({ token, host: '127.0.0.1' });
    await waitFor(() => phoneEval('stateIsAuthoritative()'), `${action} did not reconnect`, 10000);
    await wait(300);
    return { offline, online: await pendingText(), sent: commandLog.filter(message => message.action === action).length - before };
  };
  await check('a Snooze cut off before its answer is applied once and reported as not confirmed', async () => {
    const left = await desktopEval('state.remainingSeconds');
    const r = await cutAfter('snooze', "document.querySelector('[data-add-seconds=\"300\"]').click()", () => desktopEval(`state.remainingSeconds > ${left} + 200`));
    assert(/^The connection dropped/.test(r.offline) && /^Snooze was not confirmed/.test(r.online) && r.sent === 1, JSON.stringify(r));
  });
  await check('a Stop cut off before its answer is sent once and then reports that no timer is running', async () => {
    const r = await cutAfter('cancel', "document.getElementById('btn-cancel').click(); document.getElementById('cancel-stop').click()", () => desktopEval('!state.running && !state.paused'));
    assert(/^The connection dropped/.test(r.offline) && r.online === 'No timer is running on the PC now.' && r.sent === 1, JSON.stringify(r));
  });
  await desktopEval(`window.electronAPI.startTimer(${JSON.stringify({ durationSeconds: 1500, action: 'sleep', dryRun: true, profileId: profile.id, nightModeId: 'quick-sleep' })})`);
  await waitFor(() => phoneEval('stateIsAuthoritative() && latestState.running'), 'timer did not restart after the Stop proof', 10000);

  const staleRemainingBeforeDesktopChange = await phoneEval('latestState.remainingSeconds');
  await companion.stop();
  await waitFor(() => phoneEval("statusText.textContent === 'PC unavailable'"), 'desktop-change proof did not go offline');
  const replacementOptions = { durationSeconds: 1200, action: 'sleep', dryRun: true, profileId: profile.id, nightModeId: 'quick-sleep' };
  await check('desktop duplicate start while the phone is offline preserves the active run', async () => {
    const receiptId = receipts.getLatestReceipt()?.id;
    const result = await desktopEval(`window.electronAPI.startTimer(${JSON.stringify(replacementOptions)})`);
    assert(result.success === false && result.code === 'RUN_ACTIVE', JSON.stringify(result));
    assert(receipts.getLatestReceipt()?.id === receiptId, 'duplicate start replaced the active receipt');
  });
  // A new local countdown requires explicitly ending the existing run first.
  // Reconnection must then replace the phone's stale view with this new run.
  await desktopEval('window.electronAPI.cancelTimer()');
  const replacement = await desktopEval(`window.electronAPI.startTimer(${JSON.stringify(replacementOptions)})`);
  assert(replacement.success === true, `replacement timer did not start: ${JSON.stringify(replacement)}`);
  companion.start({ token, host: '127.0.0.1' });
  await waitFor(() => phoneEval("stateIsAuthoritative() && latestState.running && latestState.remainingSeconds <= 1200"), 'desktop-changed timer did not replace stale phone state', 10000);
  await check('desktop timer change while disconnected replaces old phone state', async () => {
    const value = await phoneEval("({ remaining: latestState.remainingSeconds, title: timerName.textContent, stale: document.body.classList.contains('stale-state') })");
    assert(value.remaining < staleRemainingBeforeDesktopChange && value.remaining <= 1200 && !value.stale, JSON.stringify(value));
  });

  await companion.stop();
  await waitFor(() => phoneEval("statusText.textContent === 'PC unavailable'"), 'completion proof did not go offline');
  await desktopEval('window.electronAPI.cancelTimer()');
  companion.start({ token, host: '127.0.0.1' });
  await waitFor(() => phoneEval("stateIsAuthoritative() && !latestState.running && !latestState.paused"), 'completed timer did not restore idle', 10000);
  await check('timer completion while disconnected restores honest idle', async () => {
    // Fire 06: idle previews tonight's plan (body.is-plan) instead of 'Idle'.
    const value = await phoneEval("({ plan: document.body.classList.contains('is-plan') && timerName.textContent === 'Timer plan', activeHidden: activeControls.style.display === 'none', stale: document.body.classList.contains('stale-state') })");
    assert(value.plan && value.activeHidden && !value.stale, JSON.stringify(value));
  });

  await desktopEval(`window.electronAPI.startTimer(${JSON.stringify({ durationSeconds: 900, action: 'sleep', dryRun: true, profileId: profile.id, nightModeId: 'quick-sleep' })})`);
  await waitFor(() => phoneEval("stateIsAuthoritative() && latestState.running"), 'late-transition timer did not start');
  suppressStateBroadcast = true;
  const lateBefore = commandLog.filter(message => message.action === 'pause').length;
  await phoneEval("document.getElementById('toast').classList.remove('show'); document.getElementById('toast').textContent = ''; document.getElementById('btn-pause').click()");
  await waitFor(() => desktopEval('state.paused === true'), 'late transition did not reach desktop');
  await wait(6000);
  await check('timeout sends nothing further and remains uncertain', async () => {
    const value = await phoneEval("({ pendingKind: pendingOperation && pendingOperation.kind, text: pendingStatus.textContent, shown: document.getElementById('toast').classList.contains('show') })");
    const count = commandLog.filter(message => message.action === 'pause').length - lateBefore;
    assert(value.pendingKind === null && value.text === 'PC did not confirm the change' && !value.shown && count === 1, JSON.stringify({ value, count }));
  });
  suppressStateBroadcast = false;
  await waitFor(() => phoneEval("stateIsAuthoritative() && latestState.paused === true"), 'late authoritative transition did not render', 10000);
  await check('late authoritative transition renders without retrospective success', async () => {
    const value = await phoneEval("({ paused: latestState.paused, toast: document.getElementById('toast').textContent, shown: document.getElementById('toast').classList.contains('show') })");
    assert(value.paused && !value.shown && value.toast !== 'Paused', JSON.stringify(value));
  });

  await phoneEval("setConnectionState('connecting', 'Reconnecting')");
  await capture('07-offline-stale');
  await check('offline state disables timer mutation controls', async () => {
    const disabled = await phoneEval("[...document.querySelectorAll('.timer-mutation')].every(button => button.disabled)");
    assert(disabled, 'offline mutation control remained enabled');
  });
  await check('offline state marks prior state stale', async () => {
    const value = await phoneEval("({ stale: document.body.classList.contains('stale-state'), text: freshnessEl.textContent })");
    assert(value.stale && value.text.includes('State may be stale'), JSON.stringify(value));
  });
  await check('P09: offline shows a Last known tag with a last-seen age and no strike-through', async () => {
    const value = await phoneEval("({ tag: !document.getElementById('stale-tag').hidden, tagText: document.getElementById('stale-tag').textContent, text: freshnessEl.textContent, deco: getComputedStyle(timerMain).textDecorationLine, badgeOpacity: getComputedStyle(document.getElementById('safety-row')).opacity })");
    assert(value.tag && value.tagText === 'Last known' && value.text.includes('last seen') && value.deco === 'none' && value.badgeOpacity === '1', JSON.stringify(value));
  });
  await phoneEval('connect()');
  await waitFor(() => phoneEval("stateIsAuthoritative()"), 'phone did not recover after explicit reconnect', 10000);

  phone.setContentSize(320, 700);
  await phone.webContents.setZoomFactor(2);
  await wait(150);
  await phoneEval('window.scrollTo(0, 0)');
  await check('200% layout keeps every primary element reachable', () => assertReachableLayout('200% 320x700'));
  await capture('08-large-font-narrow-fallback');
  await phone.webContents.setZoomFactor(1);

  for (const [width, height] of [[844, 390], [700, 320]]) {
    phone.setContentSize(width, height);
    await wait(100);
    await phoneEval('window.scrollTo(0, 0)');
    await check(`${width}x${height} landscape keeps controls reachable`, () => assertReachableLayout(`${width}x${height}`));
    await phoneEval("document.getElementById('btn-cancel').click()");
    await waitFor(() => phoneEval("cancelConfirm.classList.contains('show')"), `${width}x${height} cancel dialog did not open`);
    await settleSheets();
    await check(`${width}x${height} cancel dialog fits or scrolls safely`, async () => {
      const value = await phoneEval(`(() => {
        const card = document.querySelector('.confirm-card');
        const box = card.getBoundingClientRect();
        const stop = document.getElementById('cancel-stop').getBoundingClientRect();
        return { top: box.top, bottom: box.bottom, innerHeight, scrollable: card.scrollHeight >= card.clientHeight,
          stopLeft: stop.left, stopRight: stop.right, innerWidth };
      })()`);
      assert(value.top >= 0 && value.bottom <= value.innerHeight && value.stopLeft >= 0 && value.stopRight <= value.innerWidth && value.scrollable, JSON.stringify(value));
    });
    await capture(`10-landscape-${width}x${height}`);
    await phoneEval("document.getElementById('cancel-keep').click()");
  }

  phone.setContentSize(390, 844);
  await wait(2100);

  await phoneEval('window.scrollTo(0, 0)');
  const cancelBeforeKeyboardDismiss = commandLog.filter(message => message.action === 'cancel').length;
  await phoneEval("document.getElementById('btn-cancel').focus()");
  await sendKey('Enter');
  await waitFor(() => phoneEval("cancelConfirm.classList.contains('show')"), 'keyboard did not open cancel confirmation');
  await check('cancel modal starts inside dialog and makes background inert', async () => {
    const value = await phoneEval("({ focus: document.activeElement.id, inert: appShell.inert, hidden: appShell.getAttribute('aria-hidden'), dialogHidden: cancelConfirm.getAttribute('aria-hidden') })");
    assert(value.focus === 'cancel-keep' && value.inert && value.hidden === 'true' && value.dialogHidden === 'false', JSON.stringify(value));
  });
  await sendKey('Tab');
  await waitFor(() => phoneEval("document.activeElement.id === 'cancel-stop'"), 'Tab did not move to Stop');
  await sendKey('Tab');
  await waitFor(() => phoneEval("document.activeElement.id === 'cancel-keep'"), 'Tab escaped dialog');
  await sendKey('Tab', ['shift']);
  await waitFor(() => phoneEval("document.activeElement.id === 'cancel-stop'"), 'Shift+Tab did not reverse within dialog');
  await check('Tab and Shift+Tab remain inside the two modal actions', async () => {
    const value = await phoneEval("({ focus: document.activeElement.id, backgroundFocused: document.activeElement.closest('#app-shell') !== null })");
    assert(value.focus === 'cancel-stop' && !value.backgroundFocused, JSON.stringify(value));
  });
  await sendKey('Escape');
  await waitFor(() => phoneEval("!cancelConfirm.classList.contains('show')"), 'Escape did not close dialog');
  await check('Escape sends nothing and restores focus to opener', async () => {
    const focus = await phoneEval('document.activeElement.id');
    const count = commandLog.filter(message => message.action === 'cancel').length - cancelBeforeKeyboardDismiss;
    assert(focus === 'btn-cancel' && count === 0, JSON.stringify({ focus, count }));
  });

  await phoneEval("document.getElementById('btn-cancel').focus()");
  await sendKey('Enter');
  await waitFor(() => phoneEval("cancelConfirm.classList.contains('show')"), 'connection-loss dialog did not open');
  await companion.stop();
  await waitFor(() => phoneEval("statusText.textContent === 'PC unavailable'"), 'dialog connection-loss state missing');
  await check('connection loss keeps modal contained and disables Stop', async () => {
    const value = await phoneEval("({ open: cancelConfirm.classList.contains('show'), inert: appShell.inert, disabled: document.getElementById('cancel-stop').disabled, unavailable: !cancelConnectionStatus.hidden, focus: document.activeElement.id })");
    assert(value.open && value.inert && value.disabled && value.unavailable && value.focus === 'cancel-keep', JSON.stringify(value));
  });
  companion.start({ token, host: '127.0.0.1' });
  await waitFor(() => phoneEval("stateIsAuthoritative() && !document.getElementById('cancel-stop').disabled"), 'dialog did not recover after current state', 10000);
  await check('current state re-enables modal Stop without leaving dialog', async () => {
    const value = await phoneEval("({ open: cancelConfirm.classList.contains('show'), inert: appShell.inert, unavailable: !cancelConnectionStatus.hidden })");
    assert(value.open && value.inert && !value.unavailable, JSON.stringify(value));
  });
  await phoneEval("document.getElementById('cancel-keep').click()");
  await waitFor(() => phoneEval("document.activeElement.id === 'btn-cancel'"), 'Keep running did not restore opener focus');

  await phoneEval("document.getElementById('btn-cancel').focus()");
  await sendKey('Enter');
  await waitFor(() => phoneEval("cancelConfirm.classList.contains('show') && document.activeElement.id === 'cancel-keep'"), 'final keyboard dialog did not open');
  await settleSheets();
  await capture('09-cancel-confirmation');
  await check('cancel confirmation names run, PC, remaining time, and consequence', async () => {
    const copy = await phoneEval('cancelCopy.textContent');
    assert(copy.includes('Quick Sleep') && copy.includes(os.hostname()) && copy.includes('remaining') && copy.includes('stop the timer'), copy);
  });
  const cancelBefore = commandLog.filter(message => message.action === 'cancel').length;
  await sendKey('Tab');
  await waitFor(() => phoneEval("document.activeElement.id === 'cancel-stop'"), 'keyboard did not reach final Stop');
  await sendKey('Enter');
  await sendKey('Enter');
  await sendKey('Space');
  await waitFor(() => desktopEval('state.running === false && state.paused === false'), 'desktop did not cancel');
  await waitFor(() => phoneEval('pendingOperation === null'), 'cancel pending state did not clear');
  await check('keyboard and repeated activation send one Cancel', () => assert(commandLog.filter(message => message.action === 'cancel').length - cancelBefore === 1, 'cancel duplicated'));
  await check('Cancel success appears only after authoritative idle', async () => {
    const value = await phoneEval("({ idle: !latestState.running && !latestState.paused, toast: document.getElementById('toast').textContent })");
    assert(value.idle && value.toast === 'Run stopped', JSON.stringify(value));
  });
  await check('desktop cancelled receipt behavior remains intact', () => assert(receipts.getLatestReceipt()?.result === 'cancelled', 'cancelled receipt missing'));

  await check('phone Start sheet reflects desktop-authoritative Dry Run (ON)', async () => {
    // Desktop Dry Run is ON in this harness's seeded settings.json — the phone
    // cannot choose Dry Run itself, but it must display the desktop's actual
    // policy rather than an unconditional "REAL ACTION" claim. Fire 06: the
    // branded Start sheet replaced window.confirm; Not now sends nothing.
    const startsBefore = commandLog.filter(message => message.action === 'start').length;
    const value = await phoneEval(`(() => {
      document.querySelector('[data-min="15"]').click();
      const sheet = document.getElementById('start-sheet');
      const result = { open: sheet.classList.contains('show'), text: sheet.textContent, inert: appShell.inert, focus: document.activeElement.id };
      document.getElementById('start-cancel').click();
      result.closed = !sheet.classList.contains('show');
      result.released = !appShell.inert;
      return result;
    })()`);
    assert(value.open && value.text.includes('TEST MODE') && value.text.includes('No PC power action will run') && value.inert && value.focus === 'start-cancel' && value.closed && value.released, JSON.stringify(value));
    await wait(300);
    assert(commandLog.filter(message => message.action === 'start').length === startsBefore, 'Not now must not send a start');
  });
  await check('phone idle banner reflects desktop-authoritative Dry Run (ON)', async () => {
    const text = await phoneEval("document.querySelector('.idle-safety').textContent");
    assert(text.includes('TEST MODE') && text.includes('No PC power action will run'), text);
  });
  await check('phone cannot overwrite desktop identity fields', () => {
    const forged = commandLog.some(message => 'nightModeId' in message || 'profileId' in message || 'dryRun' in message || 'forceShutdown' in message);
    assert(!forged, 'desktop-owned field crossed the validated phone boundary');
  });
  await check('remote force shutdown remains impossible', () => assert(!commandLog.some(message => message.forceShutdown === true), 'force flag accepted'));
  await check('remote logout remains impossible', () => assert(!commandLog.some(message => message.timerAction === 'logout'), 'logout accepted'));
  await check('remote hibernate remains impossible', () => assert(!commandLog.some(message => message.timerAction === 'hibernate'), 'hibernate accepted'));

  // ── C2: Canonical Night Mode start from phone ──
  // Fire 06: the plan card (with 'Ends with' inside it) precedes the Night
  // Modes, so the ending visibly applies only to the plan.
  await check('Fire 06: Night Modes are visible by default after the plan card, which holds the ending selector', async () => {
    const value = await phoneEval(`({
      visible: document.getElementById('night-mode-grid').classList.contains('visible'),
      planFirst: Boolean(document.getElementById('plan-card').compareDocumentPosition(document.getElementById('night-mode-section')) & Node.DOCUMENT_POSITION_FOLLOWING),
      segInPlan: document.getElementById('plan-card').contains(document.getElementById('action-seg'))
    })`);
    assert(value.visible && value.planFirst && value.segInPlan, JSON.stringify(value));
  });
  await waitFor(() => phoneEval("nmCatalogue.length > 0 && !nmCatalogueRefreshing"), 'Night Mode catalogue did not arrive');
  await check('C2: Night Mode picker shows one card per ready mode', async () => {
    const value = await phoneEval("({ visible: document.getElementById('night-mode-grid').classList.contains('visible'), cards: document.querySelectorAll('.night-mode-card').length, ready: nmCatalogue.filter(m => m.status === 'ready').length })");
    assert(value.visible && value.cards >= 4 && value.cards === value.ready, JSON.stringify(value));
  });

  await check('C2: catalogue request yields canonical modes from main', async () => {
    const value = await phoneEval("({ count: nmCatalogue.length, hasQuickSleep: nmCatalogue.some(m => m.id === 'quick-sleep'), hasFullShutdown: nmCatalogue.some(m => m.id === 'full-shutdown'), disabled: nmCatalogue.filter(m => m.status !== 'ready').length })");
    assert(value.count >= 4 && value.hasQuickSleep && value.hasFullShutdown && value.disabled >= 1, JSON.stringify(value));
  });

  await check('P09: non-ready modes fold into #nm-unavailable with their reasons, never as cards', async () => {
    const value = await phoneEval(`(() => {
      const notReady = nmCatalogue.filter(m => m.status !== 'ready');
      const line = document.getElementById('nm-unavailable');
      const names = [...document.querySelectorAll('.night-mode-card .night-mode-name')].map(el => el.textContent);
      return {
        count: notReady.length,
        shown: !line.hidden,
        listed: notReady.every(m => line.textContent.includes(m.title)),
        reasons: notReady.every(m => !m.availability || !m.availability.reason || line.textContent.includes(m.availability.reason)),
        noCards: notReady.every(m => !names.includes(m.title)),
        tagColor: getComputedStyle(line.querySelector('.night-mode-tag.status')).color
      };
    })()`);
    assert(value.count >= 1 && value.shown && value.listed && value.reasons && value.noCards && value.tagColor === 'rgb(145, 160, 175)', JSON.stringify(value));
  });

  // Responsive catalogue captures.
  for (const [label, width, height] of [['320', 320, 700], ['360', 360, 800], ['390', 390, 844], ['412', 412, 915], ['430', 430, 932]]) {
    await phone.setContentSize(width, height);
    await phoneEval('window.scrollTo(0,0)');
    await capture(`c2-catalogue-${label}`);
  }

  await phoneEval("(() => { const card = [...document.querySelectorAll('.night-mode-card')].find(c => c.querySelector('.night-mode-name').textContent === 'Quick Sleep'); card.click(); })()");
  await waitFor(() => phoneEval("document.getElementById('night-mode-backdrop').classList.contains('show')"), 'Night Mode detail did not open');
  await check('C2: detail shows canonical duration, action, and ritual from desktop', async () => {
    const value = await phoneEval("({ title: nmDetailTitle.textContent, duration: nmDetailMeta.textContent, action: nmDetailMeta.textContent, ritual: nmDetailMeta.textContent, runType: nmDetailRunType.textContent })");
    assert(value.title === 'Quick Sleep' && value.duration.includes('15 min') && value.duration.includes('15:00') && value.action.includes('Sleep') && value.ritual.includes('Direct start') && value.runType.includes('TEST MODE'), JSON.stringify(value));
  });
  // Fire 06: the Night Mode sheet is a real modal; under Test Mode its end
  // line never names a power action.
  await check('Fire 06: the Night Mode sheet makes the page inert, traps focus and says "Test would end"', async () => {
    const value = await phoneEval("({ inert: appShell.inert, hidden: appShell.getAttribute('aria-hidden'), focus: document.activeElement.id, ends: document.getElementById('nm-detail-ends').textContent })");
    assert(value.inert && value.hidden === 'true' && ['nm-detail-start', 'nm-detail-close'].includes(value.focus) && value.ends.startsWith('Test would end ≈') && !/Sleep/.test(value.ends), JSON.stringify(value));
  });
  await phone.setContentSize(390, 844);
  await phoneEval('window.scrollTo(0,0)');
  await settleSheets();
  await capture('c2-quick-sleep-detail');

  const nmStartBefore = commandLog.length;
  await phoneEval("nmDetailStart.click()");
  await waitFor(() => commandLog.length === nmStartBefore + 1 && commandLog[nmStartBefore]?.action === 'startNightMode', 'startNightMode command did not reach main');
  await check('C2: phone sends only nightModeId (with V3 protocolVersion + requestId)', async () => {
    const command = commandLog[nmStartBefore];
    const keys = Object.keys(command).sort();
    assert(
      command.action === 'startNightMode'
      && command.nightModeId === 'quick-sleep'
      && command.protocolVersion === 3
      && typeof command.requestId === 'string'
      && keys.join(',') === 'action,nightModeId,protocolVersion,requestId',
      JSON.stringify(command)
    );
  });
  await waitFor(() => desktopEval("state.running === true && state.action === 'sleep' && state.remainingSeconds <= 900"), 'desktop did not start Quick Sleep from phone');
  await check('C2: desktop resolves canonical mode and inherits desktop-authoritative Dry Run', async () => {
    const receipt = receipts.getLatestReceipt();
    const value = await desktopEval("({ running: state.running, action: state.action, remaining: state.remainingSeconds, dryRun: state.dryRun })");
    assert(receipt && receipt.nightModeId === 'quick-sleep' && receipt.nightModeTitle === 'Quick Sleep' && receipt.nightModeVersion === 1 && value.running && value.action === 'sleep' && value.remaining <= 900 && value.dryRun === true && receipt.dryRun === true, JSON.stringify({ receipt, value }));
  });
  await waitFor(async () => {
    const value = await phoneEval("({ title: timerName.textContent, id: latestState.nightModeId, badge: safetyBadge.textContent, active: activeControls.style.display !== 'none' })");
    return value.title === 'Quick Sleep' && value.id === 'quick-sleep' && value.badge === 'TEST MODE' && value.active;
  }, 'phone active UI did not reflect canonical Night Mode identity');
  await check('C2: successful Night Mode start is acknowledged, not falsely reported as "PC did not confirm"', async () => {
    // Regression guard: nmDetailStart's matches() closure previously read the
    // live nmSelectedId variable, which closeNightModeDetail() resets to null
    // as soon as the resulting state update arrives (active:true) -- in the
    // SAME handler pass, before confirmPendingFromState() ran. That made the
    // match always fail and the command always time out at 5s, even though
    // the run had genuinely started (visibly running, correct nightModeId).
    const value = await phoneEval("({ pending: pendingOperation, text: pendingStatus.textContent, toast: document.getElementById('toast').textContent, shown: document.getElementById('toast').classList.contains('show'), selectedId: nmSelectedId })");
    assert(value.pending === null, `pending operation should have cleared: ${JSON.stringify(value)}`);
    assert(value.text !== 'PC did not confirm the change', `false negative ACK: ${JSON.stringify(value)}`);
    assert(value.shown && value.toast === 'Mode started', `success toast missing: ${JSON.stringify(value)}`);
    assert(value.selectedId === null, 'detail sheet should have closed (nmSelectedId reset) once the run went active');
  });
  await phone.setContentSize(390, 844);
  await phoneEval('window.scrollTo(0,0)');
  await capture('c2-quick-sleep-active');

  await desktopEval('window.electronAPI.cancelTimer()');
  await waitFor(() => phoneEval("!latestState.running && !latestState.paused"), 'desktop did not cancel Night Mode start');
  await phoneEval("document.getElementById('nm-detail-close')?.click()");
  await wait(300);
  await check('Fire 06: after the Night Mode sheet closes, the page is no longer inert', async () => {
    const value = await phoneEval("({ open: nightModeBackdrop.classList.contains('show'), inert: appShell.inert, hidden: appShell.getAttribute('aria-hidden') })");
    assert(!value.open && !value.inert && value.hidden === null, JSON.stringify(value));
  });

  // Ritual-mode proof: Full Shutdown should enter the standard wind-down ritual.
  await phoneEval("(() => { const card = [...document.querySelectorAll('.night-mode-card')].find(c => c.querySelector('.night-mode-name').textContent === 'Full Shutdown'); if (card) card.click(); })()");
  await wait(200);
  await waitFor(() => phoneEval("document.getElementById('night-mode-backdrop').classList.contains('show')"), 'Full Shutdown detail did not open');
  await check('C2: Full Shutdown detail shows standard ritual', async () => {
    const ritual = await phoneEval("nmDetailMeta.textContent");
    assert(ritual.includes('Standard wind-down'), ritual);
  });
  await phone.setContentSize(390, 844);
  await phoneEval('window.scrollTo(0,0)');
  await settleSheets();
  await capture('c2-full-shutdown-detail');
  await waitFor(() => phoneEval("stateIsAuthoritative() && !nmDetailStart.disabled"), 'Full Shutdown Start button not enabled');
  const ritualStartBefore = commandLog.length;
  await phoneEval("nmDetailStart.click()");
  await waitFor(() => commandLog.length === ritualStartBefore + 1 && commandLog[ritualStartBefore]?.action === 'startNightMode', 'Full Shutdown command did not reach main');
  // Remote-originated rituals fast-forward through the whole guided sequence
  // (fix/v11.1.1-night-mode-remote-ritual) -- nobody is at the desktop to
  // click through it, so the ritual must complete on its own and land on the
  // real countdown, not get stuck "active" forever. Checked via the receipt
  // rather than the desktop renderer's own `state` mirror: emitTimerUpdate()
  // never includes nightModeId/nightModeTitle in its payload (pre-existing,
  // separate from this fix -- only broadcastCompanionState(), used by the
  // phone, carries that field), so the desktop's own `state.nightModeId` is
  // always undefined regardless of this fix.
  await waitFor(async () => {
    const ritual = await desktopEval("(async () => window.electronAPI.ritualState())()");
    const value = await desktopEval("({ running: state.running, action: state.action })");
    const receipt = receipts.getLatestReceipt();
    return ritual && ritual.active === false && value.running === true && value.action === 'shutdown'
      && receipt && receipt.nightModeId === 'full-shutdown' && receipt.nightModeTitle === 'Full Shutdown' && receipt.result === 'running';
  }, 'Full Shutdown from phone did not fast-forward through the ritual to a real countdown');
  await phone.setContentSize(390, 844);
  await phoneEval('window.scrollTo(0,0)');
  await capture('c2-full-shutdown-ritual-completed');
  await desktopEval('window.electronAPI.cancelTimer()');
  await waitFor(() => desktopEval('!state.running && !state.paused'), 'desktop did not cancel the Full Shutdown countdown');

  // Unknown / disabled mode rejection.
  await check('C2: main rejects forged startNightMode with unknown ID', async () => {
    const before = await desktopEval("({ running: state.running, paused: state.paused })");
    await sendRealWebSocketFrame({ action: 'startNightMode', nightModeId: 'forged-unknown-mode' });
    await wait(500);
    const after = await desktopEval("({ running: state.running, paused: state.paused })");
    assert(!before.running && !before.paused && !after.running && !after.paused, JSON.stringify({ before, after }));
  });
  await check('C2: main rejects forged startNightMode with disabled ID', async () => {
    const before = await desktopEval("({ running: state.running, paused: state.paused })");
    await sendRealWebSocketFrame({ action: 'startNightMode', nightModeId: 'school-night' });
    await wait(500);
    const after = await desktopEval("({ running: state.running, paused: state.paused })");
    assert(!before.running && !before.paused && !after.running && !after.paused, JSON.stringify({ before, after }));
  });
  await check('C2: forged startNightMode cannot smuggle timer options or force flags', async () => {
    const before = commandLog.length;
    await sendRealWebSocketFrame({ action: 'startNightMode', nightModeId: 'quick-sleep', timerAction: 'logout', durationSeconds: 9999, dryRun: true, forceShutdown: true, startOrigin: 'companion-night-mode' });
    await waitFor(() => commandLog.length === before + 1 && commandLog[before]?.action === 'startNightMode', 'forged startNightMode did not reach validation');
    const accepted = commandLog[before];
    assert(JSON.stringify(accepted) === JSON.stringify({ action: 'startNightMode', nightModeId: 'quick-sleep' }), JSON.stringify(accepted));
  });

  // Active-run guard: remote Night Mode start is allowed only while the desktop is fully idle.
  async function ensureIdle() {
    await desktopEval('window.electronAPI.cancelTimer && window.electronAPI.cancelTimer()');
    await desktopEval('window.electronAPI.ritualCancel && window.electronAPI.ritualCancel()');
    await waitFor(() => desktopEval('!state.running && !state.paused'), 'desktop did not return to idle');
  }

  await check('C2: startNightMode rejected while a countdown is active', async () => {
    await ensureIdle();
    await desktopEval(`window.electronAPI.startTimer(${JSON.stringify({ durationSeconds: 600, action: 'sleep', dryRun: true, source: 'local' })})`);
    await waitFor(() => desktopEval('state.running === true && !state.paused'), 'desktop countdown did not start');
    const receiptsBefore = receipts.listReceipts().length;
    await sendRealWebSocketFrame({ action: 'startNightMode', nightModeId: 'full-shutdown' });
    await wait(500);
    const value = await desktopEval("({ running: state.running, paused: state.paused, action: state.action, remaining: state.remainingSeconds })");
    assert(value.running && !value.paused && value.action === 'sleep' && value.remaining <= 600, JSON.stringify(value));
    assert(receipts.listReceipts().length === receiptsBefore, 'receipt count changed while active');
    await ensureIdle();
  });

  await check('C2: startNightMode rejected while a countdown is paused', async () => {
    await ensureIdle();
    await desktopEval(`window.electronAPI.startTimer(${JSON.stringify({ durationSeconds: 600, action: 'sleep', dryRun: true, source: 'local' })})`);
    await waitFor(() => desktopEval('state.running === true && !state.paused'), 'desktop countdown did not start');
    await desktopEval('window.electronAPI.pauseTimer()');
    await waitFor(() => desktopEval('state.paused === true'), 'desktop countdown did not pause');
    const receiptsBefore = receipts.listReceipts().length;
    await sendRealWebSocketFrame({ action: 'startNightMode', nightModeId: 'full-shutdown' });
    await wait(500);
    const value = await desktopEval("({ running: state.running, paused: state.paused, action: state.action })");
    assert(value.paused && value.action === 'sleep', JSON.stringify(value));
    assert(receipts.listReceipts().length === receiptsBefore, 'receipt count changed while paused');
    await ensureIdle();
  });

  await check('C2: startNightMode rejected while a ritual is active', async () => {
    await ensureIdle();
    // source:'local' (not 'remote') deliberately -- this simulates someone
    // physically at the desktop mid-way through the guided overlay, still on
    // step one. A remote-originated ritual now fast-forwards to completion
    // instantly (fix/v11.1.1-night-mode-remote-ritual), so it can no longer
    // be used to hold the ritual open for this guard check.
    await desktopEval(`window.electronAPI.startTimer(${JSON.stringify({ durationSeconds: 3600, action: 'shutdown', nightModeId: 'full-shutdown', startOrigin: 'companion-night-mode', source: 'local' })})`);
    await waitFor(async () => {
      const ritual = await desktopEval("(async () => window.electronAPI.ritualState())()");
      return ritual && ritual.active === true;
    }, 'desktop ritual did not start');
    const receiptsBefore = receipts.listReceipts().length;
    await sendRealWebSocketFrame({ action: 'startNightMode', nightModeId: 'quick-sleep' });
    await wait(500);
    const ritual = await desktopEval("(async () => window.electronAPI.ritualState())()");
    const value = await desktopEval("({ running: state.running, paused: state.paused })");
    assert(ritual && ritual.active === true && !value.running && !value.paused, JSON.stringify({ ritual, value }));
    assert(receipts.listReceipts().length === receiptsBefore, 'receipt count changed while ritual active');
    await ensureIdle();
  });

  await check('F-05: authenticated duplicate generic start is rejected without superseding the active run', async () => {
    await ensureIdle();
    const initial = await desktopEval(`window.electronAPI.startTimer(${JSON.stringify({ durationSeconds: 600, action: 'shutdown', dryRun: true, source: 'manual' })})`);
    assert(initial.success === true, JSON.stringify(initial));
    await waitFor(() => desktopEval('state.running === true && !state.paused'), 'desktop did not start F-05 baseline run');
    const before = await desktopEval('({ remaining: state.remainingSeconds, total: state.totalSeconds, action: state.action, dryRun: state.dryRun })');
    const receiptsBefore = receipts.listReceipts().length;
    const reply = await sendRealWebSocketFrameForReply({ action: 'start', durationSeconds: 60, timerAction: 'shutdown' }, 'commandResult');
    await wait(400);
    const after = await desktopEval('({ running: state.running, paused: state.paused, remaining: state.remainingSeconds, total: state.totalSeconds, action: state.action, dryRun: state.dryRun })');
    const receiptsAfter = receipts.listReceipts().length;
    assert(reply.success === false && reply.code === 'RUN_ACTIVE', JSON.stringify(reply));
    assert(reply.state && reply.state.running === true && reply.state.totalSeconds === 600, JSON.stringify(reply.state));
    assert(after.running && !after.paused && after.total === before.total && after.action === before.action && after.dryRun === before.dryRun, JSON.stringify({ before, after }));
    assert(after.remaining <= before.remaining && after.remaining > before.remaining - 3, JSON.stringify({ before, after }));
    assert(receiptsAfter === receiptsBefore, `duplicate start created ${receiptsAfter - receiptsBefore} receipt(s)`);
    await ensureIdle();
  });

  await check('C2: two simultaneous authenticated clients create at most one run', async () => {
    await ensureIdle();
    const before = receipts.listReceipts().length;
    await Promise.all([
      sendRealWebSocketFrame({ action: 'startNightMode', nightModeId: 'quick-sleep' }),
      sendRealWebSocketFrame({ action: 'startNightMode', nightModeId: 'quick-sleep' })
    ]);
    await waitFor(() => desktopEval("state.running === true && state.action === 'sleep' && state.remainingSeconds <= 900"), 'desktop did not start exactly one countdown');
    const value = await desktopEval("({ running: state.running, paused: state.paused, action: state.action, remaining: state.remainingSeconds })");
    const after = receipts.listReceipts().length;
    assert(value.running && value.action === 'sleep' && value.remaining <= 900, JSON.stringify(value));
    assert(after === before + 1, `expected exactly one new receipt, got ${after - before}`);
    await ensureIdle();
  });

  // ── C2: desktop remains authoritative over phone-initiated Dry Run ──
  // (fix/v11.1.1-phone-dry-run-authority) The phone protocol never carries a
  // dryRun field — validateCompanionMessage strips it — so these checks prove
  // the desktop's own settingsStore.app.dryRun decides policy, not the client,
  // and that a forged dryRun in a raw WS frame cannot move that policy either way.
  const appSettingsModule = require(path.join(electronRoot, 'settings.js'));

  await check('C2: forged dryRun:false from phone cannot disable desktop Dry Run (policy ON)', async () => {
    assert(appSettingsModule.getSection('app').dryRun === true, 'test precondition: desktop Dry Run should be ON here');
    await ensureIdle();
    await sendRealWebSocketFrame({ action: 'startNightMode', nightModeId: 'quick-sleep', dryRun: false });
    await waitFor(() => desktopEval('state.running === true'), 'forged-payload run did not start');
    const value = await desktopEval('state.dryRun');
    assert(value === true, `forged dryRun:false disabled desktop Dry Run (state.dryRun=${value})`);
    const receipt = receipts.getLatestReceipt();
    assert(receipt && receipt.dryRun === true, JSON.stringify(receipt));
    await ensureIdle();
  });

  await check('C2: desktop Dry Run OFF makes phone Night Mode start REAL, not the client', async () => {
    appSettingsModule.updateSection('app', { dryRun: false });
    await sendRealWebSocketFrame({ action: 'startNightMode', nightModeId: 'quick-sleep' });
    await waitFor(() => desktopEval('state.running === true'), 'phone-started run did not start after desktop Dry Run OFF');
    const value = await desktopEval('state.dryRun');
    assert(value === false, `run stayed Dry Run despite desktop policy OFF (state.dryRun=${value})`);
    const receipt = receipts.getLatestReceipt();
    assert(receipt && receipt.dryRun === false, JSON.stringify(receipt));
    await ensureIdle();
  });

  await check('C2: forged dryRun:true from phone cannot fake Dry Run while desktop policy is OFF', async () => {
    assert(appSettingsModule.getSection('app').dryRun === false, 'test precondition: desktop Dry Run should be OFF here');
    await sendRealWebSocketFrame({ action: 'startNightMode', nightModeId: 'quick-sleep', dryRun: true });
    await waitFor(() => desktopEval('state.running === true'), 'forged-payload run did not start');
    const value = await desktopEval('state.dryRun');
    assert(value === false, `forged dryRun:true faked desktop Dry Run (state.dryRun=${value})`);
    await ensureIdle();
  });

  await check('C2: phone UI switches to REAL ACTION once desktop Dry Run policy goes OFF', async () => {
    // broadcastCompanionState ticks every 2s; wait for the phone to observe the new policy.
    await waitFor(async () => {
      const value = await phoneEval('latestState && latestState.dryRunPolicy');
      return value === false;
    }, 'phone did not observe desktop Dry Run policy flip to OFF', 4000);
    await phoneEval("(() => { const card = [...document.querySelectorAll('.night-mode-card')].find(c => c.querySelector('.night-mode-name').textContent === 'Quick Sleep'); if (card) card.click(); })()");
    await waitFor(() => phoneEval("document.getElementById('night-mode-backdrop').classList.contains('show')"), 'detail did not open for dry-run-off UI check');
    const runType = await phoneEval('nmDetailRunType.textContent');
    const banner = await phoneEval("document.getElementById('idle-safety-banner').textContent");
    assert(runType.includes('REAL ACTION'), runType);
    assert(banner.includes('REAL ACTION'), banner);
    await phoneEval("document.getElementById('nm-detail-close')?.click()");
  });

  // Restore Dry Run ON to match this harness's seeded settings.json for the remaining tests.
  appSettingsModule.updateSection('app', { dryRun: true });
  await waitFor(async () => {
    const value = await phoneEval('latestState && latestState.dryRunPolicy');
    return value === true;
  }, 'phone did not observe desktop Dry Run policy restored to ON', 4000);

  // ── C2: per-generation catalogue refresh ──
  await phoneEval("(() => { if (!document.getElementById('night-mode-grid').classList.contains('visible')) document.getElementById('night-mode-toggle').click(); })()");
  await waitFor(() => phoneEval("document.getElementById('night-mode-grid').classList.contains('visible')"), 'grid did not open for refresh tests');

  const getNmTestState = () => phoneEval('window.__nightModeTest.getState()');
  const injectCatalogue = (modes, generation) => phoneEval(`window.__nightModeTest.injectCatalogueReply(${JSON.stringify(modes)}, ${generation})`);

  await check('C2: first authenticated socket requests catalogue once', async () => {
    const state = await getNmTestState();
    assert(state.catalogueRequestedGeneration === state.socketGeneration, 'catalogue not requested for current generation');
    assert(state.catalogueAcceptedGeneration === state.socketGeneration, 'catalogue not accepted for current generation');
  });

  await check('C2: repeated state frames on same socket do not request catalogue again', async () => {
    const before = await getNmTestState();
    companion.broadcast({ type: 'state', running: false, paused: false, remainingSeconds: 0, totalSeconds: 0, action: 'shutdown', timerName: 'Last Call', pcName: os.hostname(), dryRun: false });
    await wait(500);
    const after = await getNmTestState();
    assert(after.catalogueRequestedGeneration === before.catalogueRequestedGeneration, 'catalogue requested again on state frame');
  });

  await check('C2: replacement socket requests fresh catalogue even when cache is non-empty', async () => {
    const before = await getNmTestState();
    assert(before.nmCatalogueLength >= 4, 'catalogue cache should be non-empty');
    await companion.stop();
    await wait(500);
    await companion.start({ token, host: '127.0.0.1' });
    await waitFor(async () => {
      const state = await getNmTestState();
      return state.socketGeneration > before.socketGeneration;
    }, 'replacement socket did not open');
    await waitFor(async () => {
      const state = await getNmTestState();
      return state.catalogueRequestedGeneration === state.socketGeneration && state.catalogueAcceptedGeneration === state.socketGeneration;
    }, 'replacement socket did not request/accept catalogue');
  });

  await check('C2: reconnect does not duplicate catalogue cards', async () => {
    const state = await getNmTestState();
    const ready = state.nmCatalogue.filter(m => m.status === 'ready').length;
    const cards = await phoneEval("document.querySelectorAll('.night-mode-card').length");
    assert(cards === ready, `expected ${ready} ready-mode cards, got ${cards}`);
  });

  await check('C2: pending Night Mode start is not replayed on reconnect', async () => {
    await ensureIdle();
    const beforeCount = commandLog.filter(m => m.action === 'startNightMode').length;
    await phoneEval("(() => { const card = [...document.querySelectorAll('.night-mode-card')].find(c => c.querySelector('.night-mode-name').textContent === 'Quick Sleep'); if (card) card.click(); })()");
    await waitFor(() => phoneEval("document.getElementById('night-mode-backdrop').classList.contains('show')"), 'detail did not open for replay test');
    await waitFor(() => phoneEval('stateIsAuthoritative() && !nmDetailStart.disabled'), 'phone not authoritative before start');
    await phoneEval('nmDetailStart.click()');
    await waitFor(() => commandLog.filter(m => m.action === 'startNightMode').length === beforeCount + 1, 'startNightMode command not observed');
    await companion.stop();
    await wait(500);
    assert(commandLog.filter(m => m.action === 'startNightMode').length === beforeCount + 1, 'command count changed after disconnect');
    await companion.start({ token, host: '127.0.0.1' });
    await waitFor(() => phoneEval('stateIsAuthoritative()'), 'phone did not reconnect');
    await wait(500);
    assert(commandLog.filter(m => m.action === 'startNightMode').length === beforeCount + 1, 'startNightMode was replayed after reconnect');
    await ensureIdle();
    await phoneEval("document.getElementById('nm-detail-close')?.click()");
  });

  await check('C2: old-socket catalogue reply is ignored', async () => {
    const state = await getNmTestState();
    const oldGen = state.socketGeneration - 1;
    const beforeLength = state.nmCatalogueLength;
    await injectCatalogue([{ id: 'old-fake', version: 99, title: 'Old Fake', subtitle: '', artworkId: 'quick-sleep', status: 'ready', availability: { supported: true, reason: null }, durationSeconds: 60, action: 'sleep', ritualId: 'none', tags: [] }], oldGen);
    await wait(200);
    const after = await getNmTestState();
    assert(after.catalogueAcceptedGeneration === state.catalogueAcceptedGeneration, 'accepted old generation reply');
    assert(after.nmCatalogueLength === beforeLength, `catalogue length changed from ${beforeLength} to ${after.nmCatalogueLength}`);
  });

  await check('C2: current-socket catalogue reply replaces old list atomically', async () => {
    const state = await getNmTestState();
    const gen = state.socketGeneration;
    const fake = [{ id: 'current-fake', version: 1, title: 'Current Fake', subtitle: '', artworkId: 'quick-sleep', status: 'ready', availability: { supported: true, reason: null }, durationSeconds: 60, action: 'sleep', ritualId: 'none', tags: [] }];
    await injectCatalogue(fake, gen);
    await wait(200);
    const after = await getNmTestState();
    assert(after.catalogueAcceptedGeneration === gen, 'accepted generation not updated');
    assert(after.nmCatalogueLength === 1, `expected single mode, got ${after.nmCatalogueLength}`);
    const cards = await phoneEval("document.querySelectorAll('.night-mode-card').length");
    assert(cards === 1, `expected 1 card, got ${cards}`);
    // Restore real catalogue.
    await companion.stop();
    await wait(500);
    await companion.start({ token, host: '127.0.0.1' });
    await waitFor(async () => (await getNmTestState()).nmCatalogueLength >= 4, 'real catalogue not restored');
  });

  await check('C2: removed mode clears open selection', async () => {
    await phoneEval("(() => { const card = [...document.querySelectorAll('.night-mode-card')].find(c => c.querySelector('.night-mode-name').textContent === 'Quick Sleep'); if (card) card.click(); })()");
    await waitFor(() => phoneEval("document.getElementById('night-mode-backdrop').classList.contains('show')"), 'Quick Sleep detail did not open');
    const state = await getNmTestState();
    const gen = state.socketGeneration;
    const withoutQuickSleep = state.nmCatalogue.filter(m => m.id !== 'quick-sleep');
    await injectCatalogue(withoutQuickSleep, gen);
    await wait(200);
    const after = await getNmTestState();
    assert(after.nmSelectedId === null, 'selected mode not cleared after removal');
    const closed = await phoneEval("!document.getElementById('night-mode-backdrop').classList.contains('show')");
    assert(closed, 'detail not closed after mode removal');
    // Restore real catalogue for the next test.
    await companion.stop();
    await wait(500);
    await companion.start({ token, host: '127.0.0.1' });
    await waitFor(async () => (await getNmTestState()).nmCatalogueLength >= 4, 'real catalogue not restored after removal test');
  });

  await check('C2: newly disabled mode clears actionable confirmation', async () => {
    await waitFor(() => phoneEval("[...document.querySelectorAll('.night-mode-card')].some(c => c.querySelector('.night-mode-name').textContent === 'Quick Sleep')"), 'Quick Sleep card not present for disabled test');
    const state = await getNmTestState();
    const gen = state.socketGeneration;
    const disabledQuickSleep = state.nmCatalogue.map(m => m.id === 'quick-sleep' ? { ...m, status: 'coming_soon', availability: { supported: false, reason: 'Test disabled' } } : m);
    await phoneEval("(() => { const card = [...document.querySelectorAll('.night-mode-card')].find(c => c.querySelector('.night-mode-name').textContent === 'Quick Sleep'); if (card) card.click(); })()");
    await waitFor(() => phoneEval("document.getElementById('night-mode-backdrop').classList.contains('show')"), 'Quick Sleep detail did not open for disabled test');
    await injectCatalogue(disabledQuickSleep, gen);
    await wait(200);
    const after = await getNmTestState();
    assert(after.nmSelectedId === null, 'selected mode not cleared after disable');
    const closed = await phoneEval("!document.getElementById('night-mode-backdrop').classList.contains('show')");
    assert(closed, 'detail not closed after mode disabled');
    const folded = await phoneEval("({ card: [...document.querySelectorAll('.night-mode-card')].some(c => c.querySelector('.night-mode-name').textContent === 'Quick Sleep'), listed: document.getElementById('nm-unavailable').textContent.includes('Quick Sleep'), reason: document.getElementById('nm-unavailable').textContent.includes('Test disabled') })");
    assert(!folded.card && folded.listed && folded.reason, `newly disabled Quick Sleep must leave the cards for #nm-unavailable: ${JSON.stringify(folded)}`);
  });

  await check('C2: catalogue refresh does not alter active desktop timer state', async () => {
    await ensureIdle();
    await desktopEval(`window.electronAPI.startTimer(${JSON.stringify({ durationSeconds: 600, action: 'sleep', dryRun: true, source: 'local' })})`);
    await waitFor(() => desktopEval('state.running === true && !state.paused && state.action === "sleep"'), 'desktop countdown did not start');
    const before = await desktopEval('({ running: state.running, paused: state.paused, action: state.action, remaining: state.remainingSeconds })');
    await companion.stop();
    await wait(500);
    await companion.start({ token, host: '127.0.0.1' });
    await waitFor(() => phoneEval('stateIsAuthoritative()'), 'phone did not reconnect for active-timer refresh test');
    await wait(500);
    const after = await desktopEval('({ running: state.running, paused: state.paused, action: state.action, remaining: state.remainingSeconds })');
    assert(after.running && !after.paused && after.action === 'sleep', JSON.stringify(after));
    assert(after.remaining <= before.remaining, 'timer regressed after refresh');
    await ensureIdle();
  });

  await phoneEval("document.getElementById('nm-detail-close')?.click()");

  // ── C3-A: Additive protocol & idempotency primitives inside Electron runtime ──
  await check('C3-A: protocol primitives and IdempotencyRegistry operate inside Electron runtime', async () => {
    const remoteControl = require(path.join(electronRoot, 'remoteControl.js'));
    const IdempotencyRegistry = require(path.join(electronRoot, 'idempotencyRegistry.js'));
    const reqId = remoteControl.createRequestId();
    assert(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(reqId), `invalid requestId: ${reqId}`);

    const defaultPause = remoteControl.validateCompanionV3Message({ protocolVersion: 3, requestId: reqId, action: 'pause' });
    assert(!defaultPause.ok && defaultPause.reason === remoteControl.REJECTION_REASONS.UNSUPPORTED_ACTION, JSON.stringify(defaultPause));

    const optInPause = remoteControl.validateCompanionV3Message(
      { protocolVersion: 3, requestId: reqId, action: 'pause', forceShutdown: true },
      { enabledActions: ['pause', 'resume'] }
    );
    assert(optInPause.ok && optInPause.command.action === 'pause' && !('forceShutdown' in optInPause.command), JSON.stringify(optInPause));

    const reg = new IdempotencyRegistry({ maxEntries: 1 });
    const first = reg.register(token, reqId, optInPause.command.action, optInPause.canonicalPayload);
    assert(first.state === 'new' && first.ack.status === 'accepted' && first.ack.duplicate === false, JSON.stringify(first.ack));

    const inFlight = reg.register(token, reqId, optInPause.command.action, optInPause.canonicalPayload);
    assert(inFlight.state === 'in_progress_duplicate' && inFlight.ack.duplicate === true, JSON.stringify(inFlight.ack));

    let waiterReceived = null;
    reg.addWaiter(first.record, ack => { waiterReceived = ack; });

    const conflict = reg.register(token, reqId, 'resume', { action: 'resume' });
    assert(conflict.state === 'conflict' && conflict.ack.reason === remoteControl.REJECTION_REASONS.REQUEST_ID_CONFLICT, JSON.stringify(conflict.ack));

    const capHit = reg.register(token, remoteControl.createRequestId(), 'cancel', { action: 'cancel' });
    assert(capHit.state === 'capacity_exceeded' && capHit.ack.reason === remoteControl.REJECTION_REASONS.IDEMPOTENCY_CAPACITY, JSON.stringify(capHit.ack));

    const termAck = remoteControl.createCommandAck({
      requestId: reqId,
      action: 'pause',
      status: remoteControl.ACK_STATUSES.COMPLETED,
      stateRevision: 1
    });
    assert(reg.resolve(token, reqId, termAck) === true, 'resolve failed');
    assert(waiterReceived && waiterReceived.status === 'completed' && waiterReceived.duplicate === true, JSON.stringify(waiterReceived));

    const replay = reg.register(token, reqId, optInPause.command.action, optInPause.canonicalPayload);
    assert(replay.state === 'completed_duplicate' && replay.ack.status === 'completed' && replay.ack.duplicate === true, JSON.stringify(replay.ack));
  });

  // ── C3-B: Live Protocol V3 end-to-end runtime proof ──
  const remoteControl = require(path.join(electronRoot, 'remoteControl.js'));
  async function sendV3Frames(messages, waitMs = 350) {
    return new Promise((resolve, reject) => {
      const ws = openAuthenticatedSocket();
      const frames = [];
      const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('V3 WS session timed out')); }, 6000);
      ws.addEventListener('message', e => { try { frames.push(JSON.parse(String(e.data))); } catch {} });
      ws.addEventListener('authenticated', async () => {
        for (const m of messages) {
          ws.send(JSON.stringify(m));
          await wait(80);
        }
        await wait(waitMs);
        clearTimeout(timer);
        try { ws.close(); } catch {}
        resolve(frames);
      }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('V3 WS error')); }, { once: true });
    });
  }

  await check('C3-B: phone client negotiated Protocol V3 hello and tracks monotonic stateRevision', async () => {
    const st = await getNmTestState();
    assert(st.desktopHello && st.desktopHello.protocol === 3, JSON.stringify(st.desktopHello));
    assert(st.supportsProtocolV3 === true && st.protocolIncompatible === false, JSON.stringify(st));
    assert(Number.isInteger(st.lastStateRevision) && st.lastStateRevision > 0, `expected positive stateRevision, got ${st.lastStateRevision}`);
  });

  await check('C3-B: live V3 start -> duplicate snooze replay adds time once -> conflict rejected -> explicit pause/resume -> cancel', async () => {
    await ensureIdle();
    const startId = remoteControl.createRequestId();
    const startFrames = await sendV3Frames([{ protocolVersion: 3, requestId: startId, action: 'start', timerAction: 'sleep', durationSeconds: 600 }]);
    const startAcks = startFrames.filter(f => f.type === 'commandAck' && f.requestId === startId);
    const startAccepted = startAcks.find(a => a.status === 'accepted');
    const startCompleted = startAcks.find(a => a.status === 'completed');
    assert(startAccepted && startCompleted && startCompleted.stateRevision > startAccepted.stateRevision, JSON.stringify(startAcks));

    // Duplicate snooze replay: send same requestId twice -> adds +300s ONLY ONCE
    const beforeSnooze = await desktopEval('state.remainingSeconds');
    const snoozeId = remoteControl.createRequestId();
    const snoozeFrames = await sendV3Frames([
      { protocolVersion: 3, requestId: snoozeId, action: 'snooze', seconds: 300 },
      { protocolVersion: 3, requestId: snoozeId, action: 'snooze', seconds: 300 },
      // Same requestId with different payload -> conflict
      { protocolVersion: 3, requestId: snoozeId, action: 'snooze', seconds: 900 }
    ]);
    const snoozeAcks = snoozeFrames.filter(f => f.type === 'commandAck' && f.requestId === snoozeId);
    assert(snoozeAcks.some(a => a.status === 'completed' && a.duplicate === false), JSON.stringify(snoozeAcks));
    assert(snoozeAcks.some(a => a.status === 'completed' && a.duplicate === true), JSON.stringify(snoozeAcks));
    assert(snoozeAcks.some(a => a.status === 'rejected' && a.reason === 'request_id_conflict'), JSON.stringify(snoozeAcks));
    const afterSnooze = await desktopEval('state.remainingSeconds');
    assert(afterSnooze >= beforeSnooze + 295 && afterSnooze <= beforeSnooze + 302, `expected single +300s snooze: ${beforeSnooze} -> ${afterSnooze}`);

    // Explicit pause twice with distinct requestIds -> second returns already_paused
    const pause1 = remoteControl.createRequestId();
    const pause2 = remoteControl.createRequestId();
    const resume1 = remoteControl.createRequestId();
    const resume2 = remoteControl.createRequestId();
    const cancel1 = remoteControl.createRequestId();
    const prFrames = await sendV3Frames([
      { protocolVersion: 3, requestId: pause1, action: 'pause' },
      { protocolVersion: 3, requestId: pause2, action: 'pause' },
      { protocolVersion: 3, requestId: resume1, action: 'resume' },
      { protocolVersion: 3, requestId: resume2, action: 'resume' },
      { protocolVersion: 3, requestId: cancel1, action: 'cancel' }
    ]);
    const ackOf = (id, st) => prFrames.find(f => f.type === 'commandAck' && f.requestId === id && f.status === st);
    const p1Done = ackOf(pause1, 'completed');
    const p2Rej = ackOf(pause2, 'rejected');
    const r1Done = ackOf(resume1, 'completed');
    const r2Rej = ackOf(resume2, 'rejected');
    const c1Done = ackOf(cancel1, 'completed');
    assert(p1Done && p2Rej?.reason === 'already_paused', JSON.stringify({ p1Done, p2Rej }));
    assert(r1Done && r2Rej?.reason === 'already_running', JSON.stringify({ r1Done, r2Rej }));
    assert(c1Done && p1Done.stateRevision < r1Done.stateRevision && r1Done.stateRevision < c1Done.stateRevision, JSON.stringify({ p1Done, r1Done, c1Done }));
    await ensureIdle();
  });

  await check('C3-B: live V3 rejects idle pause, unknown/unavailable Night Mode, bad protocolVersion/requestId, and forbidden power actions', async () => {
    await ensureIdle();
    const idlePauseId = remoteControl.createRequestId();
    const unknownNmId = remoteControl.createRequestId();
    const disabledNmId = remoteControl.createRequestId();
    const badPvId = remoteControl.createRequestId();
    const forbiddenId = remoteControl.createRequestId();
    const frames = await sendV3Frames([
      { protocolVersion: 3, requestId: idlePauseId, action: 'pause' },
      { protocolVersion: 3, requestId: unknownNmId, action: 'startNightMode', nightModeId: 'no-such-mode' },
      { protocolVersion: 3, requestId: disabledNmId, action: 'startNightMode', nightModeId: 'school-night' },
      { protocolVersion: 4, requestId: badPvId, action: 'cancel' },
      { protocolVersion: 3, requestId: 'bad', action: 'cancel' },
      { protocolVersion: 3, requestId: forbiddenId, action: 'start', timerAction: 'logout', durationSeconds: 600 }
    ]);
    const rejOf = id => frames.find(f => f.type === 'commandAck' && f.requestId === id && f.status === 'rejected');
    assert(rejOf(idlePauseId)?.reason === 'no_active_timer', JSON.stringify(rejOf(idlePauseId)));
    assert(rejOf(unknownNmId)?.reason === 'mode_unknown', JSON.stringify(rejOf(unknownNmId)));
    assert(rejOf(disabledNmId)?.reason === 'mode_unavailable', JSON.stringify(rejOf(disabledNmId)));
    assert(rejOf(badPvId)?.reason === 'unsupported_protocol_version', JSON.stringify(rejOf(badPvId)));
    assert(frames.some(f => f.type === 'commandAck' && f.requestId === 'bad' && f.reason === 'invalid_request_id'), JSON.stringify(frames));
    assert(rejOf(forbiddenId)?.reason === 'invalid_payload', JSON.stringify(rejOf(forbiddenId)));
    const st = await desktopEval('({ running: state.running, paused: state.paused })');
    assert(!st.running && !st.paused, JSON.stringify(st));
  });

  await check('C3-B: legacy unversioned V2 commands remain backward compatible', async () => {
    await ensureIdle();
    await sendRealWebSocketFrame({ action: 'start', timerAction: 'sleep', durationSeconds: 600 });
    await waitFor(() => desktopEval('state.running === true && !state.paused'), 'legacy V2 start did not execute');
    await sendRealWebSocketFrame({ action: 'togglePause' });
    await waitFor(() => desktopEval('state.paused === true'), 'legacy V2 togglePause did not execute');
    await sendRealWebSocketFrame({ action: 'cancel' });
    await waitFor(() => desktopEval('!state.running && !state.paused'), 'legacy V2 cancel did not execute');
  });

  console.log(`\nCompanion V2 Electron proof: ${passed} passed, ${failed} failed`);
  console.log(`Commands observed: ${commandLog.length}`);
  console.log('Real power actions: 0');
  console.log(`Captures: ${captureDir}`);

  phone.destroy();
  app.quit();
  process.exit(failed === 0 ? 0 : 1);
}

if (process.env.LIGHTSOUT_C1_PROOF_CHILD === '1') {
  runElectronProof().catch(error => {
    console.error('Companion V2 proof fatal error:', error.stack || error.message);
    try { require('electron').app.quit(); } catch { /* best effort */ }
    process.exit(1);
  });
} else {
  runParent().catch(error => {
    console.error('Companion V2 proof launcher error:', error.stack || error.message);
    process.exit(1);
  });
}
