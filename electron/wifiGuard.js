// WiFi Guard: pause internet access for chosen devices.
// Supports router APIs (Netgear, ASUS; TP-Link refused, see routerDrivers.js),
// Windows Firewall rules as a fallback. Can also disable the
// local WiFi adapter as a nuclear option.

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const net = require('net');
const os = require('os');
const dns = require('dns');
const dgram = require('dgram');
const { spawn } = require('child_process');
const { isPrivateOrLocal } = require(path.join(__dirname, 'capabilityTruth'));
const durableJsonStore = require(path.join(__dirname, 'durableJsonStore'));
const { runBounded } = require('./boundedProcess');

const MAX_HTTP_RESPONSE_BYTES = 256 * 1024;
const ADAPTER_STATE_FILE = 'wifi-guard-state.json';

function quotePS(value) {
  return `'${String(value || '').replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')}'`;
}

function getAdapterStatePath(overridePath) {
  if (overridePath) return overridePath;
  try {
    const { app } = require('electron');
    if (app && typeof app.getPath === 'function') {
      return path.join(app.getPath('userData'), ADAPTER_STATE_FILE);
    }
  } catch { /* outside Electron (unit tests) */ }
  return null;
}

function readAdapterState(overridePath) {
  const filePath = getAdapterStatePath(overridePath);
  if (!filePath || !fs.existsSync(filePath)) return null;
  const { data } = durableJsonStore.safeLoadJson(filePath);
  return data && typeof data.adapterName === 'string' && data.adapterName.trim()
    ? { adapterName: data.adapterName.trim(), disabledAt: data.disabledAt || null }
    : null;
}

function writeAdapterState(adapterName, overridePath) {
  const filePath = getAdapterStatePath(overridePath);
  if (!filePath) return;
  try {
    durableJsonStore.writeTmpVerifyRename(filePath, {
      adapterName: String(adapterName).trim(),
      disabledAt: new Date().toISOString()
    });
  } catch { /* best-effort persistence */ }
}

function clearAdapterState(overridePath) {
  const filePath = getAdapterStatePath(overridePath);
  if (!filePath) return;
  for (const p of [filePath, `${filePath}.bak`]) {
    try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch { /* ignore */ }
  }
}

// Only ever interpolate strictly-validated values into PowerShell command
// strings. Device IPs and MACs may originate from imported/shared config, so a
// crafted value like `'; <evil> ; '` must never reach the shell. net.isIP
// rejects anything that is not a clean IPv4/IPv6 literal.
function validIps(list) {
  return (list || []).filter(ip => typeof ip === 'string' && net.isIP(ip) !== 0);
}

// Escape values before embedding them in a SOAP/XML body so credentials or MAC
// strings containing <, >, & or quotes cannot break out of their element.
function xmlEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// ─────────────────────────────────────────────────────────────────────────────
// Router API providers
// ─────────────────────────────────────────────────────────────────────────────

// Router-provider calls send real credentials over plaintext HTTP. The
// save/import sanitizers run at persistence time, but a stored config can also
// reach here via a bulk settings import or a hand-edited settings.json — so the
// request path re-validates the destination itself and refuses anything that is
// not a private/local IP literal (the same rule sanitizeWifiGuard enforces).
function safeRouterTarget(routerIp) {
  const ip = String(routerIp || '').trim();
  return (net.isIP(ip) !== 0 && isPrivateOrLocal(ip)) ? ip : null;
}

const ROUTER_PROVIDERS = new Set(['tplink', 'asus', 'netgear', 'hitron', 'unifi', 'mikrotik']);

