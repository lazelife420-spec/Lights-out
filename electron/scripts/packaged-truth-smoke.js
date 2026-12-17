'use strict';

const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const {
  assertOwnedEndpoint,
  exerciseNavContract,
  waitForAuthoritativeReadiness
} = require('./packaged-proof-readiness');
const {
  attachCleanupDiagnostics,
  cleanupOwnedResources,
  injectFailure,
  rendererRedactionInstallExpression,
  rendererRedactionRestoreExpression,
  sanitizeValue,
  verifyOwnedCleanup
} = require('./proof-lifecycle');
const { requirePackagedArtifact } = require('./packaged-artifact-resolver');
const companionNetwork = require('../companionNetwork');

const execFileAsync = promisify(execFile);

const { executable, proofDir } = requirePackagedArtifact();
// This smoke always launches the packaged app under the QA power lock, and
// since 11.8.0 a QA run never listens on the LAN, opens firewall rules or joins
// Family LAN: a saved "Same Wi-Fi" falls back to "This PC only". So every lane
// proves the local contract. The default lane still asks for Same Wi-Fi, which
// proves the fallback: the app must bind 127.0.0.1 only and leave the firewall
// untouched. --local-only asks for This PC only directly.
const requestedMode = process.argv.includes('--local-only') ? 'local' : 'wifi';
const localOnly = true;
const captureUiLayouts = process.argv.includes('--ui-layouts');
const lifecycleStartedAt = Date.now();
const lifecycle = [];

function progress(message) {
  lifecycle.push({ event: message, elapsedMs: Date.now() - lifecycleStartedAt });
  process.stderr.write(`[packaged-truth] ${message}\n`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, { agent: false }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
      });
    }).on('error', reject);
  });
}

async function firewallSnapshot() {
  if (process.platform !== 'win32') return [];
  const command = require('../companionFirewall').snapshotOwnedRulesCommand();
  const encodedCommand = Buffer.from(command, 'utf16le').toString('base64');
  const result = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand], {
    windowsHide: true,
    timeout: 15000,
    env: { ...process.env, PSModulePath: '' }
  });
  const parsed = JSON.parse(result.stdout.trim() || '[]');
  return (Array.isArray(parsed) ? parsed : [parsed]).sort((a, b) => a.Name.localeCompare(b.Name));
}

// With a pid: the exact pair the running candidate owns. Rule names are per
// executable (companionFirewall.ruleNamesForExecutable), so the pid only says
// "the candidate is running"; without one: every rule scoped to the candidate.
function ownedFirewallRules(rules, pid) {
  const own = require('../companionFirewall').ruleNamesForExecutable(executable);
  const ownNames = new Set([own.tcp, own.udp]);
  return rules.filter(rule =>
    path.normalize(rule.Program || '').toLowerCase() === path.normalize(executable).toLowerCase()
    && (!pid || ownNames.has(rule.Name))
  );
}

function assertOtherFirewallRulesUnchanged(rules, baseline, pid) {
  const names = new Set(ownedFirewallRules(rules, pid).map(rule => rule.Name));
  assert.deepEqual(rules.filter(rule => !names.has(rule.Name)), baseline, 'proof changed another instance\'s firewall rules');
}

async function removeFirewallRules(ruleNames) {
  if (process.platform !== 'win32' || !ruleNames?.length) return;
  const encodedNames = Buffer.from(JSON.stringify(ruleNames), 'utf8').toString('base64');
  const command = `$ProgressPreference = 'SilentlyContinue'; $names = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedNames}'))); foreach ($name in @($names)) { $rule = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue; if ($rule) { $rule | Remove-NetFirewallRule -ErrorAction Stop } }; exit 0`;
  const encodedCommand = Buffer.from(command, 'utf16le').toString('base64');
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand], {
    windowsHide: true,
    timeout: 15000,
    env: { ...process.env, PSModulePath: '' }
  });
}

async function countFirewallRules(ruleNames) {
  if (process.platform !== 'win32' || !ruleNames?.length) return 0;
  const encodedNames = Buffer.from(JSON.stringify(ruleNames), 'utf8').toString('base64');
  const command = `$ProgressPreference = 'SilentlyContinue'; $names = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedNames}'))); $count = 0; foreach ($name in @($names)) { $count += @(Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue).Count }; Write-Output $count; exit 0`;
  const encodedCommand = Buffer.from(command, 'utf16le').toString('base64');
  const result = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand], {
    windowsHide: true,
    timeout: 15000,
    env: { ...process.env, PSModulePath: '' }
  });
  return Number.parseInt(result.stdout.trim(), 10) || 0;
}

async function waitFor(fn, timeoutMs = 15000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  throw lastError || new Error('Timed out waiting for packaged app state');
}

