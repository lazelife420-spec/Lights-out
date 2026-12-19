'use strict';

// Lights Out Pro early-buyer build: trial day, early price window and Buy
// link with the discount code, amber bar days, one-time day-10 / last-day
// reminders, and the signed proof export that the trial previews only.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const pro = require('../proAccess');
const { issueLicenseKey, publicKeyEntry } = require('../license');

const DAY = pro.DAY_MS;
const T0 = Date.parse('2027-03-13T19:00:00Z'); // the day before US DST starts

function harness({ now = T0, verifyKey } = {}) {
  const box = { now, record: null, marker: null, secret: crypto.randomBytes(32) };
  const deps = {
    now: () => box.now,
    readRecord: () => (box.record ? JSON.parse(JSON.stringify(box.record)) : null),
    writeRecord: obj => { box.record = JSON.parse(JSON.stringify(obj)); return true; },
    getSecret: () => box.secret,
    readMarker: () => box.marker,
    writeMarker: iso => { box.marker = iso; }
  };
  if (verifyKey) deps.verifyKey = verifyKey;
  box.make = () => pro.createProAccess(deps);
  box.access = box.make();
  box.at = ms => { box.now = T0 + ms; box.access = box.make(); return box.access.status(); };
  return box;
}

test('store.json carries the early offer in one place', () => {
  assert.deepEqual({ ...pro.EARLY }, { code: 'LOEARLY7', price: '$14', days: 7, campaignEnds: Infinity });
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'license', 'store.json'), 'utf8'));
  assert.equal(raw.early.code, 'LOEARLY7');
  // No calendar end: the 7 days are each person's own, from their trial start.
  assert.equal('early_upgrade_campaign_ends' in raw.early, false);
});

