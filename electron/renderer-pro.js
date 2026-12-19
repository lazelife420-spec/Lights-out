// Renderer: Lights Out Pro (proAccess.js in main). The header badge, the
// Settings › App & Pro panel (free 14-day trial, a pasted key, Buy), the
// engraved plate in About, and the once-only end-of-trial recap. Loaded as a
// classic script after renderer.js. Main decides every Pro action; this only
// shows the state.
(() => {
  const proApi = window.electronAPI || {};
  const $ = id => document.getElementById(id);
  let last = null;

  function stateLine(st) {
    if (!st || st.success === false) return 'Pro status is unavailable right now.';
    if (st.edition === 'pro') return st.license && st.license.to ? `Pro · thank you, ${st.license.to}` : 'Pro · thank you for supporting Lights Out';
    if (st.edition === 'trial') {
      const d = st.trial.daysLeft;
      const early = st.trial.early ? ` · Early Upgrade ${st.trial.early.price} (reg. ${st.trial.early.regular})` : '';
      return `Free trial · ${d} day${d === 1 ? '' : 's'} left (ends ${new Date(st.trial.endsAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})${early}`;
    }
    if (st.trial && st.trial.state === 'ended') return st.trial.tampered ? 'Free · the trial record on this PC could not be checked, so the trial counts as used' : 'Free · your trial has ended. Everything you made is still here.';
    return 'Free · every Pro feature, free for 14 days, whenever you are ready';
  }

  function apply(st) {
    last = st;
    const edition = st && st.edition ? st.edition : 'free';
    document.body.dataset.pro = edition;

    const badge = $('pro-badge');
    if (badge) {
      // Free: a quiet "Try Pro free" while the trial is unused; nothing after.
      const offerTrial = edition === 'free' && st.trial && st.trial.state === 'available';
      badge.hidden = edition === 'free' && !offerTrial;
      badge.dataset.edition = offerTrial ? 'offer' : edition;
      // Pro draws its word with ::before (aurora text), so the node stays empty.
      badge.setAttribute('aria-label', edition === 'pro' ? 'Lights Out Pro' : edition === 'trial' ? 'Lights Out Pro trial' : 'Try Lights Out Pro free for 14 days');
      badge.textContent = edition === 'pro' ? '' : edition === 'trial' ? `Trial · ${st.trial.daysLeft} day${st.trial.daysLeft === 1 ? '' : 's'} left` : offerTrial ? 'Try Pro free' : '';
      badge.title = offerTrial ? 'Every Pro feature free for 14 days. No account, nothing goes online.' : edition === 'trial' ? 'Lights Out Pro free trial. Open Settings › App & Pro to buy or enter a key.' : 'Lights Out Pro';
    }

    const panel = $('pro-panel');
    if (panel) panel.dataset.edition = edition;
    const line = $('pro-state');
    if (line) line.textContent = stateLine(st);
    const plateId = $('pro-plate-id');
    if (plateId) plateId.textContent = edition === 'pro' && st.license ? `No. ${st.license.id.slice(0, 8).toUpperCase()}` : edition === 'trial' ? 'TRIAL' : '';

    const list = $('pro-features');
    if (list && st && st.features) {
      list.textContent = '';
      for (const text of Object.values(st.features)) {
        const li = document.createElement('li');
        li.textContent = text;
        list.append(li);
      }
    }
    const founder = $('pro-founder');
    if (founder) founder.hidden = edition === 'pro';
    const covers = $('pro-covers');
    if (covers) covers.hidden = edition === 'pro';
    const trialBtn = $('btn-pro-trial');
    if (trialBtn) trialBtn.hidden = !(st && st.trial && st.trial.state === 'available' && edition === 'free');
    const buy = $('pro-buy');
    if (buy) {
      buy.hidden = edition === 'pro';
      if (st && st.buyUrl) buy.href = st.buyUrl;
      const earlyOn = Boolean(st && st.trial && st.trial.early && st.edition === 'trial');
      const shown = earlyOn ? `Early Upgrade ${st.trial.early.price} (reg. ${st.price})` : st && st.price ? `${st.price} once` : '';
      buy.title = earlyOn ? `${st.trial.early.disclosure} ${st.trial.early.note}` : '';
      if (shown) buy.textContent = st.checkoutOpen === false ? `Buy Pro · ${shown} (checkout opens soon)` : `Buy Pro · ${shown}`;
      let terms = $('pro-buy-terms');
      if (!terms && earlyOn && buy.parentNode) {
        terms = document.createElement('p');
        terms.id = 'pro-buy-terms';
        terms.className = 'pro-buy-terms';
        buy.insertAdjacentElement('afterend', terms);
      }
      if (terms) {
        terms.hidden = !earlyOn || edition === 'pro';
        terms.textContent = earlyOn ? st.trial.early.disclosure : '';
      }
    }
    const keyRow = $('pro-key-row');
    if (keyRow) keyRow.hidden = edition === 'pro';

    const plate = $('about-pro-plate');
    if (plate) {
      plate.hidden = edition !== 'pro';
      const id = $('about-pro-plate-id');
      if (id) id.textContent = edition === 'pro' && st.license ? ` No. ${st.license.id.slice(0, 8).toUpperCase()}` : '';
    }
    applyTrialBar(st);
    if (st && st.recapDue) showRecap();
    else if (st && st.reminderDue) showReminder(st.reminderDue);
    const preview = $('proof-export-preview');
    if (preview && !(st && Array.isArray(st.previewOnly) && st.previewOnly.includes('proofExport'))) preview.hidden = true;
  }

  // -- The slim trial bar -------------------------------------------------
  // The early-price countdown runs from main's clock-safe figure on the
  // monotonic clock, so a clock set back here never adds time.
  let barReadAt = 0;
  let barTimer = null;
  function monoNow() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
  function countdown(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m`;
    return 'under a minute';
  }
  function barModel(st, readAt, now) {
    if (!st || st.edition !== 'trial' || !st.trial || st.trial.state !== 'active') return null;
    const t = st.trial;
    const text = t.daysLeft <= 1 ? 'Pro trial · last day (day 14 of 14)' : `Pro trial · day ${t.day} of 14`;
    const left = t.early ? t.early.secondsLeft - Math.max(0, (now - readAt) / 1000) : 0;
    return { text, amber: Boolean(t.amber),
      early: t.early && left > 0 ? { label: `Early Upgrade · ${t.early.price} (reg. ${t.early.regular})`, countdown: `ends in ${countdown(left)}`,
        disclosure: t.early.disclosure || '', note: t.early.note || '' } : null };
  }
  function drawBar() {
    const bar = $('pro-trial-bar');
    if (!bar) return;
    const m = barModel(last, barReadAt, monoNow());
    bar.hidden = !m;
    if (!m) return;
    bar.dataset.tone = m.amber ? 'amber' : 'neutral';
    $('pro-trial-bar-text').textContent = m.text;
    const early = $('pro-trial-bar-early');
    const cd = $('pro-trial-bar-countdown');
    const terms = $('pro-trial-bar-terms');
    early.hidden = cd.hidden = !m.early;
    if (terms) { terms.hidden = !m.early; terms.title = m.early ? m.early.disclosure : ''; }
    early.textContent = m.early ? m.early.label : '';
    cd.textContent = m.early ? m.early.countdown : '';
    const buy = $('pro-trial-bar-buy');
    if (buy && last && last.buyUrl) buy.href = last.buyUrl;
    if (buy) buy.title = m.early ? `Buy Pro now: ${m.early.label}. ${m.early.disclosure} ${m.early.note}` : '';
  }
  function applyTrialBar(st) {
    barReadAt = monoNow();
    drawBar();
    const counting = Boolean(st && st.trial && st.trial.early && st.edition === 'trial');
    if (counting && !barTimer) barTimer = setInterval(drawBar, 30 * 1000);
    if (!counting && barTimer) { clearInterval(barTimer); barTimer = null; }
  }

  // -- One-time reminders: trial day 10 and the last day --------------------
  // A small card in the corner, not a dialog; it never takes focus. Shown
  // once each (main keeps "shown" in the signed trial record). Esc = Later.
  let reminderOpen = false;
  function visibleDialogOpen() {
    return [...document.querySelectorAll('[role="dialog"], [aria-modal="true"], dialog[open]')].some(el => {
      if (el.hidden || el.closest('[hidden], [aria-hidden="true"]')) return false;
      if (!el.getClientRects().length) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0;
    });
  }

  async function showReminder(which) {
    if (reminderOpen || $('pro-reminder') || $('pro-recap')) return;
    reminderOpen = true;
    let r = null;
    try { r = await proApi.getProTrialRecap?.(); } catch { r = null; }
    const st = last;
    const u = (r && r.success && r.uses) || {};
    const nights = (r && r.nightsProven) || 0;
    const rules = (r && r.sunsetRules) || 0;
    const rows = [
      [nights, 'night', 'nights', 'sealed with a signed Morning Proof'],
      [u.houseModes, 'whole-house run', 'whole-house runs', ''],
      [u.wifiBlocks, 'Wi-Fi off-time', 'Wi-Fi off-times', 'used'],
      [rules, 'light rule', 'light rules', 'following the sunset'],
      [u.proofExports, 'proof export', 'proof exports', '']
    ].filter(([n]) => n > 0);
    const stops = [];
    if (u.houseModes > 0) stops.push('whole-house runs');
    if (u.wifiBlocks > 0) stops.push('Wi-Fi off-times');
    if (rules > 0) stops.push('sunset timing (your rules run at their clock time)');
    if (nights > 7) stops.push('proof history past the last 7 nights');
    const card = document.createElement('div');
    card.className = 'pro-reminder';
    card.id = 'pro-reminder';
    card.dataset.reminder = which;
    card.setAttribute('role', 'status');
    const h = document.createElement('h3');
    h.textContent = which === 'lastDay' ? 'Last day of your Pro trial' : `Your Pro trial: ${st && st.trial ? st.trial.daysLeft : 5} days left`;
    card.append(h);
    if (rows.length) {
      const sub = document.createElement('p');
      sub.textContent = 'During your trial, on this PC:';
      const ul = document.createElement('ul');
      for (const [n, one, many, what] of rows) {
        const li = document.createElement('li');
        li.textContent = `${n} ${n === 1 ? one : many}${what ? ' ' + what : ''}`;
        ul.append(li);
      }
      card.append(sub, ul);
    } else {
      const none = document.createElement('p');
      none.textContent = which === 'lastDay' ? "You haven't used the Pro features yet. They're all on for one more day." : "You haven't used the Pro features yet. They're all on until the trial ends.";
      card.append(none);
    }
    if (stops.length) {
      const s = document.createElement('p');
      s.className = 'pro-reminder-stops';
      s.textContent = `When it ends, these need Pro again: ${stops.join(', ')}.`;
      card.append(s);
    }
    const keep = document.createElement('p');
    keep.className = 'pro-reminder-keep';
    keep.textContent = 'Timers, schedules, Wi-Fi Guard, lights and receipts keep working on Free. Nothing is deleted.';
    const price = document.createElement('p');
    price.className = 'pro-reminder-price';
    const offer = st && st.trial && st.trial.early;
    price.textContent = offer ? `Early Upgrade · ${offer.price} (reg. ${offer.regular})` : `Lights Out Pro: ${(st && st.price) || '$19'} once.`;
    if (offer) price.title = offer.note;
    const terms = document.createElement('p');
    terms.className = 'pro-reminder-terms';
    terms.textContent = offer ? offer.disclosure : '';
    terms.hidden = !offer;
    const row = document.createElement('div');
    row.className = 'pro-recap-actions';
    const buy = document.createElement('a');
    buy.className = 'btn-primary';
    buy.href = (st && st.buyUrl) || 'https://theprooffoundry.com/lights-out/#pro';
    buy.target = '_blank';
    buy.rel = 'noreferrer';
    buy.textContent = 'Buy Pro';
    const later = document.createElement('button');
    later.type = 'button';
    later.className = 'btn-secondary';
    later.textContent = 'Later';
    later.title = 'Esc';
    function onKey(e) {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Leave Esc to a dialog that is really open. Many dialogs stay in the
      // page hidden by CSS, so the hidden attribute alone is not enough.
      if (visibleDialogOpen()) return;
      close();
    }
    function close() {
      card.remove();
      reminderOpen = false;
      document.removeEventListener('keydown', onKey);
    }
    later.addEventListener('click', close);
    buy.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    row.append(buy, later);
    card.append(keep, price, terms, row);
    document.body.append(card);
    // Shown once: recorded as soon as it is on screen, so it never repeats.
    try { await proApi.markProReminderSeen?.(which); } catch { /* best effort */ }
  }

  async function refresh() {
    let st = null;
    try { st = await proApi.getProStatus?.(); } catch { st = null; }
    if (st) apply(st);
  }

  function toast(message, tone) {
    if (typeof showToast === 'function') showToast(message, tone || 'info', 4200);
  }

  // Founder key: opens the person's own mail app with the request and their
  // history line (first night, runs kept, version) written in. They read it
  // and press Send; the app sends nothing.
  $('pro-founder-link')?.addEventListener('click', async event => {
    if (!window.electronAPI.requestFounderKey) return;
    event.preventDefault();
    let res = null;
    try { res = await window.electronAPI.requestFounderKey(); } catch { res = null; }
    const out = $('pro-founder-line');
    if (out && res && res.line) { out.hidden = false; out.textContent = res.line; }
    if (res && res.success) toast('Your mail app has the request. Press Send there.', 'success');
    else toast((res && res.message) || 'No mail app opened. Write to support@theprooffoundry.com.', 'error');
  });
  $('btn-pro-founder-copy')?.addEventListener('click', async () => {
    const out = $('pro-founder-line');
    let ev = null;
    try { ev = await window.electronAPI.getFounderEvidence?.(); } catch { ev = null; }
    const line = ev && ev.success ? ev.line : 'No runs recorded on this PC yet.';
    if (out) { out.hidden = false; out.textContent = line; }
    try { await window.electronAPI.copyText(line); toast('History line copied.', 'success'); }
    catch { toast('Could not copy it. Select the line and copy it yourself.', 'error'); }
  });

  $('btn-pro-trial')?.addEventListener('click', async () => {
    let res = null;
    try { res = await proApi.startProTrial?.(); } catch { res = null; }
    if (res && res.success) {
      if (res.status) apply({ success: true, ...res.status });
      document.body.classList.add('pro-unlocking');
      setTimeout(() => document.body.classList.remove('pro-unlocking'), 1600);
      toast('Your 14-day Lights Out Pro trial has started. Nothing went online.', 'success');
    } else toast((res && res.message) || 'The trial did not start. Nothing was changed.', 'error');
  });

  $('btn-pro-key')?.addEventListener('click', async () => {
    const input = $('pro-key-input');
    let res = null;
    try { res = await proApi.enterProKey?.(input ? input.value : ''); } catch { res = null; }
    if (res && res.success) {
      if (input) input.value = '';
      if (res.status) apply({ success: true, ...res.status });
      document.body.classList.add('pro-unlocking');
      setTimeout(() => document.body.classList.remove('pro-unlocking'), 1600);
      toast('Lights Out Pro is on. Thank you.', 'success');
    } else toast((res && res.message) || 'That key did not work. Nothing was changed.', 'error');
  });

  $('pro-badge')?.addEventListener('click', () => {
    if (typeof openSettingsCategory === 'function') {
      Promise.resolve(openSettingsCategory('general')).then(() => $('pro-panel')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    }
  });

  // The end-of-trial recap: what the trial was used for, from this PC only.
  let recapOpen = false;
  async function showRecap() {
    if (recapOpen || $('pro-recap')) return;
    recapOpen = true;
    let r = null;
    try { r = await proApi.getProTrialRecap?.(); } catch { r = null; }
    if (!r || !r.success) { recapOpen = false; return; }
    const u = r.uses || {};
    const rows = [
      [r.nightsProven, 'night', 'nights', 'sealed with a signed Morning Proof'],
      [u.houseModes, 'whole-house run', 'whole-house runs', 'put the house to bed in one tap'],
      [u.wifiBlocks, 'Wi-Fi off-time', 'Wi-Fi off-times', 'took devices offline on schedule'],
      [r.sunsetRules, 'light rule', 'light rules', 'follow the sunset'],
      [u.proofExports, 'proof export', 'proof exports', 'saved for anyone to check']
    ].filter(([n]) => n > 0);
    const wrap = document.createElement('div');
    wrap.className = 'pro-recap';
    wrap.id = 'pro-recap';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-labelledby', 'pro-recap-title');
    const card = document.createElement('div');
    card.className = 'pro-recap-card';
    const h = document.createElement('h2');
    h.id = 'pro-recap-title';
    h.textContent = 'Your Pro trial has ended';
    const sub = document.createElement('p');
    sub.className = 'pro-recap-sub';
    sub.textContent = rows.length ? 'In 14 days, Lights Out Pro:' : 'Everything you made is still here.';
    const ul = document.createElement('ul');
    for (const [n, one, many, what] of rows) {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = String(n);
      li.append(b, ` ${n === 1 ? one : many} ${what}`);
      ul.append(li);
    }
    const keep = document.createElement('p');
    keep.className = 'pro-recap-keep';
    keep.textContent = 'Nothing was deleted. Your receipts, nightly proof, rules, timers and Modes stay. Whole-house runs, Wi-Fi off-times, sunset timing and full proof history wait for Pro. This summary was made on this PC and was not sent anywhere.';
    const row = document.createElement('div');
    row.className = 'pro-recap-actions';
    const buy = document.createElement('a');
    buy.className = 'btn-primary';
    buy.href = r.buyUrl;
    buy.target = '_blank';
    buy.rel = 'noreferrer';
    buy.textContent = `Keep Pro · ${r.price} once`;
    const later = document.createElement('button');
    later.type = 'button';
    later.className = 'btn-secondary';
    later.textContent = 'Not now';
    const close = () => { wrap.remove(); recapOpen = false; proApi.markProRecapSeen?.(); };
    later.addEventListener('click', close);
    buy.addEventListener('click', close);
    wrap.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    row.append(buy, later);
    card.append(h, sub);
    if (rows.length) card.append(ul);
    card.append(keep, row);
    wrap.append(card);
    document.body.append(wrap);
    later.focus();
  }

  // A Pro action was refused: offer the trial, Buy and the key field right
  // there, once, instead of leaving only a toast.
  const OFFER_TITLES = {
    houseModes: 'Whole-house Modes are part of Pro',
    proofHistory: 'Full proof history and export are part of Pro',
    wifiTimers: 'Wi-Fi off-times are part of Pro',
    sunsetRules: 'Sunset light rules are part of Pro',
    wakeReport: 'Seeing what woke your PC is part of Pro',
    stayAsleep: 'Stay asleep tonight is part of Pro',
    updateGuard: 'The Windows Update restart guard is part of Pro',
    afterMedia: 'Sleeping when your video ends is part of Pro',
    wifiCoverage: 'The Wi-Fi Guard coverage check is part of Pro'
  };
  function showOffer(info) {
    if ($('pro-offer') || $('pro-recap')) return;
    const st = last || {};
    if (st.pro) return;
    const trialOpen = st.trial && st.trial.state === 'available';
    const wrap = document.createElement('div');
    wrap.className = 'pro-recap pro-offer';
    wrap.id = 'pro-offer';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-labelledby', 'pro-offer-title');
    const card = document.createElement('div');
    card.className = 'pro-recap-card';
    const h = document.createElement('h2');
    h.id = 'pro-offer-title';
    h.textContent = OFFER_TITLES[info && info.feature] || 'That is part of Lights Out Pro';
    const sub = document.createElement('p');
    sub.className = 'pro-recap-sub';
    sub.textContent = trialOpen
      ? 'Try every Pro feature free for 14 days. No account, nothing goes online, and when it ends everything you made stays.'
      : `Pro is ${st.price || '$19'} once, for every Windows PC you own, with every 11.x update. Nothing was changed.`;
    const row = document.createElement('div');
    row.className = 'pro-recap-actions';
    const close = () => { wrap.remove(); };
    const goKey = () => { close(); if (typeof openSettingsCategory === 'function') Promise.resolve(openSettingsCategory('general')).then(() => { $('pro-panel')?.scrollIntoView({ block: 'center' }); $('pro-key-input')?.focus(); }); };
    let first;
    if (trialOpen) {
      const trial = document.createElement('button');
      trial.type = 'button';
      trial.className = 'btn-primary';
      trial.textContent = 'Start free 14-day trial';
      trial.addEventListener('click', () => { close(); $('btn-pro-trial')?.click(); });
      row.append(trial);
      first = trial;
    }
    const buy = document.createElement('a');
    buy.className = trialOpen ? 'btn-secondary' : 'btn-primary';
    buy.href = st.buyUrl || $('pro-buy')?.href || '#';
    buy.target = '_blank';
    buy.rel = 'noreferrer';
    buy.textContent = st.checkoutOpen === false ? `Buy Pro · ${st.price || '$19'} once (checkout opens soon)` : `Buy Pro · ${st.price || '$19'} once`;
    buy.addEventListener('click', close);
    const key = document.createElement('button');
    key.type = 'button';
    key.className = 'btn-secondary';
    key.textContent = 'I have a key';
    key.addEventListener('click', goKey);
    const later = document.createElement('button');
    later.type = 'button';
    later.className = 'btn-secondary';
    later.textContent = 'Not now';
    later.addEventListener('click', close);
    row.append(buy, key, later);
    wrap.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    wrap.addEventListener('click', e => { if (e.target === wrap) close(); });
    card.append(h, sub, row);
    wrap.append(card);
    document.body.append(wrap);
    (first || buy).focus();
  }

  proApi.onProStatusChanged?.(st => apply(st));
  proApi.onProRequired?.(info => showOffer(info));
  refresh();
  // The days-left badge stays true over a long session.
  setInterval(refresh, 30 * 60 * 1000);
  window.LightsOutPro = { refresh, showRecap, showReminder, showOffer, barModel, countdown, visibleDialogOpen, get status() { return last; } };
})();