async function proveUiLayouts(cdp) {
  const originalTheme = await cdp.evaluate(`document.body.dataset.theme || ''`);
  const layouts = [];
  try {
    await cdp.click('#nav-lib');
    await new Promise(resolve => setTimeout(resolve, 700));
    const nativeReadiness = await cdp.evaluate(`(() => [...document.querySelectorAll('.rdy-label')].map(el => {
      const range = document.createRange(); range.selectNodeContents(el);
      const ink = range.getBoundingClientRect(); const box = el.getBoundingClientRect();
      return { label: el.textContent, dpr: devicePixelRatio, width: box.width, height: box.height,
        inkWidth: ink.width, inkHeight: ink.height, columns: getComputedStyle(el.parentElement).gridTemplateColumns,
        fits: ink.width <= box.width + 1 && ink.height <= box.height + 1 };
    }))()`);
    fs.writeFileSync(path.join(proofDir, 'ui-native-readiness.json'), JSON.stringify(nativeReadiness, null, 2));
    assert.ok(nativeReadiness.every(label => label.fits), 'readiness labels must fit at native display scaling');
    // Every theme the user can pick (read from the app's own picker), not a
    // hard-coded pair: v11.3.4 shipped a layout fault in four unchecked themes.
    const themes = await uiThemes(cdp);
    for (const theme of themes) {
      await cdp.evaluate(`document.body.dataset.theme = ${JSON.stringify(theme)}`);
      for (const size of [{ width: 900, height: 640 }, { width: 900, height: 800 }, { width: 1280, height: 800 }]) {
        await cdp.command('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: false });
        for (const route of ['lib', 'devices']) {
          await cdp.click('#nav-' + route);
          await new Promise(resolve => setTimeout(resolve, 700));
          const measured = await cdp.evaluate(`(() => {
            const panel = document.getElementById('ns-panel-${route}');
            const boxes = [];
            const rect = el => {
              const b = el.getBoundingClientRect();
              return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height };
            };
            const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
              && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
            for (const card of panel.querySelectorAll('.device-card')) {
              const title = rect(card.querySelector('.device-title-wrap'));
              const status = rect(card.querySelector('.device-status'));
              boxes.push({ id: card.id, title, status, overlaps: overlaps(title, status) });
            }
            const dashboard = document.querySelector('.dashboard');
            const rail = panel.querySelector('.readiness-strip');
            const footerTop = document.querySelector('.app-footer').getBoundingClientRect().top;
            const factOverflow = [...panel.querySelectorAll('.plan-facts dd')].some(el => el.scrollWidth > el.clientWidth + 1);
            const railOverflow = [...panel.querySelectorAll('.rdy-value')].some(el => el.scrollWidth > el.clientWidth + 1);
            return { width: innerWidth, height: innerHeight, boxes, factOverflow, railOverflow,
              railFits: !rail || rail.getBoundingClientRect().bottom <= footerTop + 1,
              horizontalOverflow: dashboard.scrollWidth > dashboard.clientWidth + 1,
              panelOverflow: panel.scrollWidth > panel.clientWidth + 1 };
          })()`);
          assert.equal(measured.horizontalOverflow, false, `${theme} ${size.width}x${size.height} ${route}: dashboard overflow`);
          assert.equal(measured.panelOverflow, false, `${theme} ${size.width}x${size.height} ${route}: panel overflow`);
          assert.equal(measured.factOverflow, false, 'plan facts must fit their columns');
          assert.equal(measured.railOverflow, false, 'readiness values must fit their cells');
          assert.equal(measured.railFits, true, 'the readiness strip must fit above the footer');
          assert.ok(measured.boxes.every(box => !box.overlaps), 'device status overlaps its heading');
          if (route === 'lib') {
            const startVisible = await cdp.evaluate(`(() => {
              const button = document.getElementById('ns-play-btn');
              button.scrollIntoView({ block: 'nearest' });
              const b = button.getBoundingClientRect();
              return b.top >= 0 && b.bottom <= document.querySelector('.app-footer').getBoundingClientRect().top;
            })()`);
            assert.equal(startVisible, true, 'Start must be reachable above the footer');
          }
          const name = `ui-${theme}-${size.width}x${size.height}-${route}.png`;
          await cdp.screenshot(name);
          layouts.push({ theme, ...size, route, screenshot: name, ...measured });
        }
      }
    }
    // After midnight: a plan that ends "· tomorrow" is the longest end-time
    // string, and a daytime CI run never renders it. Only the renderer page's
    // Date is shifted (to 23:50, so the default plan crosses midnight); the
    // app's main process, the system clock and the shipped code are untouched.
    await cdp.command('Emulation.setDeviceMetricsOverride', { width: 900, height: 640, deviceScaleFactor: 1, mobile: false });
    await cdp.click('#nav-lib');
    await cdp.evaluate(RENDERER_CLOCK_AFTER_MIDNIGHT);
    try {
      for (const theme of themes) {
        await cdp.evaluate(`document.body.dataset.theme = ${JSON.stringify(theme)}; typeof render === 'function' && render();`);
        await new Promise(resolve => setTimeout(resolve, 900));
        const late = await cdp.evaluate(`(() => {
          const panel = document.getElementById('ns-panel-lib');
          const out = document.getElementById('plan-out-at');
          const fact = out && out.closest('.plan-fact');
          const next = fact && fact.nextElementSibling;
          const range = document.createRange(); if (out) range.selectNodeContents(out);
          const ink = out ? range.getBoundingClientRect() : null;
          const rail = panel.querySelector('.readiness-strip');
          const footerTop = document.querySelector('.app-footer').getBoundingClientRect().top;
          const dashboard = document.querySelector('.dashboard');
          return { text: out ? out.textContent : '',
            gapToNext: ink && next ? next.getBoundingClientRect().left - ink.right : null,
            factOverflow: [...panel.querySelectorAll('.plan-facts dd')].some(el => el.scrollWidth > el.clientWidth + 1),
            railFits: !rail || rail.getBoundingClientRect().bottom <= footerTop + 1,
            horizontalOverflow: dashboard.scrollWidth > dashboard.clientWidth + 1 };
        })()`);
        const label = `${theme} 900x640 after midnight`;
        assert.match(late.text, /tomorrow/, `${label}: the plan must end tomorrow (renderer clock shift took effect)`);
        assert.equal(late.factOverflow, false, `${label}: plan facts must fit their columns`);
        assert.ok(late.gapToNext === null || late.gapToNext >= 0, `${label}: the end time must not run into Ends with`);
        assert.equal(late.railFits, true, `${label}: the readiness strip must fit above the footer`);
        assert.equal(late.horizontalOverflow, false, `${label}: dashboard overflow`);
        const name = `ui-${theme}-900x640-lib-after-midnight.png`;
        await cdp.screenshot(name);
        layouts.push({ theme, width: 900, height: 640, route: 'lib', clock: 'after-midnight', screenshot: name, ...late });
      }
    } finally {
      await cdp.evaluate(RENDERER_CLOCK_RESTORE);
    }
  } finally {
    await cdp.command('Emulation.clearDeviceMetricsOverride');
    await cdp.evaluate(`document.body.dataset.theme = ${JSON.stringify(originalTheme)}`);
    await cdp.click('#nav-lib');
  }
  return layouts;
}

// The theme picker's own option values; falls back to the two original themes
// if the picker cannot be read, and never accepts an unexpected value.
async function uiThemes(cdp) {
  const values = await cdp.evaluate(`[...document.querySelectorAll('#cz-theme option')].map(o => o.value)`);
  const themes = [...new Set((Array.isArray(values) ? values : []).filter(v => /^[a-z]{2,20}$/.test(v)))];
  assert.ok(themes.length >= 2, 'the theme picker must list at least two themes');
  assert.ok(themes.includes('midnight') && themes.includes('dawn'), 'midnight and dawn stay covered');
  return themes;
}

// Renderer-page-only clock shift for layout proofs. Never shipped to users:
// it is evaluated over CDP by this proof script alone.
const RENDERER_CLOCK_AFTER_MIDNIGHT = `(() => {
  if (!window.__loRealDate) window.__loRealDate = Date;
  const Real = window.__loRealDate;
  const now = new Real();
  const offset = new Real(now.getFullYear(), now.getMonth(), now.getDate(), 23, 50, 0) - now;
  class ShiftedDate extends Real {
    constructor(...args) { if (args.length === 0) super(Real.now() + offset); else super(...args); }
    static now() { return Real.now() + offset; }
  }
  window.Date = ShiftedDate;
  if (typeof render === 'function') render();
  return true;
})()`;
const RENDERER_CLOCK_RESTORE = `(() => { if (window.__loRealDate) window.Date = window.__loRealDate; if (typeof render === 'function') render(); return true; })()`;

class CdpClient {
  constructor(url) {
    this.socket = new globalThis.WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.socket.addEventListener('open', resolve, { once: true });
      this.socket.addEventListener('error', reject, { once: true });
    });
    this.socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        this.consoleErrors.push({
          timestamp: message.params.timestamp,
          text: (message.params.args || []).map(arg => arg.value ?? arg.description ?? arg.type).join(' ')
        });
      }
      if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params.exceptionDetails || {};
        this.pageErrors.push({
          text: details.text || 'Uncaught exception',
          url: details.url || null,
          line: details.lineNumber,
          column: details.columnNumber,
          exception: details.exception?.description || details.exception?.value || null
        });
      }
      if (!message.id || !this.pending.has(message.id)) return;
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    });
  }

  command(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out: ${method}`));
      }, 10000);
      this.pending.set(id, {
        resolve: value => { clearTimeout(timeout); resolve(value); },
        reject: error => { clearTimeout(timeout); reject(error); }
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const response = await this.command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (response.exceptionDetails) {
      console.error('CDP Exception details:', JSON.stringify(response.exceptionDetails, null, 2));
      throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'Runtime evaluation failed');
    }
    return response.result.value;
  }

  async screenshot(name, directory = proofDir) {
    // Capture the finished route, after the page/card entrance transitions.
    await new Promise(resolve => setTimeout(resolve, 650));
    const result = await this.command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, name), Buffer.from(result.data, 'base64'));
    return path.join(directory, name);
  }

  async click(selector) {
    const rect = await this.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element || !element.isConnected) return null;
      element.scrollIntoView({ block: 'center', inline: 'center' });
      const box = element.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    assert.ok(rect, `Missing or detached element: ${selector}`);
    await this.command('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await this.command('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  }

  async moveTo(selector) {
    const point = await this.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element || !element.isConnected) return null;
      const box = element.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + Math.min(box.height / 2, 12) };
    })()`);
    assert.ok(point, `Missing pointer target: ${selector}`);
    await this.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  }

  async pressEscape() {
    const params = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };
    await this.command('Input.dispatchKeyEvent', { type: 'keyDown', ...params });
    await this.command('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
  }

  close() { this.socket.close(); }
}