test('loadStore refuses a malformed early offer', () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'lo-store-'));
  for (const early of [{ code: 'BAD CODE', price: '$14', days: 7 }, { code: 'X', price: 'free', days: 7 }, { code: 'X', price: '$14', days: 30 }]) {
    fs.writeFileSync(path.join(dir, 'store.json'), JSON.stringify({ early }));
    assert.equal(pro.loadStore(dir).early, undefined);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

for (const [label, ms, day, left, early] of [
  ['day 1', 0, 1, 14, true],
  ['day 7, last hour', 7 * DAY - 3600e3, 7, 8, true],
  ['day 8', 7 * DAY, 8, 7, false],
  ['day 10', 9 * DAY + 60e3, 10, 5, false],
  ['day 14', 13 * DAY + 60e3, 14, 1, false]
]) {
  test(`trial math: ${label}`, () => {
    const h = harness();
    h.access.startTrial();
    const st = h.at(ms);
    assert.equal(st.edition, 'trial');
    assert.equal(st.trial.day, day);
    assert.equal(st.trial.daysLeft, left);
    assert.equal(Boolean(st.trial.early), early);
    if (early) {
      assert.equal(st.trial.early.secondsLeft, Math.floor((7 * DAY - ms) / 1000));
      assert.equal(st.trial.early.price, '$14');
      assert.equal(st.trial.early.regular, '$19');
      assert.match(st.buyUrl, /\?discount_code=LOEARLY7$/);
    } else {
      assert.equal(st.buyUrl, pro.BUY_URL);
    }
  });
}

test('expired: no early price, regular Buy link, no reminder', () => {
  const h = harness();
  h.access.startTrial();
  const st = h.at(14 * DAY);
  assert.equal(st.edition, 'free');
  assert.equal(st.trial.early, undefined);
  assert.equal(st.buyUrl, pro.BUY_URL);
  assert.equal(st.reminderDue, null);
  assert.deepEqual(st.previewOnly, []);
});

test('amber only in the last 4 days', () => {
  const h = harness();
  h.access.startTrial();
  assert.equal(h.at(9 * DAY).trial.amber, false);
  assert.equal(h.at(10 * DAY).trial.amber, true);
  assert.equal(h.at(13.9 * DAY).trial.amber, true);
});

test('a clock set back never stretches the early price or reopens a day', () => {
  const h = harness();
  h.access.startTrial();
  h.at(7 * DAY - 120e3);                 // seen: two minutes before day 8
  const back = h.at(1 * DAY);            // clock moved back 6 days
  assert.equal(back.trial.day, 7);
  assert.ok(back.trial.early.secondsLeft <= 120);
  h.at(7 * DAY + 5 * 60e3);              // seen: day 8
  const back2 = h.at(-10 * DAY);         // before the start
  assert.equal(back2.trial.day, 8);
  assert.equal(back2.trial.early, null);
});

test('DST and time zones: the window is UTC instants', () => {
  const h = harness();
  h.access.startTrial();
  // 7 x 24 h after a start the day before DST: exactly the end of day 7.
  const st = h.at(7 * DAY - 60e3);
  assert.equal(st.trial.early.secondsLeft, 60);
  assert.equal(st.trial.early.endsAt, new Date(T0 + 7 * DAY).toISOString());
});

test('day-10 and last-day reminders show once each, a later one covers the earlier', () => {
  const h = harness();
  h.access.startTrial();
  assert.equal(h.at(8 * DAY).reminderDue, null);
  assert.equal(h.at(9 * DAY + 1).reminderDue, 'day10');
  assert.equal(h.access.markReminderShown('day10'), true);
  assert.equal(h.at(9 * DAY + 3600e3).reminderDue, null);  // same day, reopened
  assert.equal(h.at(11 * DAY).reminderDue, null);
  assert.equal(h.at(13 * DAY + 1).reminderDue, 'lastDay');
  h.access.markReminderShown('lastDay');
  assert.equal(h.at(13 * DAY + 7200e3).reminderDue, null);
  assert.equal(h.access.markReminderShown('nonsense'), false);
});

test('a missed day 10 still shows on day 12; after the last day it never does', () => {
  const h = harness();
  h.access.startTrial();
  assert.equal(h.at(11 * DAY).reminderDue, 'day10');
  assert.equal(h.at(13 * DAY + 1).reminderDue, 'lastDay');
  h.access.markReminderShown('lastDay');
  assert.deepEqual(h.record.trial.remindersShown, ['day10', 'lastDay']);
});

test('the shown flags are signed: an edit counts as a used trial, not a fresh one', () => {
  const h = harness();
  h.access.startTrial();
  h.at(9 * DAY);
  h.access.markReminderShown('day10');
  h.record.trial.remindersShown = [];
  const st = h.at(9 * DAY + 60e3);
  assert.equal(st.edition, 'free');
  assert.equal(st.trial.state, 'ended');
});

test('a trial record signed by 11.9 (no reminder flags) still verifies', () => {
  const h = harness();
  h.access.startTrial();
  delete h.record.trial.remindersShown;
  const st = h.at(DAY);
  assert.equal(st.edition, 'trial');
  assert.equal(st.trial.day, 2);
});

test('with a key: no bar data, no reminders, no early link, export not preview-only', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const key = issueLicenseKey(privateKey, { to: 'tester' });
  const entry = publicKeyEntry(publicKey);
  const verifyKey = text => require('../license').verifyLicenseKey(text, { publicKeys: [entry] });
  const h = harness({ verifyKey });
  h.access.startTrial();
  h.at(9 * DAY);
  assert.equal(h.access.enterKey(key).success, true);
  const st = h.access.status();
  assert.equal(st.edition, 'pro');
  assert.equal(st.reminderDue, null);
  assert.equal(st.buyUrl, pro.BUY_URL);
  assert.deepEqual(st.previewOnly, []);
  assert.equal(h.access.previewOnly('proofExport'), false);
});

