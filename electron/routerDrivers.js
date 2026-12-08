// Router drivers for Wi-Fi Guard: block and give back internet for chosen
// devices on the home router, and say "blocked" only when the router itself
// confirms it.
//
// Each driver follows the router maker's own local API as the widely used
// open-source clients speak it (checked 2026-12-08):
//
// - Netgear (Nighthawk, Orbi and most consumer models): the SOAP service at
//   /soap/server_sa/ on port 5000 (older firmware: port 80), as pynetgear
//   uses it. Log in with DeviceConfig:1#SOAPLogin (cookie), or with the older
//   ParentalControl:1#Authenticate. Turn on Access Control
//   (SetBlockDeviceEnable) if it is off, then for each device
//   ConfigurationStarted, SetBlockDeviceByMAC (NewAllowOrBlock=Block|Allow),
//   ConfigurationFinished. Every reply carries a ResponseCode; 000 is OK.
//   Confirm: DeviceInfo:1#GetAttachDevice2 lists each attached device with
//   AllowOrBlock. A device that is asleep or away is not listed, so its block
//   is accepted but unconfirmed.
// - ASUS (stock ASUSWRT and Asuswrt-Merlin): POST /login.cgi with
//   login_authorization=base64(user:pass) returns {"asus_token": ...}. The
//   Parental Controls rules are four nvram lists (MULTIFILTER_MAC,
//   MULTIFILTER_DEVICENAME, MULTIFILTER_MACFILTER_DAYTIME_V2,
//   MULTIFILTER_ENABLE: 0 off, 1 time schedule, 2 block), joined by '>' and
//   read back HTML-escaped ('&#62'), plus MULTIFILTER_ALL to turn the feature
//   on. Write with /applyapp.cgi (rc_service=restart_firewall,
//   action_mode=apply); read with /appGet.cgi?hook=nvram_get(...), as the
//   asusrouter library does. Confirm: read the lists back and check each
//   device's rule is 2 (block). A device that already has a rule the owner
//   made in the ASUS app is left alone and reported, never overwritten.
// - TP-Link: there is no single local API. Archer, Deco and the ISP models
//   use at least a dozen different, encrypted protocols that change with
//   firmware, and none of the public clients can block a device. So this
//   driver refuses before sending anything (no login, no password on the
//   wire) and points to the webhook provider (for example Home Assistant) or
//   the TP-Link app's own schedule. It never reports blocked.
//
// Results: { success, provider, confirmed, devices: [{ mac, state }], code?,
// error?, mutationAttempted? }. state is 'blocked' / 'allowed' (the router
// confirms), 'unconfirmed' (accepted, not visible to check) or 'skipped'
// (left alone). success:false with mutationAttempted:false means nothing on
// the router changed. An error never carries a credential or a URL.
//
// `post(url, body, headers, options)` is injected so tests run against fake
// routers on loopback. It resolves { body, cookieHeader } for a 2xx reply and
// rejects otherwise (wifiGuard.httpPostWithMeta).

'use strict';

const MAC = /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/;
const LIGHTS_OUT_RULE_NAME = 'Lights Out';

function normalizeMac(value) {
  return typeof value === 'string' && MAC.test(value.trim()) ? value.trim().toUpperCase().replace(/-/g, ':') : null;
}

function cleanMacs(list) {
  const out = [];
  for (const raw of list || []) {
    const mac = normalizeMac(raw);
    if (mac && !out.includes(mac)) out.push(mac);
  }
  return out;
}

function xmlEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function hostFor(ip) {
  return ip.includes(':') ? `[${ip}]` : ip;
}

function failure(provider, code, error, extra = {}) {
  return { success: false, provider, confirmed: false, devices: [], code, error, ...extra };
}

// ─────────────────────────────────────────────────────────────────────────────
// Netgear (SOAP)
// ─────────────────────────────────────────────────────────────────────────────

const NETGEAR_SERVICE = 'urn:NETGEAR-ROUTER:service:';
// pynetgear's captured session id: the routers accept this fixed value.
const NETGEAR_SESSION_ID = 'A7D88AE69687E58D9A00';
// (port, https). 5000 is the usual SOAP port; 80 serves it on older firmware.
const NETGEAR_PORTS = Object.freeze([[5000, false], [80, false]]);