async function processOwnership(pid, port) {
  if (process.platform !== 'win32') {
    return { spawnedPid: pid, listeningPid: pid, executablePath: executable, commandLine: `--user-data-dir=` };
  }
  const command = `$p = Get-CimInstance Win32_Process -Filter "ProcessId = ${Number(pid)}"; $l = Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction Stop | Select-Object -First 1; [pscustomobject]@{ spawnedPid = [int]$p.ProcessId; listeningPid = [int]$l.OwningProcess; executablePath = [string]$p.ExecutablePath; commandLine = [string]$p.CommandLine } | ConvertTo-Json -Compress`;
  const result = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    windowsHide: true,
    timeout: 15000
  });
  return JSON.parse(result.stdout.trim());
}

async function rendererSnapshot(cdp) {
  return cdp.evaluate(`(() => {
    const proof = window.__desktopUxProof || null;
    if (proof && !proof.generation) {
      Object.defineProperty(proof, 'generation', {
        value: crypto.randomUUID(),
        configurable: false,
        enumerable: true,
        writable: false
      });
    }
    const navItems = Array.from(document.querySelectorAll('.ns-nav-item'));
    // Must list every .ns-nav-item in index.html, in order (guarded by
    // test/e2e-contract.test.js). The Lights page itself is proved by
    // light-control-electron-proof against simulated bulbs, not clicked here.
    const expectedNavIds = ['nav-lib', 'nav-lights', 'nav-modes', 'nav-sch', 'nav-devices', 'nav-stats', 'nav-set', 'nav-help'];
    const navReady = Boolean(
      proof?.ready === true &&
      navItems.length === expectedNavIds.length &&
      expectedNavIds.every(id => navItems.some(item => item.id === id && item.isConnected)) &&
      document.querySelectorAll('.menu-item, .main-menu, .submenu-item').length === 0
    );
    if (proof) proof.navReady = navReady;
    const visiblePanel = Array.from(document.querySelectorAll('.ns-main-panel'))
      .find(panel => getComputedStyle(panel).display !== 'none');
    return {
      generation: proof?.generation || null,
      documentReadyState: document.readyState,
      proofExists: Boolean(proof),
      proofReady: proof?.ready === true,
      proofPhase: proof?.phase || null,
      proofError: proof?.error || null,
      navReady,
      view: document.querySelector('.ns-nav-item[aria-current="page"]')?.dataset?.nsTab || visiblePanel?.id || null,
      openModal: document.querySelector('.modal.active')?.id || null,
      activeNav: document.querySelector('.ns-nav-item.active')?.dataset?.nsTab || null,
      focusedElement: document.activeElement?.id || document.activeElement?.className || document.activeElement?.tagName || null,
      href: location.href
    };
  })()`);
}

