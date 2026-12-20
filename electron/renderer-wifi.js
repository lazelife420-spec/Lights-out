'use strict';
// The Wi-Fi page: what is true now, one button that does the next thing, and
// the setup in three steps. Loaded after renderer-wifi-timers.js; the fields
// are collected and filled in renderer-settings.js, the device rows are drawn
// in renderer-family-remote.js.

// ── Model: no DOM, unit tested ─────────────────────────────────────────────
const WifiPageModel = (() => {
  const ROUTERS = ['netgear', 'asus', 'hitron', 'unifi', 'mikrotik', 'tplink'];
  const devicesText = n => (n === 1 ? '1 device' : `${n} devices`);

  // Which of the three steps are done. config: collectWifiGuardSettings().
  function steps(config) {
    const c = config || {};
    const devices = Math.max((c.deviceMacs || []).length, (c.deviceIps || []).length);
    const picked = Boolean(c.chosen);
    if (c.provider === 'adapter' && picked) return { router: true, signIn: true, devices: true, count: 0, adapter: true, ready: true, next: 0 };
    const signIn = picked && (c.provider === 'webhook' ? /^https?:\/\/\S+/i.test(c.webhookUrl || '')
      : ROUTERS.includes(c.provider) && /^\d{1,3}(\.\d{1,3}){3}$/.test(String(c.routerIp || '').trim()) && Boolean(c.routerPass));
    const ready = picked && signIn && devices > 0;
    return { router: picked, signIn, devices: devices > 0, count: devices, adapter: false, ready, next: !picked ? 1 : !signIn ? 2 : !devices ? 3 : 0 };
  }

  // The words and the button. held: off-times holding devices now.
  // "Off" is said only when the router or an off-time confirmed it.
  function view({ config, blocked = false, asked = false, held = [], busy = '', nightly = false, confirming = false, running = false, clock = iso => iso }) {
    const s = steps(config);
    const who = s.adapter ? 'This PC' : s.count === 1 ? '1 device' : `${s.count} devices`;
    if (busy) return { state: busy === 'off' ? 'off' : 'on', title: busy === 'off' ? 'Turning off…' : 'Turning back on…', sub: 'This can take a few seconds.', button: 'One moment…', act: '', steps: s };
    const back = { button: 'Turn it back on', act: 'restore', steps: s };
    if (blocked) return { state: 'off', title: 'The internet is off', sub: `${who}, until you turn it back on${running ? ', the timer ends' : ''} or Lights Out closes.`, ...back };
    if (held.length) {
      const h = held[0];
      return h.restoreFailed
        ? { state: 'warn', title: 'Still off', sub: `${h.label} is over, but the router did not turn it back on. Trying every minute.`, ...back }
        : { state: 'off', title: 'The internet is off', sub: `${h.label}: ${devicesText(h.devices)}, back on at ${clock(h.endsAt)}.`, ...back };
    }
    if (asked) return { state: 'warn', title: 'Asked to turn off', sub: 'The router did not confirm it. Check one of the devices.', ...back };
    if (!s.ready) {
      const sub = ['', 'Three short steps below, then this button works.', 'Next: sign in to your router.', 'Last step: choose the devices.'][s.next];
      return { state: 'setup', title: s.next === 1 ? 'Not set up yet' : 'Almost ready', sub, button: s.next === 1 ? 'Set it up' : 'Next step', act: 'setup', steps: s };
    }
    if (confirming) return { state: 'ready', title: 'Turn off this PC\u2019s Wi-Fi?', sub: 'This PC goes offline until you press the button again.', button: 'Yes, turn it off', act: 'block', steps: s };
    return { state: 'ready', title: 'Nothing is turned off', sub: `${s.adapter ? 'This PC only' : `${who} ready to turn off`}.${nightly ? ' Turns off every night at wind-down.' : ''}`,
      button: 'Turn it off now', act: s.adapter ? 'confirm' : 'block', steps: s };
  }

  return { steps, view, devicesText };
})();
if (typeof module === 'object' && module.exports) module.exports = WifiPageModel;