test('trial: the signed proof export is preview-only, with a plain answer', () => {
  const h = harness();
  h.access.startTrial();
  h.at(2 * DAY);
  assert.equal(h.access.previewOnly('proofExport'), true);
  assert.equal(h.access.previewOnly('houseModes'), false);
  const res = h.access.keyRequired('proofExport');
  assert.equal(res.code, 'PRO_KEY_REQUIRED');
  assert.match(res.message, /not included in the trial/);
  assert.match(res.message, /\$14 at the Early Upgrade price \(reg\. \$19\)/);
  assert.match(res.buyUrl, /discount_code=LOEARLY7/);
  // Core Pro features stay fully on in the trial.
  assert.equal(h.access.isPro(), true);
});

test('main gates the export save in the trial and keeps a write-free preview', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const exp = main.slice(main.indexOf("ipcMain.handle('proof-timeline-export',"), main.indexOf("ipcMain.handle('proof-timeline-export-preview'"));
  assert.ok(exp.indexOf("previewOnly('proofExport')") > 0);
  assert.ok(exp.indexOf("previewOnly('proofExport')") < exp.indexOf('showSaveDialog'));
  const prev = main.slice(main.indexOf("ipcMain.handle('proof-timeline-export-preview'"), main.indexOf('// Lights Out Pro IPC'));
  assert.doesNotMatch(prev, /writeFileSync|showSaveDialog/);
  assert.match(main, /ipcMain\.handle\('pro-reminder-seen'/);
});

test('the trial bar is in the page flow under the header and hidden in Mini Mode', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const header = html.indexOf('</header>');
  const bar = html.indexOf('id="pro-trial-bar"');
  const main = html.indexOf('<main class="dashboard">');
  assert.ok(header > 0 && bar > header && bar < main);
  const css = fs.readFileSync(path.join(__dirname, '..', 'pro.css'), 'utf8');
  const rule = css.slice(css.indexOf('.pro-trial-bar {'), css.indexOf('}', css.indexOf('.pro-trial-bar {')));
  assert.doesNotMatch(rule, /position:\s*(fixed|absolute)/);
  // Sweep finding: a static bar was painted over by the backdrop layers, so it
  // is lifted (relative + z-index) while staying in the flow.
  assert.match(rule, /position:\s*relative/);
  assert.match(rule, /z-index:\s*\d+/);
  const hide = css.split('\n').find(l => l.includes('display: none') && l.includes('.pro-trial-bar[hidden]'));
  assert.ok(hide && hide.includes('body.mini-mode .pro-trial-bar') && hide.includes('body.fullscreen-clock-mode .pro-trial-bar'));
  // The nav rail sits under the header: the bar starts past it.
  assert.match(css, /body:not\(\.mini-mode\):not\(\.fullscreen-clock-mode\) \.pro-trial-bar \{ margin-left: 80px; \}/);
});

test('the reminder card stays clear of the timer column and Esc ignores dialogs hidden by CSS', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'pro.css'), 'utf8');
  const rule = css.slice(css.indexOf('.pro-reminder {'), css.indexOf('}', css.indexOf('.pro-reminder {')));
  assert.match(rule, /left:\s*calc\(80px/);
  assert.doesNotMatch(rule, /\bright:/);
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer-pro.js'), 'utf8');
  assert.doesNotMatch(src, /\[role="dialog"\]:not\(\[hidden\]\)/);
  const fn = src.slice(src.indexOf('function visibleDialogOpen'), src.indexOf('async function showReminder'));
  assert.match(fn, /getClientRects\(\)\.length/);
  assert.match(fn, /visibility/);
});