async function navState(cdp, navId) {
  return cdp.evaluate(`(() => {
    const item = document.getElementById(${JSON.stringify(navId)});
    const box = item?.getBoundingClientRect();
    const visible = element => Boolean(element && getComputedStyle(element).display !== 'none' &&
      getComputedStyle(element).visibility !== 'hidden' && element.getBoundingClientRect().width > 0 &&
      element.getBoundingClientRect().height > 0);
    return {
      connected: Boolean(item?.isConnected),
      visible: visible(item),
      enabled: Boolean(item && !item.hasAttribute('disabled') && item.getAttribute('aria-disabled') !== 'true'),
      rect: box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null,
      active: Boolean(item?.classList.contains('active')),
      ariaCurrent: item?.getAttribute('aria-current') || null,
      activeModal: document.querySelector('.modal.active')?.id || null,
      menuRemnants: document.querySelectorAll('.menu-item, .main-menu, .submenu-item').length,
      focusedId: document.activeElement?.id || null
    };
  })()`);
}

async function proveNavItem(cdp, readiness, navId, { opensModal = false } = {}) {
  const result = await exerciseNavContract({
    navId,
    readReadiness: async () => {
      const current = await rendererSnapshot(cdp);
      assert.equal(current.generation, readiness.generation, 'renderer generation changed before nav interaction');
      return current;
    },
    readNav: () => navState(cdp, navId),
    clickNav: () => cdp.click(`#${navId}`),
    pressEscape: () => cdp.pressEscape(),
    opensModal
  });
  const after = await rendererSnapshot(cdp);
  assert.equal(after.generation, readiness.generation, 'renderer generation changed during nav interaction');
  return result;
}

async function boundedDiagnostics(cdp, child, debugPort, userData, target, readiness = null) {
  let state = null;
  try { state = await rendererSnapshot(cdp); } catch (error) { state = { evaluationError: error.message }; }
  return {
    executable,
    pid: child?.pid || null,
    cdpPort: debugPort,
    userData,
    rendererUrl: target?.url || state?.href || null,
    windowCount: target?.windowCount ?? null,
    rendererGeneration: state?.generation || readiness?.generation || null,
    documentReadyState: state?.documentReadyState || null,
    proofExists: state?.proofExists ?? false,
    proofReady: state?.proofReady ?? false,
    navReady: state?.navReady ?? false,
    currentView: state?.view || null,
    openModal: state?.openModal || null,
    activeNav: state?.activeNav || null,
    focusedElement: state?.focusedElement || null,
    tonightNav: cdp ? await navState(cdp, 'nav-lib').catch(() => null) : null,
    consoleErrors: cdp?.consoleErrors.slice(-20) || [],
    pageErrors: cdp?.pageErrors.slice(-20) || [],
    lifecycle: lifecycle.slice(-30)
  };
}

async function captureRedactedFailureEvidence(cdp, stagingDirectory) {
  if (!cdp || !stagingDirectory) return { screenshot: null, screenshotStatus: 'skipped-no-renderer' };
  let installed = false;
  try {
    const redaction = await cdp.evaluate(rendererRedactionInstallExpression());
    installed = Boolean(redaction?.confirmed && redaction?.qrMasked);
    if (!installed) {
      return {
        screenshot: null,
        screenshotStatus: 'skipped-redaction-unconfirmed',
        redaction: sanitizeValue(redaction)
      };
    }
    const screenshot = await cdp.screenshot('packaged-truth-failure-redacted.png', stagingDirectory);
    return {
      screenshot,
      screenshotStatus: 'captured-redacted',
      redaction: sanitizeValue(redaction)
    };
  } finally {
    if (installed) {
      try { await cdp.evaluate(rendererRedactionRestoreExpression); } catch {}
    }
  }
}

