#!/usr/bin/env node
/* global state, app, document, getComputedStyle */
'use strict';
// Click sweep: opens the real Electron app on a fresh profile with the QA
// power lock and Test Mode, visits every page (and every Settings section and
// the About panel), and presses every visible, enabled button, toggle and
// tab on it, one at a time. For each control it records whether anything
// happened (the screen changed, a dialog opened, a page changed, a toast
// appeared, focus moved) and whether a page error was thrown.
//
// Nothing can power off (LIGHTS_OUT_QA_POWER_LOCK=1, Test Mode on), no lights
// or Wi-Fi are set up, and controls that open a native file dialog, close the
// window or quit are listed but not pressed.
//
//   node scripts/click-sweep-electron-proof.js [--out DIR] [--only TAB]
// Linux CI/containers: run under xvfb-run -a. Needs Playwright (global is fine).
// Exit code 1 when any control throws a page error or does nothing at all.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PORT = 9341;
const argValue = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const OUT = argValue('--out') ? path.resolve(argValue('--out')) : null;
const ONLY = argValue('--only');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Listed, never pressed: window chrome and anything that opens a native
// file/folder picker (it would block the run waiting for a person).
const SKIP_IDS = new Set(['btn-close', 'btn-minimize', 'btn-maximize', 'btn-mini', 'btn-mini-exit']);
const SKIP_TEXT = /\b(quit|import|export|choose file|browse|save as|open folder|load file|from file|upload|open [a-z ]*file)\b/i;

function electronBinary() {
  const dist = path.join(ROOT, 'node_modules', 'electron', 'dist');
  if (process.platform === 'win32') return path.join(dist, 'electron.exe');
  if (process.platform === 'darwin') return path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron');
  return path.join(dist, 'electron');
}