test('the early price is called "Early Upgrade" on the bar, Buy button, reminder and proof Buy', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer-pro.js'), 'utf8');
  const fns = src.slice(src.indexOf('function countdown'), src.indexOf('function drawBar'));
  const barModel = new Function(`${fns}; return barModel;`)();
  const st = { edition: 'trial', trial: { state: 'active', day: 3, daysLeft: 12, early: { code: 'LOEARLY7', price: '$14', regular: '$19', secondsLeft: 4 * 86400 + 22 * 3600 + 60 } } };
  const m = barModel(st, 0, 0);
  assert.deepEqual(m.early, { label: 'Early Upgrade · $14 (reg. $19)', countdown: 'ends in 4d 22h', disclosure: '', note: '' });
  assert.match(src, /`Early Upgrade \$\{st\.trial\.early\.price\} \(reg\. \$\{st\.price\}\)`/);
  assert.match(src, /buy\.title = earlyOn \?/);
  assert.match(src, /buy\.title = m\.early \? `Buy Pro now: \$\{m\.early\.label\}\. \$\{m\.early\.disclosure\} \$\{m\.early\.note\}`/);
  const css = fs.readFileSync(path.join(__dirname, '..', 'pro.css'), 'utf8');
  assert.match(css, /\.pro-trial-bar-early::before, \.pro-trial-bar-terms::before, \.pro-trial-bar-countdown::before \{ content: '\\00B7'/);
  assert.match(src, /`Early Upgrade · \$\{offer\.price\} \(reg\. \$\{offer\.regular\}\)`/);
  const proof = fs.readFileSync(path.join(__dirname, '..', 'renderer-proof-timeline.js'), 'utf8');
  assert.match(proof, /Buy Pro to save · Early Upgrade \$\{early\.price\}/);
  for (const text of [src, proof]) assert.doesNotMatch(text, /`[^`]*[Ee]arly price[^`]*`/);
});

// ---------------------------------------------- Early Upgrade campaign end

test('campaign end date: a plain date is the end of that UTC day; anything unreadable is none', () => {
  assert.equal(pro.campaignEndMs('2027-01-31'), Date.parse('2027-02-01T00:00:00Z'));
  assert.equal(pro.campaignEndMs('2027-01-31T12:00:00Z'), Date.parse('2027-01-31T12:00:00Z'));
  for (const bad of [undefined, null, '', '   ', 'soon', '2027-02-30', '2027-01-31T12:00:00', 20270131]) {
    assert.equal(pro.campaignEndMs(bad), null, String(bad));
  }
});

test('the early price counts from each person\'s own trial start, whatever the date', () => {
  const offer = pro.loadEarly({ code: 'LOEARLY7', price: '$14', days: 7 });
  for (const start of ['2027-01-01T00:00:00Z', '2027-06-30T12:00:00Z', '2029-02-28T23:59:00Z']) {
    const h = harness({ now: Date.parse(start) });
    const make = () => pro.createProAccess({ now: () => h.now, readRecord: () => h.record, writeRecord: o => { h.record = JSON.parse(JSON.stringify(o)); return true; },
      getSecret: () => h.secret, readMarker: () => null, writeMarker: () => {}, early: offer });
    // Installed for 40 days without starting: nothing has counted down.
    assert.equal(make().status().trial.state, 'available');
    h.now += 40 * DAY;
    assert.equal(make().status().trial.daysLeft, 14);
    const on = make().startTrial().status;
    assert.equal(on.trial.daysLeft, 14);
    assert.equal(on.trial.early.secondsLeft, 7 * DAY / 1000);
    h.now += 7 * DAY;
    assert.equal(make().status().trial.early, null);
    assert.equal(make().status().edition, 'trial');
  }
});

test('a campaign end that is written but unreadable means no offer (fail closed)', () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'lo-store-'));
  for (const ends of ['', '  ', 'later', 20270131]) {
    const early = { code: 'LOEARLY7', price: '$14', days: 7, early_upgrade_campaign_ends: ends };
    fs.writeFileSync(path.join(dir, 'store.json'), JSON.stringify({ early }));
    assert.equal(pro.loadStore(dir).early, undefined);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  const st = harnessWith(null).at(DAY);
  assert.equal(st.edition, 'trial');
  assert.equal(st.trial.early, null);
  assert.doesNotMatch(st.buyUrl, /discount_code/);
});