// ── The page ───────────────────────────────────────────────────────────────
(() => {
  if (typeof document === 'undefined' || typeof api === 'undefined') return;
  const $ = id => document.getElementById(id);
  const page = $('ns-panel-wifi');
  if (!page) return;
  const setup = $('wifi-setup');
  const main = $('btn-wifi-main');
  const result = $('wifi-test-result');
  const nightly = els.chkWifiBlockDim;
  let busy = '';
  let confirming = false;
  let nightlyWanted = false;
  let setupFolded = false;
  let saveTimer = null;
  let saveChain = Promise.resolve(true);

  const config = () => ({ ...collectWifiGuardSettings(), chosen: Boolean(els.selWifiProvider?.value) });
  const say = (text, tone = '') => { result.textContent = text; result.hidden = !text; result.dataset.tone = tone; };
  const clock = iso => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const guardHeld = () => typeof wifiHeld !== 'undefined' && wifiHeld;

  function render() {
    const c = config();
    const v = WifiPageModel.view({ config: c, blocked: Boolean(window.wifiGuardLive?.blocked), asked: guardHeld(),
      held: window.wifiTimersHeld?.() || [], busy, nightly: Boolean(nightly?.checked), confirming, running: Boolean(typeof state === 'object' && (state?.running || state?.paused)), clock });
    page.dataset.wifi = v.state;
    setTextIfChanged($('wifi-now-title'), v.title);
    setTextIfChanged($('wifi-now-sub'), v.sub);
    setTextIfChanged(main, v.button);
    main.dataset.act = v.act;
    main.setAttribute('aria-disabled', String(Boolean(busy)));
    const s = v.steps;
    for (const [n, done] of [[1, s.router], [2, s.signIn], [3, s.devices]]) {
      const step = $(`wifi-step-${n}`);
      step.classList.toggle('is-done', done);
      step.classList.toggle('is-next', s.next === n);
      step.classList.toggle('is-waiting', s.next > 0 && n > s.next);
    }
    $('wifi-step-2').hidden = s.adapter;
    $('wifi-step-3').hidden = s.adapter;
    const provider = c.chosen ? c.provider : '';
    setTextIfChanged($('wifi-step-2-hint'), !provider ? 'Pick your router first.'
      : provider === 'webhook' ? 'Lights Out sends the devices to this address, and your automation turns them off.'
      : provider === 'hitron' ? 'The user name is usually cusadmin.' : 'The same sign-in you use for the router\u2019s own page.');
    const name = provider === 'webhook' ? 'Webhook' : els.selWifiProvider?.selectedOptions[0]?.textContent.replace(/ \(.*| *:.*/, '') || '';
    setTextIfChanged($('wifi-setup-sum'), !s.ready ? (s.next === 1 ? '3 steps' : `Step ${s.next} of 3`)
      : s.adapter ? 'This PC only' : `${name} \u00b7 ${WifiPageModel.devicesText(s.count)}`);
    renderWifiSelectedSummary();
    const testNote = $('wifi-testmode-note');
    testNote.hidden = !(typeof state === 'object' && state?.dryRun && v.state === 'ready');
    $('sch-wifi-timers').hidden = !s.ready && !(window.plannerWifiTimers?.() || []).length;
    // Folded once when a finished setup is opened, then it is the person's.
    if (!s.ready) setupFolded = false;
  }

  // ── Saving: every change, a moment after it is made ──────────────────────
  // The setup counts as in use once it is complete. "Only this PC" is different:
  // it is in use only after its button or the nightly switch was pressed.
  function settle({ use = false } = {}) {
    const s = WifiPageModel.steps(config());
    const guard = els.chkWifiGuard;
    guard.checked = s.ready && (!s.adapter || use || guard.checked || Boolean(nightly.checked));
    return s;
  }
  function save(options) {
    clearTimeout(saveTimer);
    saveTimer = null;
    settle(options);
    const run = saveChain.then(async () => {
      const sent = collectWifiGuardSettings();
      const note = $('wifi-save-note');
      let saved = null;
      try { saved = await api.saveWifiGuardSettings(sent); } catch { saved = null; }
      const ok = Boolean(saved?.saved);
      setTextIfChanged(note, !ok ? 'Not saved. Change it again to retry.'
        : saved.settings.setupError && sent.routerIp && !saved.settings.configured && WifiPageModel.steps(config()).signIn && /Router address/.test(saved.settings.setupError) ? saved.settings.setupError
        : 'Saved');
      note.dataset.tone = ok ? '' : 'warn';
      if (ok) {
        devicesWifiSettings = saved.settings;
        applyWifiGuardCard();
        if (typeof refreshWindDownFacts === 'function') void refreshWindDownFacts();
        await nameNewDevices(sent.deviceMacs);
        window.refreshWifiTimers?.();
      }
      render();
      return saved;
    });
    saveChain = run.catch(() => null);
    return run;
  }
  function queueSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void save(), 250);
    render();
  }

  // A device picked from the list keeps the name the router gave it.
  const foundNames = new Map();
  const key = mac => String(mac).trim().toLowerCase().replace(/-/g, ':');
  async function nameNewDevices(macs) {
    const names = window.wifiDeviceNames?.() || {};
    const fresh = macs.map(key).filter(mac => foundNames.get(mac) && !names[mac]);
    if (!fresh.length) return;
    for (const mac of fresh) { names[mac] = foundNames.get(mac); foundNames.delete(mac); }
    try { await api.saveWifiDeviceNames(names); } catch { /* a name is only a label */ }
  }

  // ── The nightly switch ───────────────────────────────────────────────────
  const needs = text => { $('wifi-needs').textContent = text; $('wifi-needs').hidden = !text; };
  nightly.addEventListener('change', () => {
    const s = WifiPageModel.steps(config());
    nightlyWanted = nightly.checked && !s.ready;
    if (nightlyWanted) {
      nightly.checked = false;
      needs(`Finish step ${s.next} below first. Then this turns on by itself.`);
      goToStep(s.next);
      return;
    }
    needs('');
    queueSave();
  });
  function retryNightly() {
    if (!nightlyWanted) return;
    const s = WifiPageModel.steps(config());
    if (!s.ready) { needs(`Finish step ${s.next} below first. Then this turns on by itself.`); return; }
    nightlyWanted = false;
    nightly.checked = true;
    needs('');
  }

  // ── The steps ────────────────────────────────────────────────────────────
  function goToStep(n) {
    setup.open = true;
    const step = $(`wifi-step-${n || 1}`);
    step.scrollIntoView({ block: 'center' });
    const field = [...step.querySelectorAll('select, input, button')].find(node => node.getClientRects().length);
    field?.focus({ preventScroll: true });
  }
  async function findRouter({ quiet = false } = {}) {
    const out = $('wifi-find-router-result');
    out.textContent = 'Looking…';
    let found = null;
    try { found = await api.wifiGuardFindRouter(); } catch { found = null; }
    if (!found?.ip) { out.textContent = quiet ? '' : 'Not found. It is usually printed on the router.'; return; }
    els.wifiRouterIp.value = found.ip;
    out.textContent = `Found it: ${found.ip}`;
    retryNightly();
    queueSave();
  }
  const showProvider = () => {
    const p = els.selWifiProvider.value;
    els.wifiRouterCfg.style.display = ['asus', 'netgear', 'hitron', 'unifi', 'mikrotik'].includes(p) ? '' : 'none';
    els.wifiWebhookCfg.style.display = p === 'webhook' ? '' : 'none';
    $('wifi-hitron-check').hidden = p !== 'hitron';
  };
  // Filling the form in also sends 'change'; only a person's choice saves.
  els.selWifiProvider.addEventListener('change', event => {
    confirming = false;
    showProvider();
    if (event.isTrusted && els.wifiRouterCfg.style.display === '' && !els.wifiRouterIp.value) void findRouter({ quiet: true });
    render();
  });
  $('btn-wifi-find-router').addEventListener('click', () => void findRouter());
  $('wifi-guard-config').addEventListener('change', event => {
    say('');
    // Taking this PC offline is never inherited from a router setup.
    if (event.target === els.selWifiProvider && els.selWifiProvider.value === 'adapter') { nightly.checked = false; nightlyWanted = false; needs(''); els.chkWifiGuard.checked = false; }
    retryNightly();
    queueSave();
  });
  els.chkWifiUnblockCancel.addEventListener('change', queueSave);

  // Check router (Hitron): signs in and reads, changes nothing.
  function describeRouterCheck(r) {
    if (!r || typeof r !== 'object') return 'Check router failed. Nothing was changed.';
    if (!r.success) return `${r.error || 'Check router failed.'}`;
    const parts = [r.note || 'Signed in. Nothing was changed.'];
    if (r.filter) parts.push(`Device Filter is ${r.filter.type}, ${r.filter.rules} rule${r.filter.rules === 1 ? '' : 's'}.`);
    return parts.join(' ');
  }
  $('btn-wifi-check-router').addEventListener('click', async event => {
    const button = event.currentTarget;
    const out = $('wifi-check-router-result');
    button.disabled = true;
    out.textContent = 'Checking the router…';
    try { await save(); out.textContent = describeRouterCheck(await api.wifiGuardCheckRouter()); }
    catch { out.textContent = 'Check router failed. Nothing was changed.'; }
    button.disabled = false;
  });

  const scan = $('btn-wifi-scan');
  scan.addEventListener('click', async () => {
    scan.disabled = true;
    scan.textContent = 'Looking…';
    let devices = [];
    try { devices = await api.wifiGuardScan() || []; } catch { devices = []; }
    for (const d of devices) if (d.name) foundNames.set(key(d.mac), d.name);
    renderWifiDevices(devices.filter(d => !d.router), { scanned: true });
    scan.textContent = 'Look again';
    scan.disabled = false;
  });
  els.wifiDeviceList.addEventListener('click', event => {
    if (!event.target.closest('.wifi-device')) return;
    retryNightly();
    queueSave();
  });

  // ── The button ───────────────────────────────────────────────────────────
  async function block() {
    busy = 'off';
    confirming = false;
    say('');
    render();
    let text = '';
    let tone = 'bad';
    try {
      const saved = await save({ use: true });
      if (!saved?.settings?.enabled) text = saved?.settings?.setupError || 'The setup could not be saved. Nothing was turned off.';
      else {
        const r = await api.wifiGuardBlock();
        if (r?.success && r.confirmed !== false) { noteWifiGuardLive(true); text = saved.settings.provider === 'adapter' ? '' : `Confirmed by your ${saved.settings.provider === 'webhook' ? 'webhook' : 'router'}.`; tone = 'ok'; }
        else if (r?.success) { wifiHeld = true; applyRunWifi(); text = r.note || ''; tone = 'warn'; }
        else text = `Not turned off: ${r?.error || (r?.recoveryRequired ? 'an earlier block is not undone yet. Turn the internet back on first.' : 'the router did not answer.')}`;
      }
      // A router that failed half way may have taken part of it: offer the way back.
      if (tone === 'bad' && (await api.wifiGuardLive())?.held) { wifiHeld = true; applyRunWifi(); }
    } catch { text = 'Not turned off. Something went wrong; nothing is marked as off.'; }
    busy = '';
    say(text, tone);
    render();
  }
  async function restore(button, out) {
    if (busy) return;
    busy = 'on';
    say('');
    render();
    const r = await restoreWifiNow(button, null);
    busy = '';
    window.refreshWifiTimers?.();
    const text = !r ? '' : r.restored ? 'Asked your router to let every device back on. Check one to be sure.' : `${r.text}. Try again, or turn it on at your router.`;
    if (out) out.textContent = text; else say(text, r?.restored ? 'ok' : 'bad');
    render();
  }
  main.addEventListener('click', () => {
    if (busy) return;
    const act = main.dataset.act;
    if (act === 'setup') goToStep(WifiPageModel.steps(config()).next);
    else if (act === 'confirm') { confirming = true; render(); }
    else if (act === 'block') void block();
    else if (act === 'restore') void restore(main, null);
  });
  main.addEventListener('blur', () => { if (confirming) { confirming = false; render(); } });
  $('btn-wifi-unblock-test').addEventListener('click', event => void restore(event.currentTarget, $('wifi-restore-result')));

  for (const id of ['btn-set-open-wifi', 'btn-sch-open-wifi']) $(id)?.addEventListener('click', () => void handleSidebarNavigation('wifi'));

  window.renderWifiPage = render;
  window.refreshWifiPage = () => {
    confirming = false;
    if (!window.wifiGuardLive?.blocked) say('');
    renderWifiDevices([]);
    render();
    if (!setupFolded && WifiPageModel.steps(config()).ready) { setup.open = false; setupFolded = true; }
  };
  showProvider();
  render();
})();