function netgearEnvelope(body) {
  return '<?xml version="1.0" encoding="utf-8" standalone="no"?>\n'
    + '<SOAP-ENV:Envelope xmlns:SOAPSDK1="http://www.w3.org/2001/XMLSchema" xmlns:SOAPSDK2="http://www.w3.org/2001/XMLSchema-instance" xmlns:SOAPSDK3="http://schemas.xmlsoap.org/soap/encoding/" xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/">\n'
    + `<SOAP-ENV:Header>\n<SessionID>${NETGEAR_SESSION_ID}</SessionID>\n</SOAP-ENV:Header>\n${body}\n</SOAP-ENV:Envelope>\n`;
}

function netgearCallBody(service, method, params = {}) {
  const inner = Object.entries(params).map(([key, value]) => `<${key}>${xmlEscape(value)}</${key}>`).join('\n');
  return `<SOAP-ENV:Body>\n<M1:${method} xmlns:M1="${NETGEAR_SERVICE}${service}">\n${inner}\n</M1:${method}>\n</SOAP-ENV:Body>`;
}

function netgearResponseCode(text) {
  const match = /<ResponseCode>\s*(\d+)\s*<\/ResponseCode>/i.exec(String(text || ''));
  return match ? Number(match[1]) : null;
}

// Values inside one XML element, namespaces ignored.
function xmlValue(text, tag) {
  const match = new RegExp(`<(?:[\\w-]+:)?${tag}>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, 'i').exec(String(text || ''));
  return match ? match[1].trim() : null;
}

function parseNetgearDevices(text) {
  const list = xmlValue(text, 'NewAttachDevice');
  if (list === null) return null;
  const out = new Map();
  const deviceRe = /<Device>([\s\S]*?)<\/Device>/gi;
  let match;
  while ((match = deviceRe.exec(list))) {
    const mac = normalizeMac(xmlValue(match[1], 'MAC') || '');
    if (mac) out.set(mac, String(xmlValue(match[1], 'AllowOrBlock') || '').toLowerCase());
  }
  return out;
}

function createNetgear({ post }) {
  async function call(session, service, method, params, { auth = true, body = null } = {}) {
    const headers = {
      SOAPAction: `${NETGEAR_SERVICE}${service}#${method}`,
      'Cache-Control': 'no-cache',
      'Content-Type': 'text/xml; charset="utf-8"'
    };
    if (auth && session.cookie) headers.Cookie = session.cookie;
    const reply = await post(session.url, netgearEnvelope(body || netgearCallBody(service, method, params)), headers, { allowSelfSigned: session.https });
    const code = netgearResponseCode(reply.body);
    return { ok: code === 0, code, body: reply.body, cookie: reply.cookieHeader || '' };
  }

  async function loginAt(target, port, https, user, pass) {
    const session = { url: `${https ? 'https' : 'http'}://${hostFor(target.ip)}:${port}/soap/server_sa/`, https, cookie: '' };
    // Newer firmware: SOAPLogin, which answers with a session cookie.
    try {
      const v2 = await call(session, 'DeviceConfig:1', 'SOAPLogin', { Username: user, Password: pass }, { auth: false });
      if (v2.ok && v2.cookie) { session.cookie = v2.cookie; return { session }; }
      if (v2.code === 401) return { denied: true };
    } catch { /* try the older login, then the next port */ }
    // Older firmware: Authenticate, no cookie; check it with a read.
    try {
      const body = `<SOAP-ENV:Body>\n<Authenticate>\n<NewUsername>${xmlEscape(user)}</NewUsername>\n<NewPassword>${xmlEscape(pass)}</NewPassword>\n</Authenticate>\n</SOAP-ENV:Body>`;
      const v1 = await call(session, 'ParentalControl:1', 'Authenticate', {}, { auth: false, body });
      if (v1.ok) {
        const check = await call(session, 'DeviceInfo:1', 'GetInfo', {});
        if (check.ok) return { session };
      }
      if (v1.code === 401) return { denied: true };
    } catch { /* next port */ }
    return { unreachable: true };
  }

  async function login(target, user, pass) {
    const ports = target.port ? [[target.port, Boolean(target.https)]] : NETGEAR_PORTS;
    let denied = false;
    for (const [port, https] of ports) {
      const result = await loginAt(target, port, https, user, pass);
      if (result.session) return result.session;
      if (result.denied) denied = true;
    }
    return denied ? 'denied' : null;
  }

  async function configure(session, method, params) {
    const started = await call(session, 'DeviceConfig:1', 'ConfigurationStarted', { NewSessionID: NETGEAR_SESSION_ID });
    if (!started.ok) return false;
    const done = await call(session, 'DeviceConfig:1', method, params);
    const finished = await call(session, 'DeviceConfig:1', 'ConfigurationFinished', { NewStatus: 'ChangesApplied' });
    return done.ok && finished.ok;
  }

  async function setDevices(target, user, pass, rawMacs, wanted) {
    const macs = cleanMacs(rawMacs);
    if (!macs.length) return failure('netgear', 'NO_DEVICES', 'Choose at least one device for Wi-Fi Guard.', { mutationAttempted: false });
    let session;
    try { session = await login(target, user, pass); } catch { session = null; }
    if (session === 'denied') return failure('netgear', 'ROUTER_LOGIN_FAILED', 'The Netgear router did not accept the admin user name or password. Nothing was changed.', { mutationAttempted: false });
    if (!session) return failure('netgear', 'ROUTER_UNREACHABLE', 'Lights Out could not reach the Netgear router\'s local API (ports 5000 and 80). Nothing was changed.', { mutationAttempted: false });
    const devices = [];
    let attempted = false;
    try {
      if (wanted === 'Block') {
        // Access Control must be on for a block to apply.
        const status = await call(session, 'DeviceConfig:1', 'GetBlockDeviceEnableStatus', {});
        const enabled = status.ok && /^1$/.test(String(xmlValue(status.body, 'NewBlockDeviceEnable') || ''));
        if (!enabled) {
          attempted = true;
          if (!(await configure(session, 'SetBlockDeviceEnable', { NewBlockDeviceEnable: '1' }))) {
            return failure('netgear', 'ROUTER_REFUSED', 'The Netgear router did not turn on Access Control. Nothing was blocked.', { mutationAttempted: true });
          }
        }
      }
      for (const mac of macs) {
        attempted = true;
        const ok = await configure(session, 'SetBlockDeviceByMAC', { NewAllowOrBlock: wanted, NewMACAddress: mac });
        if (!ok) devices.push({ mac, state: 'failed' });
        else devices.push({ mac, state: 'pending' });
      }
      // Read back what the router now says about each attached device.
      const list = await call(session, 'DeviceInfo:1', 'GetAttachDevice2', {});
      const seen = list.ok ? parseNetgearDevices(list.body) : null;
      for (const device of devices) {
        if (device.state === 'failed') continue;
        const state = seen ? seen.get(device.mac) : undefined;
        if (state === wanted.toLowerCase()) device.state = wanted === 'Block' ? 'blocked' : 'allowed';
        else if (state === undefined) device.state = 'unconfirmed';
        else device.state = 'failed';
      }
    } catch {
      return failure('netgear', 'ROUTER_ERROR', 'The Netgear router stopped answering part-way. Lights Out will give Wi-Fi back.', { mutationAttempted: attempted, devices });
    }
    return summarize('netgear', devices, wanted === 'Block');
  }

  return {
    block: (target, user, pass, macs) => setDevices(target, user, pass, macs, 'Block'),
    unblock: (target, user, pass, macs) => setDevices(target, user, pass, macs, 'Allow')
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// ASUS (ASUSWRT / Merlin)
// ─────────────────────────────────────────────────────────────────────────────

const ASUS_USER_AGENT = 'asusrouter--DUTUtil-';
const ASUS_KEYS = Object.freeze({
  mac: 'MULTIFILTER_MAC',
  name: 'MULTIFILTER_DEVICENAME',
  timemap: 'MULTIFILTER_MACFILTER_DAYTIME_V2',
  type: 'MULTIFILTER_ENABLE'
});
const ASUS_STATE = 'MULTIFILTER_ALL';
const ASUS_DEFAULT_TIMEMAP = 'W03E21000700<W04122000800';
const ASUS_BLOCK = '2';

function splitAsus(value) {
  const text = String(value == null ? '' : value);
  if (!text) return [];
  return text.replace(/&#62;?/g, '>').replace(/&#60;?/g, '<').split('>');
}

function readAsusRules(data) {
  const lists = Object.fromEntries(Object.entries(ASUS_KEYS).map(([field, key]) => [field, splitAsus(data[key])]));
  const rules = [];
  lists.mac.forEach((rawMac, index) => {
    if (!rawMac) return;
    rules.push({
      mac: normalizeMac(rawMac) || rawMac,
      name: lists.name[index] || '',
      timemap: lists.timemap[index] || ASUS_DEFAULT_TIMEMAP,
      type: lists.type[index] || '0'
    });
  });
  return rules;
}

function writeAsusRules(rules) {
  const out = {};
  for (const [field, key] of Object.entries(ASUS_KEYS)) out[key] = rules.map(rule => String(rule[field] || '')).join('>');
  return out;
}

function parseLooseJson(text) {
  const raw = String(text || '').trim();
  try { return JSON.parse(raw); } catch { /* ASUS sometimes leaves a trailing comma */ }
  try { return JSON.parse(raw.replace(/,\s*}/g, '}')); } catch { return null; }
}

function createAsus({ post }) {
  async function login(target, user, pass) {
    const base = `${target.https ? 'https' : 'http'}://${hostFor(target.ip)}${target.port ? `:${target.port}` : ''}`;
    const token = Buffer.from(`${user}:${pass}`, 'utf8').toString('base64');
    let reply;
    try {
      reply = await post(`${base}/login.cgi`, `login_authorization=${encodeURIComponent(token)}`,
        { 'User-Agent': ASUS_USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' }, { allowSelfSigned: Boolean(target.https) });
    } catch { return null; }
    const data = parseLooseJson(reply.body);
    if (!data || typeof data.asus_token !== 'string' || !data.asus_token) return 'denied';
    return { base, https: Boolean(target.https), headers: { 'User-Agent': ASUS_USER_AGENT, Cookie: `asus_token=${data.asus_token}` } };
  }

  async function read(session) {
    const hook = [ASUS_STATE, ...Object.values(ASUS_KEYS)].map(key => `nvram_get(${key});`).join('');
    const reply = await post(`${session.base}/appGet.cgi`, `hook=${encodeURIComponent(hook)}`,
      { ...session.headers, 'Content-Type': 'application/x-www-form-urlencoded' }, { allowSelfSigned: session.https });
    const data = parseLooseJson(reply.body);
    if (!data || typeof data !== 'object' || !Object.prototype.hasOwnProperty.call(data, ASUS_KEYS.mac)) throw new Error('unexpected');
    return { enabled: String(data[ASUS_STATE]) === '1', rules: readAsusRules(data) };
  }

  async function apply(session, values) {
    const body = { rc_service: 'restart_firewall', action_mode: 'apply', ...values };
    const reply = await post(`${session.base}/applyapp.cgi`, encodeURIComponent(JSON.stringify(body)),
      { ...session.headers, 'Content-Type': 'application/x-www-form-urlencoded' }, { allowSelfSigned: session.https });
    const data = parseLooseJson(reply.body);
    return Boolean(data && data.run_service === 'restart_firewall');
  }

  async function setDevices(target, user, pass, rawMacs, block) {
    const macs = cleanMacs(rawMacs);
    if (!macs.length) return failure('asus', 'NO_DEVICES', 'Choose at least one device for Wi-Fi Guard.', { mutationAttempted: false });
    const session = await login(target, user, pass);
    if (session === null) return failure('asus', 'ROUTER_UNREACHABLE', 'Lights Out could not reach the ASUS router. Nothing was changed.', { mutationAttempted: false });
    if (session === 'denied') return failure('asus', 'ROUTER_LOGIN_FAILED', 'The ASUS router did not accept the admin user name or password. Nothing was changed.', { mutationAttempted: false });
    let before;
    try { before = await read(session); } catch {
      return failure('asus', 'ROUTER_UNSUPPORTED', 'This ASUS router did not answer the Parental Controls read. Nothing was changed.', { mutationAttempted: false });
    }
    const devices = [];
    const rules = before.rules.map(rule => ({ ...rule }));
    for (const mac of macs) {
      const index = rules.findIndex(rule => rule.mac === mac);
      const ours = index >= 0 && rules[index].name === LIGHTS_OUT_RULE_NAME;
      if (block) {
        // A rule the owner made in the ASUS app is theirs: never overwrite it.
        if (index >= 0 && !ours) { devices.push({ mac, state: 'skipped', reason: 'has its own Parental Controls rule on the router' }); continue; }
        if (index >= 0) rules[index].type = ASUS_BLOCK;
        else rules.push({ mac, name: LIGHTS_OUT_RULE_NAME, timemap: ASUS_DEFAULT_TIMEMAP, type: ASUS_BLOCK });
        devices.push({ mac, state: 'pending' });
      } else {
        if (index >= 0 && ours) rules.splice(index, 1);
        devices.push({ mac, state: index >= 0 && !ours ? 'skipped' : 'pending' });
      }
    }
    if (!devices.some(device => device.state === 'pending')) return summarize('asus', devices, block);
    const values = writeAsusRules(rules);
    if (block && !before.enabled) values[ASUS_STATE] = '1';
    let applied = false;
    try { applied = await apply(session, values); } catch { applied = false; }
    if (!applied) return failure('asus', 'ROUTER_REFUSED', 'The ASUS router did not apply the Parental Controls change.', { mutationAttempted: true, devices });
    // Read the router's own settings back. A firewall restart can take a few
    // seconds; the stored rule is what the router enforces once it is back.
    let after;
    try { after = await read(session); } catch { after = null; }
    for (const device of devices) {
      if (device.state !== 'pending') continue;
      if (!after) { device.state = 'unconfirmed'; continue; }
      const rule = after.rules.find(item => item.mac === device.mac);
      if (block) device.state = rule && rule.type === ASUS_BLOCK && after.enabled ? 'blocked' : 'failed';
      else device.state = !rule || rule.type !== ASUS_BLOCK ? 'allowed' : 'failed';
    }
    return summarize('asus', devices, block);
  }

  return {
    block: (target, user, pass, macs) => setDevices(target, user, pass, macs, true),
    unblock: (target, user, pass, macs) => setDevices(target, user, pass, macs, false)
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// TP-Link: refused before anything is sent
// ─────────────────────────────────────────────────────────────────────────────

const TPLINK_UNSUPPORTED = 'TP-Link routers have no single local API Lights Out can confirm a block with, so Lights Out does not sign in to them. Use the Custom webhook (for example with Home Assistant), or the TP-Link app\'s own Parental Controls schedule. Nothing was changed.';

function createTplink() {
  const refuse = () => Promise.resolve(failure('tplink', 'ROUTER_UNSUPPORTED', TPLINK_UNSUPPORTED, { mutationAttempted: false }));
  return { block: refuse, unblock: refuse };
}

// ─────────────────────────────────────────────────────────────────────────────
// Summary
// ─────────────────────────────────────────────────────────────────────────────

// success: every device the driver acted on was accepted (none failed).
// confirmed: the router itself showed every one of them in the wanted state.
function summarize(provider, devices, block) {
  const acted = devices.filter(device => device.state !== 'skipped');
  const failed = acted.filter(device => device.state === 'failed');
  const unconfirmed = acted.filter(device => device.state === 'unconfirmed');
  const skipped = devices.filter(device => device.state === 'skipped');
  if (!acted.length) {
    return failure(provider, 'NOTHING_CHANGED', `Every chosen device has its own rule on the router, so Lights Out left them alone. Nothing was ${block ? 'blocked' : 'changed'}.`, { mutationAttempted: false, devices });
  }
  if (failed.length) {
    return failure(provider, block ? 'NOT_CONFIRMED' : 'RESTORE_NOT_CONFIRMED',
      block ? `The router did not confirm the block for ${failed.length} of ${acted.length} devices. Lights Out will give Wi-Fi back.`
        : `The router did not confirm Wi-Fi is back for ${failed.length} of ${acted.length} devices.`,
      { mutationAttempted: true, devices });
  }
  const confirmed = unconfirmed.length === 0;
  let note = null;
  if (unconfirmed.length) note = `The router accepted the change; ${unconfirmed.length} of ${acted.length} devices were not online for Lights Out to confirm it.`;
  if (skipped.length) note = `${note ? `${note} ` : ''}${skipped.length} device${skipped.length === 1 ? ' has its' : 's have their'} own rule on the router and ${skipped.length === 1 ? 'was' : 'were'} left alone.`;
  return { success: true, provider, confirmed, devices, note };
}

module.exports = {
  createNetgear,
  createAsus,
  createTplink,
  summarize,
  normalizeMac,
  cleanMacs,
  xmlEscape,
  // Exposed for unit tests.
  parseNetgearDevices,
  netgearResponseCode,
  readAsusRules,
  writeAsusRules,
  splitAsus,
  LIGHTS_OUT_RULE_NAME,
  TPLINK_UNSUPPORTED,
  NETGEAR_PORTS
};