function harnessWith(early) {
  const h = harness();
  const make = () => pro.createProAccess({
    now: () => h.now,
    readRecord: () => (h.record ? JSON.parse(JSON.stringify(h.record)) : null),
    writeRecord: obj => { h.record = JSON.parse(JSON.stringify(obj)); return true; },
    getSecret: () => h.secret, readMarker: () => h.marker, writeMarker: iso => { h.marker = iso; }, early });
  h.at = ms => { h.now = T0 + ms; return make().status(); };
  make().startTrial();
  return h;
}

test('the campaign end cuts the early price short of day 7, with the date in the disclosure', () => {
  // Trial starts 7 Mar 19:00 UTC; campaign's last day 9 Mar -> ends 10 Mar 00:00 UTC.
  const h = harnessWith(pro.loadEarly({ code: 'LOEARLY7', price: '$14', days: 7, early_upgrade_campaign_ends: '2027-03-15' }));
  const st = h.at(DAY);
  assert.equal(st.trial.early.endsAt, '2027-03-16T00:00:00.000Z');
  assert.equal(st.trial.early.secondsLeft, (Date.parse('2027-03-16T00:00:00Z') - (T0 + DAY)) / 1000);
  const ends = new Date(Date.parse('2027-03-16T00:00:00Z')).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  assert.equal(st.trial.early.disclosure, `$14 early / $19 regular, USD, plus applicable tax, for new trial users, ends ${ends}. Same license and 30-day refund as $19.`);
  assert.equal(st.trial.early.note, 'The LOEARLY7 code is filled in at checkout, which shows the final price before you pay. If it shows $19, the early price no longer applies.');
  const after = h.at(2 * DAY + 6 * 3600e3);
  assert.equal(after.trial.early, null);
  assert.doesNotMatch(after.buyUrl, /discount_code/);
  // Clock turned back after the campaign ended: it does not reopen.
  assert.equal(h.at(DAY).trial.early, null);
});

test('day 7 still wins when the campaign runs longer', () => {
  const h = harnessWith(pro.loadEarly({ code: 'LOEARLY7', price: '$14', days: 7, early_upgrade_campaign_ends: '2027-12-31' }));
  assert.equal(h.at(DAY).trial.early.secondsLeft, 6 * DAY / 1000);
  assert.equal(h.at(7 * DAY).trial.early, null);
});

test('the disclosure sits next to every early-price Buy, and nothing claims $14 without the offer', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer-pro.js'), 'utf8');
  const proof = fs.readFileSync(path.join(__dirname, '..', 'renderer-proof-timeline.js'), 'utf8');
  assert.match(src, /pro-buy-terms/);
  assert.match(src, /pro-reminder-terms/);
  assert.match(src, /early\.disclosure/);
  assert.match(proof, /proof-export-buy-terms/);
  // Every "$14"-bearing template is guarded by an early offer being present.
  for (const text of [src, proof]) assert.doesNotMatch(text, /\$14/);
});

test('Buy Pro goes to the Pro page on the Paddle-approved checkout domain, from store.json only', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'license', 'store.json'), 'utf8'));
  assert.equal(raw.buyUrl, 'https://cachevault.theprooffoundry.com/lights-out-pro');
  assert.equal(raw.priceId, 'pri_01m9bbjj60ebax2sz71ggv4qzg');
  assert.equal(raw.placeholder, false, 'the release build sells Pro: publish it only with the Pro page live');
  assert.equal(pro.BUY_URL, raw.buyUrl);
  assert.equal(pro.buyUrlWithCode(pro.BUY_URL, 'LOEARLY7'), 'https://cachevault.theprooffoundry.com/lights-out-pro?discount_code=LOEARLY7');
  // The checkout URL is written in store.json alone; code keeps only the
  // public product page as a fallback.
  for (const f of ['proAccess.js', 'renderer-pro.js', 'renderer-proof-timeline.js', 'index.html', 'main.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), /cachevault\.theprooffoundry\.com\/lights-out-pro|pri_01m9bbjj60ebax2sz71ggv4qzg/, f);
  }
});
