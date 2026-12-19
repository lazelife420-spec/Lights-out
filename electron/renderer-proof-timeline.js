// Proof › Nightly proof: the signed, chained night receipts (proofTimeline.js).
// Read-only. It lists what each night recorded, checks the signatures in main
// and saves an export the person can check offline. No key material is ever
// shown beyond the public fingerprint.

const PROOF_NIGHT_STATUS = {
  ran: { label: 'Ran', tone: 'ok' },
  quiet: { label: 'Nothing ran', tone: 'quiet' },
  test: { label: 'Test Mode only', tone: 'quiet' },
  missed: { label: 'Missed', tone: 'warn' },
  problem: { label: 'Needs a look', tone: 'bad' }
};

// A night with a real timer says what Windows says about it (main adds
// night.outcome). "Ran" alone is left for lights, Wi-Fi and schedules.
const PROOF_NIGHT_OUTCOME = {
  confirmed: { label: 'Windows confirmed', tone: 'ok' },
  ended: { label: 'Ended, unconfirmed', tone: 'soft' },
  refuted: { label: 'Did not happen', tone: 'bad' },
  cancelled: { label: 'Cancelled', tone: 'quiet' }
};
function proofNightStatus(night) {
  const summary = night.summary || {};
  const own = PROOF_NIGHT_STATUS[summary.status] || PROOF_NIGHT_STATUS.quiet;
  return summary.status === 'ran' && summary.timerRuns > 0 ? PROOF_NIGHT_OUTCOME[night.outcome] || own : own;
}