function extractCookieHeader(setCookie) {
  if (!setCookie) return '';
  const list = Array.isArray(setCookie) ? setCookie : [setCookie];
  return list
    .map(c => String(c || '').split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
}

// Router drivers (routerDrivers.js) follow each maker's real local API and
// report "blocked" only when the router confirms it. They get the HTTP helper
// below, which refuses anything but the private router address checked here.
const routerDrivers = require('./routerDrivers');
const routerPost = (url, body, headers, options) => httpPostWithMeta(url, body, headers, options);
const DRIVERS = {
  tplink: routerDrivers.createTplink(),
  asus: routerDrivers.createAsus({ post: routerPost }),
  netgear: routerDrivers.createNetgear({ post: routerPost }),
  hitron: routerDrivers.createHitron({ post: routerPost }),
  unifi: routerDrivers.createUnifi({ post: routerPost }),
  mikrotik: routerDrivers.createMikrotik({ post: routerPost })
};

// Generic HTTP webhook (for any router with a REST API or automation hook).
// A webhook confirms a block only when it answers with JSON that says so:
// {"blocked": true} or {"blocked": ["AA:BB:..", ...]} naming every device.
// Any other 2xx reply is "accepted": Lights Out never calls that blocked.
function webhookConfirms(body, deviceMacs, field, wanted) {
  let data;
  try { data = JSON.parse(String(body || '')); } catch { return false; }
  if (!data || typeof data !== 'object') return false;
  const value = data[field];
  if (value === wanted) return true;
  if (Array.isArray(value)) {
    const listed = new Set(value.map(routerDrivers.normalizeMac).filter(Boolean));
    const macs = routerDrivers.cleanMacs(deviceMacs);
    return macs.length > 0 && macs.every(mac => listed.has(mac));
  }
  return false;
}

async function webhookBlock(url, deviceMacs, headers) {
  try {
    const reply = await httpPostWithMeta(url, { action: 'block', macs: deviceMacs }, headers);
    return { success: true, provider: 'webhook', confirmed: webhookConfirms(reply.body, deviceMacs, 'blocked', true) };
  } catch (e) {
    return { success: false, provider: 'webhook', error: e.message };
  }
}

async function webhookUnblock(url, deviceMacs, headers) {
  try {
    const reply = await httpPostWithMeta(url, { action: 'unblock', macs: deviceMacs }, headers);
    return { success: true, provider: 'webhook', confirmed: webhookConfirms(reply.body, deviceMacs, 'blocked', false) };
  } catch (e) {
    return { success: false, provider: 'webhook', error: e.message };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Cleanup for rules created by the retired Windows Firewall provider. That
// provider could affect only this PC and could not enforce access for another
// LAN device, so new block/unblock attempts reject it below.
// ─────────────────────────────────────────────────────────────────────────────

const FW_RULE_PREFIX = 'LightsOut_WiFiGuard';

// Remove ALL Lights Out firewall rules (cleanup).
async function firewallCleanup() {
  try {
    await executePS(`Remove-NetFirewallRule -DisplayName '${FW_RULE_PREFIX}*' -ErrorAction SilentlyContinue`);
    return { success: true };
  } catch { return { success: false }; }
}

// ─────────────────────────────────────────────────────────────────────────────
// Nuclear option: disable the local WiFi adapter entirely.
// Use with caution -- this kills WiFi for ALL devices connected
// to this machine's hosted network, and for this machine itself.
// ─────────────────────────────────────────────────────────────────────────────

function validAdapterId(value) {
  return typeof value === 'string' && /^\{?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}?$/i.test(value);
}

async function disableWiFiAdapter(opts, hooks = {}) {
  if (opts && typeof opts === 'object' && (opts.runner || opts.statePath)) {
    const { statePath, runner } = opts;
    const run = typeof runner === 'function' ? runner : executePS;
    try {
      const adapterName = await run(
        `$ErrorActionPreference = 'Stop'; $adapter = Get-NetAdapter | Where-Object { $_.InterfaceDescription -match 'Wi-Fi|Wireless|802.11|WLAN' -and $_.Status -eq 'Up' } | Select-Object -First 1; if (-not $adapter) { exit 2 }; Disable-NetAdapter -Name $adapter.Name -Confirm:$false -ErrorAction Stop; Write-Output $adapter.Name`
      );
      const cleaned = String(adapterName || '').trim().split(/\r?\n/)[0].trim();
      if (!cleaned) {
        return { success: false, provider: 'adapter', error: 'No active Wi-Fi adapter was disabled (check administrator permissions).' };
      }
      writeAdapterState(cleaned, statePath);
      return { success: true, provider: 'adapter', adapterName: cleaned };
    } catch (e) {
      return { success: false, provider: 'adapter', error: e.message };
    }
  }
  let adapterId = null;
  try {
    // Capture identity before changing anything. Restoration must never pick
    // some other adapter that was already disabled before this run.
    adapterId = await executePS(`$adapter = Get-NetAdapter | Where-Object { $_.InterfaceDescription -match 'Wi-Fi|Wireless|802.11|WLAN' -and $_.Status -eq 'Up' } | Select-Object -First 1; if ($adapter) { Write-Output $adapter.InterfaceGuid }`);
    if (!validAdapterId(adapterId)) return { success: false, provider: 'adapter', mutationAttempted: false, error: 'No active Wi-Fi adapter found' };
    // Let the caller durably record the identity before anything changes. If
    // it cannot, refuse: a disabled adapter nobody can identify later is
    // exactly the stranded-offline case this record exists to prevent.
    if (typeof hooks.beforeMutation === 'function') {
      try { await hooks.beforeMutation({ adapterId }); }
      catch { return { success: false, provider: 'adapter', adapterId: null, mutationAttempted: false, code: 'WIFI_RECOVERY_UNSAVED', error: 'Wi-Fi Guard could not save its recovery record. No network change was requested.' }; }
    }
    await executePS(`$adapter = Get-NetAdapter | Where-Object { $_.InterfaceGuid -eq [Guid]'${adapterId}' }; if (-not $adapter) { throw 'Adapter unavailable' }; Disable-NetAdapter -InputObject $adapter -Confirm:$false -ErrorAction Stop`);
    return { success: true, provider: 'adapter', adapterId };
  } catch {
    // No identity captured means the disable command never ran: nothing to
    // compensate. With an identity, the disable may have taken effect.
    return validAdapterId(adapterId)
      ? { success: false, provider: 'adapter', adapterId, error: 'Wi-Fi adapter change was not confirmed' }
      : { success: false, provider: 'adapter', adapterId: null, mutationAttempted: false, error: 'No active Wi-Fi adapter could be identified. No network change was requested.' };
  }
}

async function enableWiFiAdapter(arg) {
  if (arg && typeof arg === 'object' && (arg.runner || arg.statePath)) {
    const { statePath, runner } = arg;
    const run = typeof runner === 'function' ? runner : executePS;
    const saved = readAdapterState(statePath);
    try {
      const cmd = saved
        ? `$ErrorActionPreference = 'Stop'; $adapter = Get-NetAdapter -Name ${quotePS(saved.adapterName)} -ErrorAction SilentlyContinue; if (-not $adapter) { $adapter = Get-NetAdapter | Where-Object { $_.InterfaceDescription -match 'Wi-Fi|Wireless|802.11|WLAN' -and $_.Status -ne 'Up' } | Select-Object -First 1 }; if ($adapter) { Enable-NetAdapter -Name $adapter.Name -Confirm:$false -ErrorAction Stop; Write-Output $adapter.Name }`
        : `$ErrorActionPreference = 'Stop'; $adapter = Get-NetAdapter | Where-Object { $_.InterfaceDescription -match 'Wi-Fi|Wireless|802.11|WLAN' -and $_.Status -ne 'Up' } | Select-Object -First 1; if ($adapter) { Enable-NetAdapter -Name $adapter.Name -Confirm:$false -ErrorAction Stop; Write-Output $adapter.Name }`;
      const adapterName = await run(cmd);
      const cleaned = String(adapterName || '').trim().split(/\r?\n/)[0].trim();
      if (!cleaned && !saved) {
        return { success: false, provider: 'adapter', error: 'No disabled Wi-Fi adapter found to re-enable.' };
      }
      clearAdapterState(statePath);
      return { success: true, provider: 'adapter', adapterName: cleaned || saved.adapterName };
    } catch (e) {
      return { success: false, provider: 'adapter', error: e.message };
    }
  }
  const adapterId = arg;
  if (!validAdapterId(adapterId)) return { success: false, provider: 'adapter', error: 'No timer-owned adapter identity is available. Restore Wi-Fi in Windows settings.' };
  try {
    await executePS(`$adapter = Get-NetAdapter | Where-Object { $_.InterfaceGuid -eq [Guid]'${adapterId}' }; if (-not $adapter) { throw 'Adapter unavailable' }; Enable-NetAdapter -InputObject $adapter -Confirm:$false -ErrorAction Stop`);
    return { success: true, provider: 'adapter' };
  } catch (e) {
    return { success: false, provider: 'adapter', error: e.message };
  }
}

// Called at app startup: if a previous run disabled the local Wi-Fi adapter
// and exited abnormally (crash/shutdown/power loss) before restoring it,
// automatically re-enable the persisted adapter and clear the state marker.
async function reconcileInterruptedAdapterBlock({ statePath, runner } = {}) {
  const saved = readAdapterState(statePath);
  if (!saved) return { reconciled: false };
  const result = await enableWiFiAdapter({ statePath, runner });
  return { reconciled: result.success, adapterName: saved.adapterName, ...result };
}

// ─────────────────────────────────────────────────────────────────────────────
// Unified block/unblock: uses the configured provider.
// ─────────────────────────────────────────────────────────────────────────────

async function blockInternet(config, hooks = {}) {
  const { provider, routerIp, routerUser, routerPass, deviceMacs, webhookUrl, webhookHeaders } = config;
  if (ROUTER_PROVIDERS.has(provider)) {
    const target = safeRouterTarget(routerIp);
    if (!target) {
      return { success: false, provider, error: 'Router address refused: must be a private/local IP (e.g. 192.168.x.x). Credentials are never sent to other hosts.' };
    }
    return DRIVERS[provider].block({ ip: target }, routerUser, routerPass, deviceMacs || []);
  }
  switch (provider) {
    case 'webhook':
      return webhookBlock(webhookUrl, deviceMacs || [], webhookHeaders || {});
    case 'firewall':
      return { success: false, provider: 'firewall', error: 'Windows Firewall on this PC cannot enforce access for another LAN device. Choose a router or webhook provider.' };
    case 'adapter':
      return disableWiFiAdapter(undefined, hooks);
    default:
      return { success: false, error: `Unknown provider: ${provider}` };
  }
}

// Check router (Hitron): sign in and read, never change anything.
async function probeRouter(config) {
  const { provider, routerIp, routerUser, routerPass } = config || {};
  if (!DRIVERS[provider] || typeof DRIVERS[provider].probe !== 'function') {
    return { success: false, provider, error: 'Check router is available for Hitron gateways.' };
  }
  const target = safeRouterTarget(routerIp);
  if (!target) return { success: false, provider, error: 'Router address refused: must be a private/local IP (e.g. 192.168.x.x). Credentials are never sent to other hosts.' };
  return DRIVERS[provider].probe({ ip: target }, routerUser, routerPass);
}

async function unblockInternet(config) {
  const { provider, routerIp, routerUser, routerPass, deviceMacs, webhookUrl, webhookHeaders } = config;
  if (ROUTER_PROVIDERS.has(provider)) {
    const target = safeRouterTarget(routerIp);
    if (!target) {
      return { success: false, provider, error: 'Router address refused: must be a private/local IP (e.g. 192.168.x.x). Credentials are never sent to other hosts.' };
    }
    return DRIVERS[provider].unblock({ ip: target }, routerUser, routerPass, deviceMacs || []);
  }
  switch (provider) {
    case 'webhook':
      return webhookUnblock(webhookUrl, deviceMacs || [], webhookHeaders || {});
    case 'firewall':
      return { success: false, provider: 'firewall', error: 'Windows Firewall LAN-device mode is unsupported; no remote-device rule was changed.' };
    case 'adapter':
      return enableWiFiAdapter(config.adapterId);
    default:
      return { success: false, error: `Unknown provider: ${provider}` };
  }
}

// Scan the local network for connected devices (arp table).
// Windows forgets quiet devices, so one empty packet to each address on this
// PC's home network makes it ask who is there (ARP). Only private /24 networks.
function wakeNeighbors(interfaces = os.networkInterfaces()) {
  const prefixes = new Set();
  for (const list of Object.values(interfaces)) for (const a of list || []) {
    if (a.family === 'IPv4' && !a.internal && a.netmask === '255.255.255.0' && isPrivateOrLocal(a.address)) prefixes.add(a.address.split('.').slice(0, 3).join('.'));
  }
  if (!prefixes.size) return Promise.resolve(0);
  return new Promise(resolve => {
    const socket = dgram.createSocket('udp4');
    let sent = 0;
    const done = () => { try { socket.close(); } catch { /* closed */ } resolve(sent); };
    socket.on('error', done);
    for (const prefix of [...prefixes].slice(0, 2)) for (let n = 1; n < 255; n++) { socket.send(Buffer.alloc(1), 9, `${prefix}.${n}`, () => {}); sent++; }
    setTimeout(done, 1500);
  });
}

// One row per device: IPv4 only, no broadcast, multicast or empty addresses.
function cleanNeighbors(entries, gateway = '') {
  const seen = new Map();
  for (const e of entries || []) {
    const ip = String(e && e.IPAddress || '');
    const mac = String(e && e.LinkLayerAddress || '').toUpperCase().replace(/:/g, '-');
    if (net.isIPv4(ip) === false || !isPrivateOrLocal(ip) || /^(127|169\.254)\./.test(ip) || /\.255$/.test(ip)) continue;
    if (!/^([0-9A-F]{2}-){5}[0-9A-F]{2}$/.test(mac) || /^(00-){5}00$|^(FF-){5}FF$|^01-00-5E/.test(mac)) continue;
    if (!seen.has(mac)) seen.set(mac, { ip, mac, interface: e.InterfaceAlias, router: Boolean(gateway) && ip === gateway });
  }
  return [...seen.values()].sort((a, b) => Number(a.ip.split('.')[3]) - Number(b.ip.split('.')[3]));
}

// The name the router knows a device by, when it answers within a second.
function hostName(ip) {
  const ask = dns.promises.reverse(ip).then(names => String(names[0] || '').split('.')[0].slice(0, 32), () => '');
  return Promise.race([ask, new Promise(resolve => setTimeout(() => resolve(''), 1000))]);
}

async function findRouter() {
  const ip = (await executePS(`(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction Stop | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1).NextHop`)).trim();
  return net.isIPv4(ip) && ip !== '0.0.0.0' && isPrivateOrLocal(ip) ? ip : '';
}

async function scanDevices({ wake = false } = {}) {
  try {
    if (wake) await wakeNeighbors();
    const raw = await executePS(
      `Get-NetNeighbor -AddressFamily IPv4 | Where-Object { $_.State -in 'Reachable','Stale','Delay','Probe' } | Select-Object IPAddress, LinkLayerAddress, InterfaceAlias | ConvertTo-Json -Compress`
    );
    if (!raw || raw === 'null') return [];
    const entries = JSON.parse(raw);
    const list = cleanNeighbors(Array.isArray(entries) ? entries : [entries], await findRouter().catch(() => ''));
    return wake ? await Promise.all(list.map(async d => ({ ...d, name: await hostName(d.ip) }))) : list;
  } catch { return []; }
}

// ─────────────────────────────────────────────────────────────────────────────
// HTTP helper
// ─────────────────────────────────────────────────────────────────────────────

// `allowSelfSigned` opts a single call out of TLS certificate validation. It is
// reserved for LAN router endpoints (which commonly ship self-signed certs) and
// is NOT applied to user-supplied webhook URLs, where a forged cert would let a
// MITM capture router credentials.
function httpPostWithMeta(url, body, extraHeaders = {}, { allowSelfSigned = false, method = 'POST', acceptRedirect = false, lenient = false } = {}) {
  return new Promise((resolve, reject) => {
    let urlObj;
    try { urlObj = new URL(url); } catch { reject(new Error('Invalid URL')); return; }
    if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
      reject(new Error('Only http:// and https:// URLs are supported'));
      return;
    }
    const isHttps = urlObj.protocol === 'https:';
    const mod = isHttps ? https : http;
    // GET (Hitron's read pages) sends no body.
    const verb = method === 'GET' ? 'GET' : 'POST';
    const data = verb === 'GET' ? '' : (typeof body === 'string' ? body : JSON.stringify(body));
    const safeExtra = {};
    if (extraHeaders && typeof extraHeaders === 'object') {
      for (const [k, v] of Object.entries(extraHeaders)) {
        const lower = String(k || '').toLowerCase().trim();
        if (!lower || lower === 'content-length' || lower === 'host' || lower === 'transfer-encoding') continue;
        if (v !== undefined && v !== null) safeExtra[k] = String(v);
      }
    }
    const options = {
      hostname: urlObj.hostname.replace(/^\[|\]$/g, ''),
      port: urlObj.port || (isHttps ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      method: verb,
      headers: verb === 'GET' ? { ...safeExtra } : {
        'Content-Type': typeof body === 'string' ? 'text/xml' : 'application/json',
        ...safeExtra,
        'Content-Length': Buffer.byteLength(data)
      },
      rejectUnauthorized: !allowSelfSigned,
      // Hitron's GoAhead server ends header lines with a bare LF and drops
      // kept-alive connections: parse leniently and open a fresh connection
      // per request. Only router drivers ask for this, and router targets are
      // already limited to private addresses.
      ...(lenient ? { insecureHTTPParser: true, agent: false } : {})
    };
    let settled = false;
    const done = (err, value) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(value);
    };
    const req = mod.request(options, (res) => {
      let bytes = 0;
      const chunks = [];
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > MAX_HTTP_RESPONSE_BYTES) {
          req.destroy();
          done(new Error('Response too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        const result = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 200 && res.statusCode < 300) {
          done(null, { body: result, status: res.statusCode, cookieHeader: extractCookieHeader(res.headers['set-cookie']), csrf: String(res.headers['x-updated-csrf-token'] || res.headers['x-csrf-token'] || '') });
        } else if (acceptRedirect && res.statusCode >= 300 && res.statusCode < 400) {
          // Hitron's web login answers with a redirect; the caller reads the
          // target path (never followed here) and the session cookie.
          let location = '';
          try { location = new URL(String(res.headers.location || ''), url).pathname; } catch { location = ''; }
          done(null, { body: result, status: res.statusCode, location, cookieHeader: extractCookieHeader(res.headers['set-cookie']) });
        } else {
          done(new Error(`HTTP ${res.statusCode || 'error'}`));
        }
      });
      res.on('aborted', () => done(new Error('Router response interrupted')));
      res.on('error', () => done(new Error('Router response failed')));
    });
    const deadline = setTimeout(() => { req.destroy(); done(new Error('Router request deadline exceeded')); }, 8000);
    req.on('close', () => clearTimeout(deadline));
    req.on('error', err => done(err));
    req.setTimeout(8000, () => { req.destroy(); done(new Error('Timeout')); });
    if (data) req.write(data);
    req.end();
  });
}


// ─────────────────────────────────────────────────────────────────────────────
// PowerShell helper
// ─────────────────────────────────────────────────────────────────────────────

function executePS(command) {
  return runBounded({ spawn, file: 'powershell.exe', args: [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command
    ], timeoutMs: 8000, maxBytes: 256 * 1024, errorPrefix: 'WIFI_GUARD' });
}

module.exports = {
  blockInternet,
  unblockInternet,
  probeRouter,
  firewallCleanup,
  scanDevices,
  cleanNeighbors,
  findRouter,
  disableWiFiAdapter,
  enableWiFiAdapter,
  reconcileInterruptedAdapterBlock,
  // Exposed for unit testing the input sanitizers that guard PowerShell
  // firewall-rule interpolation and SOAP/XML router request bodies, and the
  // request-path router destination check.
  validIps,
  xmlEscape,
  safeRouterTarget,
  webhookConfirms,
  httpPostWithMeta
};
