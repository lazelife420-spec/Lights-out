'use strict';

// What "When my download finishes" and "When an app closes" watch (both
// free). afterMedia.js does the waiting; this file only reads, through
// Windows itself on this PC:
//
//   - download: bytes received by the network adapters over a few seconds.
//     Which app, site or file it is, Lights Out neither asks nor knows. So a
//     streaming video counts as a download too, and the page says so.
//   - app: which programs have a window open. Only the program's name leaves
//     the reader, never a window title.
//
// A read that fails is "unknown", never "finished".

const KINDS = Object.freeze(['video', 'download', 'app']);
const DOWNLOAD_BYTES_PER_SEC = 150 * 1024;
const SAMPLE_SECONDS = 3;
const MAX_APPS = 40;

const NET_COMMAND = `
$ErrorActionPreference = 'Stop'
function Rx { [double]((Get-NetAdapterStatistics | Measure-Object -Property ReceivedBytes -Sum).Sum) }
$a = Rx; Start-Sleep -Seconds ${SAMPLE_SECONDS}; $b = Rx
'LO_NET:' + (($b - $a) / ${SAMPLE_SECONDS}).ToString([Globalization.CultureInfo]::InvariantCulture)
`;
const APPS_COMMAND = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$list = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | Sort-Object ProcessName -Unique | ForEach-Object { $d = ''; try { $d = [string]$_.Description } catch { }; @{ name = $_.ProcessName; label = $d } })
'LO_APPS:' + (ConvertTo-Json -InputObject $list -Compress)
`;

// Windows' own shells, and Lights Out itself.
const HIDDEN = new Set(['explorer', 'applicationframehost', 'textinputhost', 'systemsettings', 'shellexperiencehost', 'searchhost', 'startmenuexperiencehost', 'lights out', 'electron']);

function parseNet(out) {
  const m = /LO_NET:(-?[0-9.Ee+-]+)/.exec(String(out || ''));
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) ? Math.max(0, n) : null;
}
function validName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 120 && !/[\u0000-\u001f]/.test(name);
}
function parseApps(out) {
  const m = /LO_APPS:(.*)/.exec(String(out || ''));
  if (!m) return null;
  let raw;
  try { raw = JSON.parse(m[1]); } catch { return null; }
  if (!Array.isArray(raw)) return null;
  return raw.filter(a => a && validName(a.name)).map(a => ({ name: a.name, label: (validName(a.label) ? a.label : a.name).trim() || a.name }));
}

function createReader(executePS) {
  async function apps() {
    try { return parseApps(await executePS(APPS_COMMAND, 15000)); } catch { return null; }
  }
  // The apps a person can choose, in name order.
  async function choices() {
    const list = await apps();
    return list && list.filter(a => !HIDDEN.has(a.name.toLowerCase()))
      .sort((a, b) => a.label.localeCompare(b.label)).slice(0, MAX_APPS);
  }
  // The same words afterMedia.js uses: Playing = still going.
  async function state(kind, target) {
    if (kind === 'download') {
      let rate = null;
      try { rate = parseNet(await executePS(NET_COMMAND, 20000)); } catch { rate = null; }
      return { status: rate === null ? 'unknown' : rate >= DOWNLOAD_BYTES_PER_SEC ? 'Playing' : 'Stopped', appId: '' };
    }
    if (kind === 'app' && validName(target)) {
      const list = await apps();
      return { status: list === null ? 'unknown' : list.some(a => a.name === target) ? 'Playing' : 'Stopped', appId: '' };
    }
    return { status: 'unknown', appId: '' };
  }
  return { choices, state };
}

module.exports = { KINDS, DOWNLOAD_BYTES_PER_SEC, NET_COMMAND, APPS_COMMAND, parseNet, parseApps, validName, createReader };