function proofNightClock(at) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  return typeof formatClock === 'function' ? formatClock(d) : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function proofNightDate(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  if (!m) return String(key || '');
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

const PROOF_ACTION_WORD = { shutdown: 'shut down', sleep: 'sleep', restart: 'restart', hibernate: 'hibernate', none: 'no PC action', lock: 'lock' };
const PROOF_RESULT_WORD = {
  completed: 'ended', power_executed: 'ended', command_returned_success: 'ended, PC action requested',
  outcome_unverified: 'ended, PC action requested', action_requested: 'ended, PC action requested',
  command_spawned: 'ended, PC action requested', dry_run_completed: 'ended (Test Mode)',
  cancelled: 'cancelled', missed: 'missed (PC was asleep)', blocked: 'blocked', error: 'failed',
  spawn_failed: 'failed to ask Windows', command_returned_failure: 'Windows refused the action', interrupted: 'interrupted'
};

// One plain-language line per event. Pure (tests lift it).
function proofNightEventText(e) {
  if (!e || typeof e !== 'object') return '';
  const test = e.test ? ' (Test Mode)' : '';
  const name = e.name ? `“${e.name}”` : 'A schedule';
  switch (e.kind) {
    case 'timer.started': return `Timer started${e.action ? `, ending in ${PROOF_ACTION_WORD[e.action] || e.action}` : ''}${test}`;
    case 'timer.ended': return `Timer ${PROOF_RESULT_WORD[e.result] || e.result}${e.test && e.result !== 'dry_run_completed' ? test : ''}`;
    case 'lights.restore': return 'Timer stopped, but some lights did not confirm they were put back';
    case 'lights.off': return e.confirmed
      ? `Lights off, confirmed${e.attempts === 2 ? ' on the second try' : ''}`
      : `Lights off not confirmed${e.attempts === 2 ? ' after a second try' : ''}${e.code ? ` (${e.code})` : ''}`;
    case 'wifi.blocked': return 'Wi-Fi blocked';
    case 'wifi.restored': return 'Wi-Fi restored';
    case 'wifi.failed': return 'Wi-Fi change not confirmed';
    case 'power.waited': return `PC action waited ${e.minutes || 0} min${e.reason ? ` (${e.reason})` : ''}${e.gaveUp ? ', then went ahead at the limit' : ''}`;
    case 'schedule.ran': return `${name} ran`;
    case 'schedule.missed': return `${name} missed${e.reason === 'missed-not-running' ? ' (Lights Out was closed)' : ''}`;
    case 'schedule.skipped': return `${name} skipped${e.reason === 'timer-active' ? ' (a timer was already running)' : ''}`;
    case 'schedule.failed': return `${name} failed`;
    case 'schedule.interrupted': return `${name} interrupted`;
    case 'app.started': return 'Lights Out opened';
    default: return String(e.kind || '');
  }
}

// The few facts worth a glance, in time order.
function proofNightHeadline(summary) {
  const s = summary || {};
  const bits = [];
  if (s.timerStartedAt) bits.push(`Timer ${proofNightClock(s.timerStartedAt)}`);
  if (s.lightsOffAt) bits.push(`Lights off ${proofNightClock(s.lightsOffAt)}`);
  if (s.wifiBlockedAt) bits.push(`Wi-Fi off ${proofNightClock(s.wifiBlockedAt)}${s.wifiRestoredAt ? `–${proofNightClock(s.wifiRestoredAt)}` : ''}`);
  if (s.schedulesRan) bits.push(`${s.schedulesRan} schedule${s.schedulesRan === 1 ? '' : 's'} ran`);
  if (s.missed) bits.push(`${s.missed} missed`);
  if (s.problems) bits.push(`${s.problems} to look at`);
  return bits.join(' · ');
}

function proofNightItem(night, { tonight = false } = {}) {
  const status = proofNightStatus(night);
  const li = document.createElement('li');
  li.className = 'proof-night';
  li.dataset.tone = tonight ? 'open' : status.tone;
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  const dot = document.createElement('span');
  dot.className = 'proof-night-dot';
  dot.setAttribute('aria-hidden', 'true');
  const date = document.createElement('span');
  date.className = 'proof-night-date';
  date.textContent = tonight ? 'Tonight so far' : proofNightDate(night.night);
  const label = document.createElement('span');
  label.className = 'proof-night-status';
  label.textContent = tonight ? 'Not sealed yet' : status.label;
  const line = document.createElement('span');
  line.className = 'proof-night-line';
  line.textContent = proofNightHeadline(night.summary) || (tonight ? 'Nothing yet' : '');
  const seal = document.createElement('span');
  seal.className = 'proof-night-seal';
  seal.textContent = tonight ? '' : `Signed #${night.seq}`;
  summary.append(dot, date, label, line, seal);
  details.append(summary);
  const list = document.createElement('ol');
  list.className = 'proof-night-events';
  const events = Array.isArray(night.events) ? night.events : [];
  for (const e of events) {
    const row = document.createElement('li');
    const time = document.createElement('time');
    time.dateTime = e.at;
    time.textContent = proofNightClock(e.at);
    const text = document.createElement('span');
    text.textContent = proofNightEventText(e);
    row.append(time, text);
    list.append(row);
  }
  if (!events.length) {
    const row = document.createElement('li');
    row.className = 'proof-night-none';
    row.textContent = tonight ? 'Nothing recorded yet tonight.' : 'Nothing was recorded this night. It is still sealed, so a gap in the chain would show.';
    list.append(row);
  }
  if (!tonight && night.sha256) {
    const hash = document.createElement('p');
    hash.className = 'proof-night-hash';
    hash.textContent = `SHA-256 ${night.sha256}`;
    details.append(list, hash);
  } else details.append(list);
  li.append(details);
  return li;
}

async function renderProofTimeline() {
  const list = document.getElementById('proof-nights-list');
  if (!list) return;
  const empty = document.getElementById('proof-nights-empty');
  const fp = document.getElementById('proof-nights-fp');
  let data = null;
  try { data = await api.listProofTimeline?.(14); } catch { data = null; }
  list.textContent = '';
  if (!data || data.available === false) {
    if (empty) { empty.textContent = 'Nightly proof is unavailable here.'; empty.hidden = false; }
    if (fp) fp.textContent = '—';
    return;
  }
  list.append(proofNightItem(data.tonight, { tonight: true }));
  for (const night of data.nights || []) list.append(proofNightItem(night));
  if (empty) {
    empty.textContent = 'Your first night is sealed after noon tomorrow.';
    empty.hidden = (data.nights || []).length > 0;
  }
  // Without Pro the list shows the last 7 nights; every night is still sealed.
  if (data.proofLimited && data.total > data.proofLimited) {
    const more = document.createElement('li');
    more.className = 'proof-nights-more';
    more.textContent = `Showing the last ${data.proofLimited} of ${data.total} sealed nights. All of them are kept; Lights Out Pro shows and exports the full history.`;
    list.append(more);
  }
  if (fp) fp.textContent = data.key && data.key.available ? data.key.fingerprint
    : data.key && data.key.code === 'NO_KEY' ? 'Made when the first night is sealed' : 'Unavailable (sealing paused)';
  const exportBtn = document.getElementById('btn-proof-nights-export');
  if (exportBtn) exportBtn.disabled = !(data.total > 0);
  const verifyBtn = document.getElementById('btn-proof-nights-verify');
  if (verifyBtn) verifyBtn.disabled = !(data.total > 0);
}

function proofVerifyMessage(result) {
  if (!result) return 'Could not check right now.';
  if (result.ok) return `All ${result.count} sealed night${result.count === 1 ? '' : 's'} check out. Chain unbroken.`;
  if (result.reason === 'empty') return 'No sealed nights yet.';
  return `${result.failed || 0} of ${result.count || 0} nights failed the check. Do not trust those records.`;
}

document.getElementById('btn-proof-nights-verify')?.addEventListener('click', async () => {
  const out = document.getElementById('proof-nights-check');
  let result = null;
  try { result = await api.verifyProofTimeline?.(); } catch { result = null; }
  if (out) {
    out.textContent = proofVerifyMessage(result);
    out.dataset.tone = result && result.ok ? 'ok' : 'bad';
  }
});

// Pro trial: Export shows what the signed file would hold, here in the app;
// saving the file needs a Pro key (proAccess PREVIEW_ONLY). Not an error.
function proofExportPreviewText(p) {
  if (!p || !p.success) return '';
  const span = p.first && p.last && p.first !== p.last ? ` (${proofNightDate(p.first)} to ${proofNightDate(p.last)})` : p.last ? ` (${proofNightDate(p.last)})` : '';
  return `The export would hold ${p.count} signed night${p.count === 1 ? '' : 's'}${span}, signed by your key ${p.fingerprint || '—'}.`;
}
async function showProofExportPreview() {
  const box = document.getElementById('proof-export-preview');
  if (!box) return false;
  let p = null;
  try { p = await api.previewProofTimelineExport?.(); } catch { p = null; }
  if (!p || !p.success || !p.previewOnly) return false;
  const st = window.LightsOutPro && window.LightsOutPro.status;
  const early = st && st.trial && st.trial.early;
  box.textContent = '';
  const what = document.createElement('p');
  what.textContent = proofExportPreviewText(p);
  const why = document.createElement('p');
  why.textContent = 'This is a preview. Saving the signed proof file is part of Lights Out Pro and is not included in the trial. Your nights stay sealed either way, and Check signatures stays free.';
  const buy = document.createElement('a');
  buy.className = 'btn-secondary';
  buy.id = 'proof-export-buy';
  buy.href = (st && st.buyUrl) || 'https://theprooffoundry.com/lights-out/#pro';
  buy.target = '_blank';
  buy.rel = 'noreferrer';
  buy.textContent = early ? `Buy Pro to save · Early Upgrade ${early.price} (reg. ${early.regular})` : `Buy Pro to save · ${(st && st.price) || '$19'} once`;
  const terms = document.createElement('p');
  terms.id = 'proof-export-buy-terms';
  terms.className = 'proof-export-buy-terms';
  terms.hidden = !early;
  terms.textContent = early ? early.disclosure || '' : '';
  if (early && early.note) buy.title = early.note;
  box.append(what, why, buy, terms);
  box.hidden = false;
  return true;
}

document.getElementById('btn-proof-nights-export')?.addEventListener('click', async () => {
  const out = document.getElementById('proof-nights-check');
  const st = window.LightsOutPro && window.LightsOutPro.status;
  if (st && Array.isArray(st.previewOnly) && st.previewOnly.includes('proofExport') && await showProofExportPreview()) return;
  let result = null;
  try { result = await api.exportProofTimeline?.(); } catch { result = null; }
  if (!out || !result || result.code === 'CANCELLED') return;
  out.dataset.tone = result.success ? 'ok' : 'bad';
  out.textContent = result.success ? `Saved ${result.count} signed night${result.count === 1 ? '' : 's'}.`
    : result.code === 'PRO_REQUIRED' || result.code === 'PRO_KEY_REQUIRED' ? result.message : 'Could not save the export.';
  if (result.code === 'PRO_KEY_REQUIRED') { out.textContent = ''; await showProofExportPreview(); }
});