async function main() {
  const failureStage = process.env.LIGHTS_OUT_PACKAGED_PROOF_FAIL_STAGE || '';
  const resources = {
    tempProfile: null,
    tempProfileOriginal: null,
    blocker: null,
    blockerPort: null,
    cdpPort: null,
    appProcess: null,
    originalAppPid: null,
    browser: null,
    firewallRuleNames: [],
    firewallRuleNamesAtCleanup: [],
    diagnosticStaging: null,
    diagnosticStagingOriginal: null,
    ownedPids: []
  };
  let debugPort;
  let blockedPort;
  let testPort;
  let userData;
  let child;
  let cdp;
  let target;
  let readiness;
  let firewallBefore = [];
  let successReport;
  let primaryError = null;
  let cleanupReport = { cleaned: [], errors: [] };
  let cleanupVerification = { ok: true, leaks: [] };

  try {
    assert.ok(fs.existsSync(executable), `Packaged executable missing: ${executable}`);
    debugPort = await freePort();
    blockedPort = await freePort();
    // The product default (58732) is not guaranteed bindable on every Windows
    // machine -- Hyper-V/WinNAT dynamically reserve ranges that can include it.
    // Binding port 0 asks the OS for an ephemeral port, which by definition
    // falls outside any excluded range. Production's default stays 58732;
    // only this test's own "switch to a configured port" exercise uses testPort.
    testPort = await freePort();
    resources.cdpPort = debugPort;
    resources.blockerPort = blockedPort;

    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-packaged-gate-'));
    resources.tempProfile = userData;
    resources.tempProfileOriginal = userData;
    resources.diagnosticStaging = fs.mkdtempSync(path.join(os.tmpdir(), 'lightsout-packaged-diagnostics-'));
    resources.diagnosticStagingOriginal = resources.diagnosticStaging;
    fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({
      app: { onboarded: true, action: 'sleep', durationSeconds: 900, dryRun: true, forceShutdown: false },
      remoteControl: { enabled: false, mode: 'off' },
      calendar: { builtin: { enabled: true, bedtime: '22:15', days: ['mon', 'tue'], action: 'sleep' } }
    }));
    injectFailure(failureStage, 'after-profile-created');

    resources.blocker = net.createServer();
    firewallBefore = await firewallSnapshot();
    if (!localOnly) assert.equal(ownedFirewallRules(firewallBefore).length, 0, 'candidate already owns firewall rules');
    const assignedIps = Object.values(os.networkInterfaces()).flat()
      .filter(address => address.family === 'IPv4' && !address.internal)
      .map(address => address.address);
    const blockedHost = localOnly ? '127.0.0.1' : companionNetwork.selectLanIp(
      assignedIps, '', await companionNetwork.getDefaultRouteLanIp()
    ).lanIp;
    assert.ok(blockedHost, 'Wi-Fi proof requires a usable LAN address');
    await new Promise((resolve, reject) => {
      resources.blocker.once('error', reject);
      // Windows can permit a wildcard and a specific-interface listener on
      // the same port. Reserve the exact address the companion will bind.
      resources.blocker.listen(blockedPort, blockedHost, resolve);
    });
    injectFailure(failureStage, 'after-blocker-created');

    child = spawn(executable, [
      '--no-auto-start',
      '--desktop-ux-proof',
      `--user-data-dir=${userData}`,
      `--remote-debugging-port=${debugPort}`
    ], {
      cwd: path.dirname(executable),
      windowsHide: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        LIGHTS_OUT_QA_POWER_LOCK: '1',
        LIGHTS_OUT_SUPPRESS_TRAY: '1',
        LIGHTS_OUT_DESKTOP_UX_GATE: '1'
      }
    });
    resources.originalAppPid = child.pid;
    resources.appProcess = {
      child,
      pid: child.pid,
      executable,
      ownershipToken: `--user-data-dir=${userData}`,
      startedAt: Date.now()
    };
    injectFailure(failureStage, 'after-process-launched');

    progress('waiting for renderer target');
    target = await waitFor(async () => {
      const targets = await fetchJson(`http://127.0.0.1:${debugPort}/json/list`);
      const page = targets.find(item => item.type === 'page' && /index\.html/.test(item.url));
      return page ? { ...page, windowCount: targets.filter(item => item.type === 'page').length } : null;
    }, 20000);
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.open();
    resources.browser = cdp;
    await cdp.command('Runtime.enable');
    await cdp.command('Page.enable');
    if (process.env.LIGHTS_OUT_PACKAGED_PROOF_SEED_FAKE_SECRET === '1') {
      await cdp.evaluate(`(() => {
        document.getElementById('remote-url').textContent = 'http://192.0.2.16:62731/?t=SEEDED_FAKE_SECRET';
        document.getElementById('remote-short-code').textContent = 'SEEDED-4821';
        document.getElementById('remote-qr-wrap').innerHTML = '<canvas>SEEDED_FAKE_QR</canvas>';
        return true;
      })()`);
    }
    injectFailure(failureStage, 'after-cdp-connected');
    progress('verifying packaged process and CDP ownership');
    const ownership = await waitFor(() => processOwnership(child.pid, debugPort), 15000);
    assertOwnedEndpoint({
      spawnedPid: child.pid,
      listeningPid: ownership.listeningPid,
      expectedExecutable: executable,
      actualExecutable: ownership.executablePath,
      expectedUserData: userData,
      commandLine: ownership.commandLine
    });
    progress('waiting for authoritative renderer and menu readiness');
    readiness = await waitForAuthoritativeReadiness(
      () => rendererSnapshot(cdp),
      { onMilestone: event => lifecycle.push({ ...event, elapsedMs: Date.now() - lifecycleStartedAt }) }
    );
    assert.equal(target.windowCount, 1, 'packaged proof must attach to exactly one renderer window');
    const migrated = await cdp.evaluate(`electronAPI.getAppSettings()`);
    assert.equal(migrated.app.action, 'sleep');
    assert.equal(migrated.app.durationSeconds, 900);
    assert.equal(migrated.app.lockoutOnDim, false);
    assert.ok(Array.isArray(migrated.calendar.builtin.rules));

    progress('proving production default port is unchanged (58732, read-only, no bind)');
    const initialRemote = await cdp.evaluate(`electronAPI.getRemoteControl()`);
    assert.equal(initialRemote.port, 58732, 'production default companion port must remain 58732');

    progress('proving occupied-port failure');
    await cdp.evaluate(`electronAPI.setRemoteControlPort(${blockedPort})`);
    await cdp.evaluate(`electronAPI.setRemoteControlMode(${JSON.stringify(requestedMode)})`);
    const failed = await waitFor(async () => {
      const state = await cdp.evaluate(`electronAPI.getRemoteControl()`);
      return state.failed && state.failureDetails?.pid ? state : null;
    });
    await cdp.evaluate(`(async () => {
      renderRemoteControl(await electronAPI.getRemoteControl());
      document.getElementById('onboarding').style.display = 'none';
      document.querySelector('[data-ns-tab="set"]').click();
      return true;
    })()`);
    const failureUi = await cdp.evaluate(`(() => ({
      status: document.getElementById('companion-status-pill').textContent,
      detailsDisplay: document.getElementById('companion-pairing-details').style.display,
      qrDisplay: document.getElementById('remote-qr-wrap').style.display,
      url: document.getElementById('remote-url').textContent,
      shortCode: document.getElementById('remote-short-code').textContent,
      error: document.getElementById('remote-startup-error-text').textContent,
      description: document.getElementById('remote-mode-description').textContent
    }))()`);
    assert.equal(failed.errorCode, 'EADDRINUSE');
    assert.equal(failed.failureDetails.pid, process.pid);
    assert.equal(failureUi.status, 'Connection failed');
    assert.equal(failureUi.detailsDisplay, 'none');
    assert.equal(failureUi.qrDisplay, 'none');
    assert.equal(failureUi.url, '');
    assert.equal(failureUi.shortCode, '');
    assert.match(failureUi.error, new RegExp(`PID ${process.pid}`));
    assert.doesNotMatch(`${failureUi.description} ${failureUi.error}`, /reachable/i);
    await cdp.screenshot('occupied-port-failure.png');

    progress('proving retry and default port');
    await new Promise((resolve, reject) => resources.blocker.close(error => error ? reject(error) : resolve()));
    resources.blocker = null;
    const retried = await cdp.evaluate(`electronAPI.retryRemoteControl()`);
    assert.equal(retried.ready, true);
    assert.equal(retried.failed, false);
    await cdp.evaluate(`(async () => { renderRemoteControl(await electronAPI.getRemoteControl()); return true; })()`);
    const recoveredUi = await cdp.evaluate(`(() => ({
      status: document.getElementById('companion-status-pill').textContent,
      detailsDisplay: document.getElementById('companion-pairing-details').style.display,
      hasUrl: Boolean(document.getElementById('remote-url').textContent),
      hasShortCode: Boolean(document.getElementById('remote-short-code').textContent)
    }))()`);
    assert.match(recoveredUi.status, localOnly ? /This PC only/i : /Desktop endpoint ready/);
    if (localOnly) assert.equal(recoveredUi.detailsDisplay, 'none');
    else assert.notEqual(recoveredUi.detailsDisplay, 'none');
    assert.equal(recoveredUi.hasUrl, true);
    assert.equal(recoveredUi.hasShortCode, !localOnly);

    const defaultPort = await cdp.evaluate(`electronAPI.setRemoteControlPort(${testPort})`);
    assert.equal(defaultPort.ready, true);
    assert.equal(defaultPort.port, testPort);
    const firewallDefaultSnapshot = await firewallSnapshot();
    const firewallDefault = localOnly ? firewallDefaultSnapshot : ownedFirewallRules(firewallDefaultSnapshot, child.pid);
    if (localOnly) {
      assert.equal(defaultPort.mode, 'local');
      assert.match(defaultPort.url, /^http:\/\/127\.0\.0\.1:/);
      assert.deepEqual(firewallDefault, firewallBefore, 'local mode changed existing firewall rules');
    } else {
      assertOtherFirewallRulesUnchanged(firewallDefaultSnapshot, firewallBefore, child.pid);
      assert.equal(firewallDefault.length, 2);
      resources.firewallRuleNames = firewallDefault.map(rule => rule.Name).filter(Boolean);
      for (const rule of firewallDefault) {
        assert.equal(rule.Profile, 'Private');
        assert.equal(rule.Direction, 'Inbound');
        assert.equal(rule.Action, 'Allow');
        assert.equal(path.normalize(rule.Program), path.normalize(executable));
      }
      assert.ok(firewallDefault.some(rule => rule.Protocol === 'TCP' && rule.LocalPort === String(testPort)));
      assert.ok(firewallDefault.some(rule => rule.Protocol === 'UDP' && rule.LocalPort === '58733'));
      injectFailure(failureStage, 'after-firewall-rule-created');
    }
    const alternatePort = await cdp.evaluate(`electronAPI.setRemoteControlPort(${blockedPort})`);
    assert.equal(alternatePort.ready, true);
    const firewallAlternateSnapshot = await firewallSnapshot();
    const firewallAlternate = localOnly ? firewallAlternateSnapshot : ownedFirewallRules(firewallAlternateSnapshot, child.pid);
    if (localOnly) {
      assert.deepEqual(firewallAlternate, firewallBefore, 'changing a local port changed existing firewall rules');
    } else {
      assertOtherFirewallRulesUnchanged(firewallAlternateSnapshot, firewallBefore, child.pid);
      assert.equal(firewallAlternate.length, 2);
      resources.firewallRuleNames = firewallAlternate.map(rule => rule.Name).filter(Boolean);
      assert.ok(firewallAlternate.some(rule => rule.Protocol === 'TCP' && rule.LocalPort === String(blockedPort)));
      assert.ok(firewallAlternate.some(rule => rule.Protocol === 'UDP' && rule.LocalPort === '58733'));
    }
    await cdp.evaluate(`electronAPI.setRemoteControlPort(${testPort})`);

    progress('proving widget and notifications');
    const widgetShown = await cdp.evaluate(`electronAPI.toggleWidget()`);
    assert.deepEqual(widgetShown, { success: true, visible: true });
    const widgetHidden = await cdp.evaluate(`electronAPI.toggleWidget()`);
    assert.deepEqual(widgetHidden, { success: true, visible: false });

    const notification = await cdp.evaluate(`(() => {
      // Unread notices the app raised on its own before this step (timing-
      // dependent; run 46195330873 had one). Logged, and the badge is checked
      // relative to them: two identical notices must add exactly one.
      const prior = Number(document.getElementById('notif-badge').textContent) || 0;
      const priorTexts = [...document.querySelectorAll('#notif-list .notif-item')].map(el => el.textContent.trim().slice(0, 120));
      notify('Packaged gate event', 'info');
      notify('Packaged gate event', 'info');
      const before = document.getElementById('notif-badge').textContent;
      document.getElementById('btn-notif').click();
      return {
        prior,
        priorTexts,
        before,
        after: document.getElementById('notif-badge').textContent,
        active: document.getElementById('notif-drawer').classList.contains('active'),
        matches: [...document.querySelectorAll('#notif-list .notif-item')].filter(el => el.textContent.includes('Packaged gate event')).length
      };
    })()`);
    if (notification.prior) progress(`unread notices before the gate's own: ${JSON.stringify(notification.priorTexts)}`);
    assert.equal(notification.before, String(notification.prior + 1), 'two identical notices add one unread');
    assert.equal(notification.after, '');
    assert.equal(notification.active, true);
    assert.equal(notification.matches, 1);
    await cdp.click('#notif-drawer-close');
    await waitFor(() => cdp.evaluate(`!document.getElementById('notif-drawer').classList.contains('active')`));

    progress('proving unified shell nav interaction contract');
    await cdp.evaluate(`window.__desktopUxProof.clearStartInvocations()`);
    const modesNav = await proveNavItem(cdp, readiness, 'nav-modes');
    await cdp.screenshot('night-modes-current-build.png');
    const schNav = await proveNavItem(cdp, readiness, 'nav-sch');
    await cdp.screenshot('schedule-current-build.png');
    const devicesNav = await proveNavItem(cdp, readiness, 'nav-devices');
    await cdp.screenshot('devices-current-build.png');
    const statsNav = await proveNavItem(cdp, readiness, 'nav-stats');
    await cdp.screenshot('proof-current-build.png');
    const libNav = await proveNavItem(cdp, readiness, 'nav-lib');
    await cdp.screenshot('tonight-current-build.png');
    const helpNav = await proveNavItem(cdp, readiness, 'nav-help', { opensModal: true });
    const setNav = await proveNavItem(cdp, readiness, 'nav-set');
    const menuStartInvocations = await cdp.evaluate(`window.__desktopUxProof.getStartInvocations()`);
    const menuPowerActions = await cdp.evaluate(`window.__desktopUxProof.getRealPowerActions()`);
    assert.deepEqual(menuStartInvocations, [], 'nav input triggered the timer shortcut');
    assert.deepEqual(menuPowerActions, [], 'nav proof triggered a real power action');
    injectFailure(failureStage, 'during-proof');

    progress('proving canonical routes and modes');
    await cdp.evaluate(`(() => {
      document.querySelector('[data-ns-tab="lib"]').click();
      return true;
    })()`);
    const before = await cdp.evaluate(`document.querySelector('.ns-nav-item[aria-current="page"]')?.dataset.nsTab`);
    await cdp.click('[data-ns-tab="set"]');
    await waitFor(async () => cdp.evaluate(`document.getElementById('ns-panel-set').style.display !== 'none'`));
    const routes = await cdp.evaluate(`(async () => {
      // Settings is a real panel (applyMainPanelVisibility), not a
      // .active-toggled modal -- visibility is the inline display style.
      const topSettings = document.getElementById('ns-panel-set').style.display !== 'none';
      document.getElementById('modal-close').click();
      await new Promise(resolve => setTimeout(resolve, 300));
      const restored = document.querySelector('.ns-nav-item[aria-current="page"]')?.dataset.nsTab;
      document.querySelector('[data-ns-tab="set"]').click();
      const sideSettings = document.getElementById('ns-panel-set').style.display !== 'none';
      document.getElementById('modal-close').click();
      document.querySelector('[data-ns-tab="modes"]').click();
      return {
        topSettings, restored, sideSettings,
        selected: document.querySelector('.ns-nav-item[aria-current="page"]')?.dataset.nsTab,
        modeTitles: [...document.querySelectorAll('.nm-card .nm-card-title')].map(el => el.textContent.trim()),
        hardStopPresent: document.body.textContent.includes('HARD STOP')
      };
    })()`);
    assert.equal(before, 'lib');
    assert.equal(routes.topSettings, true);
    assert.equal(routes.restored, 'lib');
    assert.equal(routes.sideSettings, true);
    assert.equal(routes.selected, 'modes');
    assert.equal(routes.modeTitles.length, 6);
    assert.equal(routes.hardStopPresent, false);
    await cdp.screenshot('night-modes-route.png');

    const uiLayouts = captureUiLayouts ? await proveUiLayouts(cdp) : [];

    progress('proving off state');
    await cdp.evaluate(`electronAPI.setRemoteControlMode('off')`);
    const off = await cdp.evaluate(`electronAPI.getRemoteControl()`);
    assert.equal(off.ready, false);
    assert.equal(off.url, '');
    const firewallAfter = await firewallSnapshot();
    assert.deepEqual(firewallAfter, firewallBefore, 'companion shutdown changed unrelated firewall rules');

    progress('proving packaged Test Mode timer controls');
    await cdp.click('#nav-lib');
    const started = await cdp.evaluate(`electronAPI.startTimer({ durationSeconds: 120, action: 'sleep', dryRun: true })`);
    assert.equal(started.success, true);
    assert.equal(started.state.dryRun, true);
    await waitFor(() => cdp.evaluate(`state.running && state.dryRun && !state.paused`));
    assert.equal((await navState(cdp, 'nav-lib')).visible, true, 'starting a timer hid the navigation rail');
    await cdp.screenshot('timer-running-current-build.png');
    await cdp.evaluate(`electronAPI.pauseTimer()`);
    await waitFor(() => cdp.evaluate(`state.running && state.paused`));
    const pausedRemaining = await cdp.evaluate(`state.remainingSeconds`);
    await cdp.screenshot('timer-paused-current-build.png');
    await cdp.evaluate(`electronAPI.snoozeTimer(300)`);
    await waitFor(() => cdp.evaluate(`state.paused && state.remainingSeconds === ${pausedRemaining + 300}`));
    await cdp.evaluate(`electronAPI.resumeTimer()`);
    await waitFor(() => cdp.evaluate(`state.running && !state.paused`));
    await cdp.evaluate(`electronAPI.cancelTimer()`);
    await waitFor(() => cdp.evaluate(`!state.running && !state.paused`));
    assert.deepEqual(await cdp.evaluate(`window.__desktopUxProof.getRealPowerActions()`), [], 'timer proof performed a real power action');
    assert.deepEqual(cdp.consoleErrors, [], 'renderer emitted console errors');
    assert.deepEqual(cdp.pageErrors, [], 'renderer emitted uncaught page errors');
    const finalSnapshot = await rendererSnapshot(cdp);
    assert.equal(finalSnapshot.generation, readiness.generation, 'renderer generation changed before proof completion');

    successReport = {
      packaged: true,
      scope: localOnly ? 'local-only; LAN and firewall qualification not run' : 'wifi-and-firewall',
      profiles: { migratedExisting: true, missingDefaultsRestored: true },
      productionDefaultPort: initialRemote.port,
      occupiedPort: { failed: true, ownerPidMatched: true, credentialsHidden: true },
      retry: { ready: true, host: retried.lanIp, port: retried.port },
      defaultPort: { ready: true, port: defaultPort.port },
      firewall: localOnly
        ? { before: firewallBefore.length, after: firewallAfter.length, unchanged: true, lanQualified: false }
        : { before: firewallBefore.length, ownedActive: 2, privateOnly: true, exactProgram: true, alternatePortUpdated: true, after: firewallAfter.length, ownedAfter: 0, otherRulesPreserved: true },
      widget: { shown: true, hidden: true },
      timerControls: { testMode: true, start: true, pause: true, addSeconds: 300, resume: true, cancel: true, railVisible: true },
      uiLayouts,
      notifications: { unreadBeforeOpen: 1, unreadAfterOpen: 0, duplicates: 1 },
      routes: { settingsCanonical: true, restored: routes.restored, modes: routes.modeTitles.length },
      nav: {
        modes: { active: modesNav.activated.active },
        schedule: { active: schNav.activated.active },
        devices: { active: devicesNav.activated.active },
        stats: { active: statsNav.activated.active },
        lib: { active: libNav.activated.active },
        help: { modalOpened: helpNav.opened.activeModal, escapeClosed: helpNav.closed.activeModal },
        settings: { active: setNav.activated.active }
      },
      navSafety: { timerStarts: menuStartInvocations.length, realPowerActions: menuPowerActions.length },
      runtime: {
        pid: child.pid,
        executable,
        userData,
        cdpPort: debugPort,
        rendererUrl: target.url,
        windowCount: target.windowCount,
        generation: readiness.generation,
        proofReady: readiness.proofReady,
        navReady: readiness.navReady,
        consoleErrors: cdp.consoleErrors.length,
        pageErrors: cdp.pageErrors.length,
        lifecycle
      },
      powerActions: 0
    };
  } catch (error) {
    primaryError = error;
    try {
      const liveRules = await firewallSnapshot();
      const exactOwnedNames = (child?.pid ? ownedFirewallRules(liveRules, child.pid) : [])
        .filter(rule => !firewallBefore.some(prior => prior.Name === rule.Name))
        .map(rule => rule.Name)
        .filter(Boolean);
      resources.firewallRuleNames = Array.from(new Set([
        ...resources.firewallRuleNames,
        ...exactOwnedNames
      ]));
    } catch {}
    let evidence = { screenshot: null, screenshotStatus: 'skipped-no-renderer' };
    try {
      evidence = await captureRedactedFailureEvidence(cdp, resources.diagnosticStaging);
    } catch (evidenceError) {
      evidence = {
        screenshot: null,
        screenshotStatus: 'skipped-redaction-error',
        error: evidenceError.message
      };
    }
    const diagnostics = sanitizeValue(
      await boundedDiagnostics(cdp, child, debugPort, userData, target, readiness)
    );
    Object.assign(diagnostics, sanitizeValue(evidence));
    console.error(`[packaged-truth] failure diagnostics\n${JSON.stringify(diagnostics, null, 2)}`);
  } finally {
    progress('cleaning isolated runtime');
    resources.firewallRuleNamesAtCleanup = resources.firewallRuleNames.slice();
    cleanupReport = await cleanupOwnedResources(resources, { removeFirewallRules });
    cleanupVerification = await verifyOwnedCleanup(resources, { countFirewallRules });
  }

  if (primaryError) throw attachCleanupDiagnostics(primaryError, cleanupReport, cleanupVerification);
  if (cleanupReport.errors.length || !cleanupVerification.ok) {
    const cleanupError = new Error('Packaged proof cleanup failed');
    throw attachCleanupDiagnostics(cleanupError, cleanupReport, cleanupVerification);
  }
  successReport.cleanup = {
    ownedProcesses: 0,
    blockerPortFree: true,
    cdpPortFree: true,
    ownedFirewallRules: 0,
    tempProfileRemoved: true,
    diagnosticStagingRemoved: true,
    elapsedMs: cleanupVerification.elapsedMs
  };
  console.log(JSON.stringify(sanitizeValue(successReport), null, 2));
}

main().catch(error => {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
});