async function main() {
  let chromium;
  try { ({ chromium } = require('playwright')); } catch { throw new Error('Playwright is needed: npm i -g playwright (no browser download needed).'); }
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lights-out-click-sweep-'));
  const env = { ...process.env, LIGHTS_OUT_SUPPRESS_TRAY: '1', LIGHTS_OUT_QA_POWER_LOCK: '1' };
  delete env.NODE_OPTIONS;
  const args = [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`, '--no-auto-start'];
  if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu', '--password-store=basic');
  const child = spawn(electronBinary(), args, { env, stdio: 'ignore' });
  let browser;
  const results = [];
  try {
    for (let i = 0; i < 60 && !browser; i++) {
      try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); } catch { await wait(500); }
    }
    if (!browser) throw new Error('Lights Out did not open a DevTools port');
    const page = browser.contexts()[0].pages()[0];
    await page.setViewportSize({ width: 1180, height: 820 }).catch(() => {});
    let errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
    page.on('dialog', d => { errors.push(`native dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    await page.waitForFunction(() => typeof state !== 'undefined' && state.settingsLoaded === true, null, { timeout: 30000 });

    // First run in Test Mode.
    await page.waitForSelector('#onboarding', { state: 'visible' });
    await page.click('.onboard-seg[data-onboard-field="action"] [data-value="lock"]');
    await page.click('#onboard-next');
    await page.click('.onboard-mode-choice[data-run-mode="test"]');
    await page.click('#onboard-next');
    await page.click('#onboard-next');
    await page.waitForSelector('#onboarding', { state: 'hidden' });
    if (!(await page.evaluate(() => state.dryRun === true))) throw new Error('Test Mode did not turn on; refusing to sweep');

    const settle = async () => {
      // Close whatever the last press opened, stop any Test Mode run, and
      // drop unsaved Settings edits, so each press starts from a clean page.
      for (let i = 0; i < 3; i++) await page.keyboard.press('Escape').catch(() => {});
      await page.evaluate(async () => {
        const vis = el => el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
        if (typeof state !== 'undefined' && (state.running || state.paused)) {
          const stop = document.getElementById('btn-stop');
          if (vis(stop)) stop.click();
        }
        document.querySelectorAll('dialog[open]').forEach(d => { try { d.close(); } catch { /* ignore */ } });
        // Toasts sit over the page for a few seconds; clear them so they
        // never block the next press.
        document.querySelectorAll('.toast, .notification-toast, .toast-container > *').forEach(t => t.remove());
      }).catch(() => {});
      await wait(250);
      await page.evaluate(() => {
        const vis = el => el && el.getClientRects().length > 0;
        for (const sel of ['#confirm-cancel', '.confirm-cancel', '#settings-discard-cancel']) {
          const b = document.querySelector(sel); if (vis(b)) b.click();
        }
      }).catch(() => {});
    };

    const go = async surface => {
      await settle();
      const [tab, section] = surface.split(':');
      await page.evaluate(t => document.querySelector(`[data-ns-tab="${t}"]`).click(), tab);
      await wait(350);
      if (section) {
        await page.evaluate(s => document.querySelector(`.settings-rail-btn[data-settings-category="${s}"]`)?.click(), section);
        await wait(250);
      }
    };

    // Root the sweep at the open modal (About, Settings) or the visible page.
    const tagControls = surface => page.evaluate(surf => {
      const vis = el => {
        if (!el || !el.isConnected) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return false;
        for (let n = el; n; n = n.parentElement) {
          const cs = getComputedStyle(n);
          if (cs.display === 'none' || cs.visibility === 'hidden' || n.hidden || n.inert) return false;
          if (n.tagName === 'DETAILS' && !n.open && n !== el.closest('details') ) { /* inside closed details */ }
        }
        return true;
      };
      const roots = [...document.querySelectorAll('.modal.active, #ns-panel-set, .ns-main-panel')]
        .filter(vis);
      const root = roots[0] || document.body;
      document.querySelectorAll('[data-sweep]').forEach(e => e.removeAttribute('data-sweep'));
      const list = [];
      let n = 0;
      root.querySelectorAll('button, [role="button"], [role="tab"], [role="switch"], summary, input[type="checkbox"], input[type="radio"], a[href]').forEach(el => {
        if (!vis(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
        const id = `${surf}#${n++}`;
        el.setAttribute('data-sweep', id);
        const label = (el.getAttribute('aria-label') || el.textContent || el.title || el.value || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        list.push({ id, elId: el.id || '', tag: el.tagName.toLowerCase(), type: el.type || '', label, section: (el.closest('section, .settings-section, [data-settings-section]')?.querySelector('h2, h3, h4')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40) });
      });
      return { root: root.id || root.className, list };
    }, surface);

    const snapshot = () => page.evaluate(() => {
      const visCount = [...document.querySelectorAll('body *')].filter(e => e.getClientRects().length > 0).length;
      const text = document.body.innerText;
      let h = 0; for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
      const checks = [...document.querySelectorAll('input[type=checkbox], input[type=radio]')].map(e => e.checked ? 1 : 0).join('');
      const pressed = [...document.querySelectorAll('[aria-pressed], [aria-selected], [aria-checked], [aria-expanded], .active, .is-active, .selected')].map(e => `${e.getAttribute('aria-pressed')}${e.getAttribute('aria-selected')}${e.getAttribute('aria-checked')}${e.getAttribute('aria-expanded')}${e.className}`).join('|');
      let p = 0; for (let i = 0; i < pressed.length; i++) p = (p * 31 + pressed.charCodeAt(i)) | 0;
      return { visCount, h, checks, p, focus: document.activeElement?.id || document.activeElement?.tagName, tab: typeof app !== 'undefined' ? app.nsActiveTab : '' };
    });

    const surfaces = ['lib', 'lights', 'modes', 'sch', 'stats', 'help'];
    // Settings sections, read from the Settings nav.
    await go('set');
    const sections = await page.evaluate(() => [...document.querySelectorAll('.settings-rail-btn[data-settings-category]')].map(b => b.getAttribute('data-settings-category')).filter(Boolean));
    for (const s of sections) surfaces.push(`set:${s}`);
    await settle();

    for (const surface of surfaces) {
      if (ONLY && !surface.startsWith(ONLY)) continue;
      await go(surface);
      if (OUT) await page.screenshot({ path: path.join(OUT, `${surface.replace(':', '-')}.png`) });
      const { root, list } = await tagControls(surface);
      console.log(`\n== ${surface} (${root}): ${list.length} controls`);
      for (const c of list) {
        const r = { surface, ...c };
        if (SKIP_IDS.has(c.elId) || SKIP_TEXT.test(c.label)) {
          r.result = 'skipped';
          results.push(r);
          continue;
        }
        await go(surface);
        // Tags are lost when a page re-renders; re-tag and find by position.
        let found = await page.$(`[data-sweep="${c.id}"]`);
        if (!found) { await tagControls(surface); found = await page.$(`[data-sweep="${c.id}"]`); }
        if (!found) { r.result = 'gone'; results.push(r); continue; }
        errors = [];
        const before = await snapshot();
        try {
          await found.click({ timeout: 2500 });
        } catch (e) {
          r.result = 'unclickable';
          r.detail = (e.message.split('\n').find(l => /intercepts pointer events|not visible|outside of the viewport/.test(l)) || e.message.split('\n')[0]).trim();
          results.push(r);
          continue;
        }
        await wait(600);
        const after = await snapshot();
        const changed = before.h !== after.h || before.visCount !== after.visCount || before.checks !== after.checks || before.p !== after.p || before.tab !== after.tab;
        r.result = errors.length ? 'error' : changed ? 'ok' : 'no-visible-effect';
        if (errors.length) r.detail = errors.slice(0, 3).join(' | ');
        if (!changed && before.focus !== after.focus) r.result = 'focus-only';
        results.push(r);
        if (r.result !== 'ok') console.log(`  ${r.result.padEnd(18)} ${c.elId || c.tag} "${c.label}" ${r.detail || ''}`);
      }
    }
  } finally {
    try { await browser?.close(); } catch { /* ignore */ }
    child.kill();
  }
  const count = k => results.filter(r => r.result === k).length;
  console.log(`\nclick sweep: ${results.length} controls, ok ${count('ok')}, no visible effect ${count('no-visible-effect')}, focus only ${count('focus-only')}, errors ${count('error')}, unclickable ${count('unclickable')}, skipped ${count('skipped')}`);
  if (OUT) fs.writeFileSync(path.join(OUT, 'click-sweep.json'), JSON.stringify(results, null, 2));
  if (count('error') || count('no-visible-effect')) process.exitCode = 1;
}

main().catch(e => { console.error(e.message || e); process.exit(1); });
