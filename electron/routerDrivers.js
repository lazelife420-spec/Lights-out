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
// - UniFi (Ubiquiti): the Network app's local API, /proxy/network on UniFi OS
//   consoles (port 443) or port 8443 when self-hosted. block-sta / unblock-sta
//   at /cmd/stamgr; confirm: /stat/user/<mac> says blocked.
// - MikroTik (RouterOS 7): REST, /rest/ip/firewall/filter. One drop rule per
//   device named Lights Out, placed first in the forward chain; confirm: read
//   the chain back and check nothing that could let traffic through comes
//   before it. Only rules with that name are ever removed. A connection the
//   router already fast-tracked can run on until it closes.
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
// Hitron (ISP gateways: CGNM, CGN3, CGNV4, CODA)
// ─────────────────────────────────────────────────────────────────────────────
//
// Hitron gateways have one per-device control: Security > Device Filter. Each
// managed device is a rule (host name, MAC, managed YES/NO, all day or days and
// times), and one switch for the whole list: "Allow All", "Allow Listed" or
// "Block Listed". "Block Listed" blocks every listed device at all times.
//
// Two firmware families speak to it differently:
// - The CODA app API (CODA-4582/4680, some CGNM): POST /1/Device/Users/Login
//   with model={"username","password"}, GET /1/Device/Users/CSRF, then
//   /1/Device/Hosts and /1/Device/Firewall/DeviceFilter
//   ({Type, Rules_List:[{hostName, macAddr, managed, blockAllTime, ...}]},
//   written with model=<json>, csrf and _method=PUT). Replies carry errCode
//   "000" on success. ISP builds often switch it off ({"errCode":"998",
//   "errMsg":"App feature is not enabled!"}), as on the owner's CGNM-2250-SHW.
// - The web admin (GoAhead server): GET /login.htm sets a preSession cookie,
//   POST /goform/login with usr, pwd, forcelogoff and preSession sets the
//   userid cookie. Its read pages are data/*.asp (JSON), its writes goform/*.
//   The page names differ by ISP build and are not public, so after signing
//   in Lights Out finds them itself: it reads index.htm and the scripts and
//   pages it loads (same router only, at most HITRON_MAX_PAGES) and picks the
//   Device Filter read and write names from them.
//
// Safety: Lights Out only adds its own rules, named "LightsOut" + the last four
// MAC digits, and switches the list to "Block Listed" only when every rule on
// the router is its own. If the owner already uses Device Filter, or the list
// is set to "Allow Listed", it changes nothing and says so. Every write is
// read back; a block is "blocked" only when the router shows the list on
// "Block Listed" with the device's rule in it. If the read-back does not
// match, Lights Out writes the router's previous settings back. Restoring
// removes only Lights Out's rules and puts the list back to "Allow All" when
// none are left. `probe` signs in and reads without changing anything, and
// reports what it found (page names, field names, counts; never a MAC or a
// password) so the owner can check support before the first block.

const HITRON_PREFIX = 'LightsOut';
const HITRON_MAX_PAGES = 24;
const HITRON_TYPES = Object.freeze({ allowAll: 'Allow All', allowListed: 'Allow Listed', blockListed: 'Block Listed' });
const HITRON_TYPE_VALUES = new Set(Object.values(HITRON_TYPES));
const HITRON_FILTER_WORDS = /device_?filter|devfilter|devicefilt|mac_?filter|managed_?dev|parental/i;
const HITRON_FORM = { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' };

function hitronRuleName(mac) {
  return HITRON_PREFIX + String(mac || '').replace(/[^0-9A-F]/gi, '').slice(-4).toUpperCase();
}

function hitronYes(value) {
  return value === true || value === 1 || /^(yes|1|true|on|enable(d)?)$/i.test(String(value ?? '').trim());
}

function formBody(fields) {
  return Object.entries(fields).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`).join('&');
}

function mergeCookies(...headers) {
  const jar = new Map();
  for (const header of headers) {
    for (const part of String(header || '').split(';')) {
      const index = part.indexOf('=');
      if (index > 0) jar.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
    }
  }
  return [...jar].map(([key, value]) => `${key}=${value}`).join('; ');
}

function cookieValue(header, name) {
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return '';
}

// Finds the Device Filter settings in a reply whose exact shape varies by
// firmware: an object whose list of rules carries MAC addresses, plus one
// key holding "Allow All" / "Allow Listed" / "Block Listed".
function parseHitronFilter(text) {
  const data = parseLooseJson(text);
  if (!data || typeof data !== 'object') return null;
  const roots = Array.isArray(data) ? data.filter(item => item && typeof item === 'object') : [data];
  for (const root of roots) {
    const typeKey = Object.keys(root).find(key => typeof root[key] === 'string' && HITRON_TYPE_VALUES.has(root[key].trim()));
    const rulesKey = Object.keys(root).find(key => Array.isArray(root[key]) && root[key].every(item => item && typeof item === 'object'));
    if (!typeKey || !rulesKey) continue;
    const sample = root[rulesKey][0] || {};
    const macKey = Object.keys(sample).find(key => /^mac(addr(ess)?)?$/i.test(key)) || 'macAddr';
    const nameKey = Object.keys(sample).find(key => /^host_?name$|^name$|^devname$/i.test(key)) || 'hostName';
    const managedKey = Object.keys(sample).find(key => /^managed$|^enable(d)?$/i.test(key)) || 'managed';
    const rules = root[rulesKey].map(raw => ({
      raw,
      mac: normalizeMac(raw[macKey]),
      name: String(raw[nameKey] ?? ''),
      managed: !(managedKey in raw) || hitronYes(raw[managedKey])
    }));
    return { root, typeKey, rulesKey, macKey, nameKey, managedKey, type: root[typeKey].trim(), rules, ruleKeys: Object.keys(sample) };
  }
  return null;
}

function hitronIsOurs(rule) {
  return rule.name.startsWith(HITRON_PREFIX) && rule.name === hitronRuleName(rule.mac);
}

// A new rule copies the field names (and string/YES-NO style) of the rules
// the router already returns, and falls back to the CODA field names.
function hitronNewRule(filter, mac) {
  const rule = {
    hostName: hitronRuleName(mac), macAddr: mac, managed: 'YES', blockAllTime: 'YES', blockedWeekdays: '1111111',
    tacStartHour: '00', tacStartMin: '00', tacEndHour: '23', tacEndMin: '59', allowChange: true
  };
  if (filter.rules.length) {
    const sample = filter.rules[0].raw;
    const shaped = {};
    for (const key of Object.keys(sample)) {
      if (key === filter.macKey) shaped[key] = mac;
      else if (key === filter.nameKey) shaped[key] = hitronRuleName(mac);
      else if (key === filter.managedKey) shaped[key] = typeof sample[key] === 'string' ? (/^(yes|no)$/i.test(sample[key]) ? 'YES' : '1') : true;
      else if (/alltime|allday/i.test(key)) shaped[key] = typeof sample[key] === 'string' ? (/^(yes|no)$/i.test(sample[key]) ? 'YES' : '1') : true;
      else if (/^id$|index/i.test(key)) continue;
      else shaped[key] = sample[key];
    }
    return shaped;
  }
  return rule;
}

// Picks Device Filter page names out of the web admin's own pages.
function findHitronEndpoints(texts) {
  const found = { read: [], write: [], csrf: [], devices: [], logout: [] };
  const seen = new Set();
  for (const text of texts) {
    for (const match of String(text || '').matchAll(/['"(]\/?((?:data|goform)\/[A-Za-z0-9_]+(?:\.asp)?)/g)) {
      const name = `/${match[1]}`;
      if (seen.has(name)) continue;
      seen.add(name);
      if (/^\/data\//.test(name) && HITRON_FILTER_WORDS.test(name)) found.read.push(name);
      else if (/^\/goform\//.test(name) && HITRON_FILTER_WORDS.test(name)) found.write.push(name);
      else if (/csrf/i.test(name)) found.csrf.push(name);
      else if (/^\/data\/.*(connectinfo|hosts|lanuser|attached)/i.test(name)) found.devices.push(name);
      else if (/^\/goform\/log_?out/i.test(name)) found.logout.push(name);
    }
  }
  return found;
}

function findHitronPages(text) {
  const pages = [];
  for (const match of String(text || '').matchAll(/(?:src|href)\s*=\s*['"]([A-Za-z0-9_./-]+\.(?:js|htm|html))['"]|['"]([A-Za-z0-9_/-]+\.htm)['"]/g)) {
    const raw = match[1] || match[2];
    if (!raw || /^\/\//.test(raw) || /thirdparty|jquery-|bootstrap|html5shim/i.test(raw)) continue;
    pages.push(raw.startsWith('/') ? raw : `/${raw.replace(/^\.\//, '')}`);
  }
  // Device Filter and Security pages first.
  return [...new Set(pages)].sort((a, b) => Number(/filter|secur|parent|firewall/i.test(b)) - Number(/filter|secur|parent|firewall/i.test(a)));
}

function createHitron({ post: rawPost }) {
  // Every Hitron request: lenient header parsing, no kept-alive connection
  // (GoAhead), and redirects handed back rather than followed.
  const post = (url, body, headers, options = {}) => rawPost(url, body, headers, { ...options, lenient: true });
  const get = (url, headers) => post(url, '', headers, { method: 'GET', acceptRedirect: true });

  async function loginApp(base, user, pass) {
    let reply;
    try { reply = await post(`${base}/1/Device/Users/Login`, formBody({ model: JSON.stringify({ username: user, password: pass }) }), HITRON_FORM, { acceptRedirect: true }); } catch { return null; }
    const data = parseLooseJson(reply.body);
    if (!data || typeof data !== 'object') return null;
    if (data.errCode === '998') return null; // app API switched off on this build
    if (data.result !== 'success' && data.errCode !== '000') return { denied: true, routerSaid: String(data.errMsg || '').slice(0, 80) };
    const cookie = reply.cookieHeader;
    let csrf = '';
    try { csrf = String(parseLooseJson((await get(`${base}/1/Device/Users/CSRF`, { Cookie: cookie })).body)?.CSRF || ''); } catch { csrf = ''; }
    return {
      api: 'app', base, cookie, csrf,
      endpoints: { read: '/1/Device/Firewall/DeviceFilter', write: '/1/Device/Firewall/DeviceFilter', devices: '/1/Device/Hosts', logout: '/1/Device/Users/Logout' }
    };
  }

  async function loginWeb(base, user, pass) {
    let pre;
    try { pre = await get(`${base}/login.htm`, {}); } catch { return null; }
    const preCookie = pre.cookieHeader || '';
    // CGNM-2250 (Shaw/Rogers) login.htm: $.post("goform/login", {user, pwd,
    // rememberMe, pwdCookieFlag}), password in plain form fields; success is
    // a reply naming index.htm (the page then goes there), anything else is
    // the reason ("Wrong Password"). Older CGN builds name the fields usr and
    // add forcelogoff and a preSession cookie: tried only when the router
    // says the fields were empty, so a password is never checked twice.
    const send = async fields => {
      const reply = await post(`${base}/goform/login`, formBody(fields), { ...HITRON_FORM, ...(preCookie ? { Cookie: preCookie } : {}) }, { acceptRedirect: true });
      return { reply, cookie: mergeCookies(preCookie, reply.cookieHeader) };
    };
    const accepted = attempt => /index\.htm/i.test(attempt.reply.body) || /index\.htm/i.test(attempt.reply.location || '') || Boolean(cookieValue(attempt.cookie, 'userid'));
    let attempt;
    try { attempt = await send({ user, pwd: pass, rememberMe: '0', pwdCookieFlag: '0' }); } catch { return null; }
    if (!accepted(attempt) && /empty/i.test(attempt.reply.body)) {
      const preSession = cookieValue(preCookie, 'preSession');
      try { attempt = await send({ usr: user, pwd: pass, forcelogoff: 0, preSession }); } catch { return null; }
    }
    // What the router said, for the error (its reply only, never the request).
    const routerSaid = String(attempt.reply.body || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!accepted(attempt) || /login\.htm/i.test(attempt.reply.location || '')) return { denied: true, routerSaid };
    const session = { api: 'web', base, cookie: attempt.cookie, csrf: '', endpoints: { read: null, write: null, devices: null, logout: null } };
    // Discover the Device Filter page names from the admin's own pages.
    const texts = [];
    const queue = ['/index.htm'];
    const visited = new Set();
    while (queue.length && visited.size < HITRON_MAX_PAGES) {
      const page = queue.shift();
      if (visited.has(page)) continue;
      visited.add(page);
      let text = '';
      try {
        const reply = await get(`${base}${page}`, { Cookie: session.cookie });
        if (reply.status >= 300) { if (page === '/index.htm') return { denied: true, routerSaid: 'signed in, but the admin page went back to login' }; continue; }
        text = reply.body;
      } catch { continue; }
      texts.push(text);
      for (const next of findHitronPages(text)) if (!visited.has(next)) queue.push(next);
      const found = findHitronEndpoints(texts);
      if (found.read.length && found.write.length && visited.size >= 4) break;
    }
    const found = findHitronEndpoints(texts);
    const pick = list => list.find(name => /device_?filter/i.test(name)) || list[0] || null;
    session.endpoints = { read: pick(found.read), write: pick(found.write), devices: found.devices[0] || null, logout: found.logout[0] || null, pagesRead: visited.size };
    if (found.csrf[0]) {
      try { session.csrf = String(parseLooseJson((await get(`${base}${found.csrf[0]}`, { Cookie: session.cookie })).body)?.CSRF || ''); } catch { session.csrf = ''; }
    }
    return session;
  }

  async function login(target, user, pass) {
    const base = `http://${hostFor(target.ip)}${target.port ? `:${target.port}` : ''}`;
    const app = await loginApp(base, user, pass);
    if (app && !app.denied) return app;
    const web = await loginWeb(base, user, pass);
    if (web === null && app && app.denied) return app;
    return web;
  }

  async function logout(session) {
    if (!session?.endpoints?.logout) return;
    try {
      if (session.api === 'app') await post(`${session.base}${session.endpoints.logout}`, formBody({ csrf: session.csrf }), { ...HITRON_FORM, Cookie: session.cookie }, { acceptRedirect: true });
      else await get(`${session.base}${session.endpoints.logout}`, { Cookie: session.cookie });
    } catch { /* best effort */ }
  }

  async function read(session) {
    if (!session.endpoints.read) return null;
    const reply = await get(`${session.base}${session.endpoints.read}`, { Cookie: session.cookie });
    if (reply.status >= 300) return null;
    return parseHitronFilter(reply.body);
  }

  async function write(session, filter, rules, type) {
    const root = { ...filter.root, [filter.typeKey]: type, [filter.rulesKey]: rules };
    delete root.errCode; delete root.errMsg;
    const fields = { model: JSON.stringify(root) };
    if (session.csrf) fields.csrf = session.csrf;
    if (session.api === 'app') fields._method = 'PUT';
    const reply = await post(`${session.base}${session.endpoints.write}`, formBody(fields), { ...HITRON_FORM, Cookie: session.cookie }, { acceptRedirect: true });
    const data = parseLooseJson(reply.body);
    // A JSON reply must say OK; the web admin may answer with a page instead.
    if (data && typeof data === 'object' && 'errCode' in data && data.errCode !== '000') return false;
    return reply.status < 300 || !/login\.htm/i.test(reply.location || '');
  }

  const unreachable = () => failure('hitron', 'ROUTER_UNREACHABLE', 'Lights Out could not reach the Hitron gateway. Nothing was changed.', { mutationAttempted: false });
  const denied = said => failure('hitron', 'ROUTER_LOGIN_FAILED', `The Hitron gateway did not accept the admin user name (usually cusadmin) or password${said ? ` (it said: "${said}")` : ''}. Nothing was changed.`, { mutationAttempted: false, routerSaid: said || null });
  // An empty user name or password is refused here, before anything is sent.
  const missing = (user, pass) => (!String(user || '').trim() || !String(pass || '')
    ? failure('hitron', 'ROUTER_LOGIN_MISSING', `Enter the router ${!String(user || '').trim() ? 'user name (usually cusadmin)' : 'password'} in Wi-Fi Guard. Nothing was sent to the router.`, { mutationAttempted: false })
    : null);
  const unsupported = why => failure('hitron', 'ROUTER_UNSUPPORTED', `${why} Nothing was changed. Use Check router to see what Lights Out found, or use the Custom webhook.`, { mutationAttempted: false });

  async function setDevices(target, user, pass, rawMacs, block) {
    const macs = cleanMacs(rawMacs);
    if (!macs.length) return failure('hitron', 'NO_DEVICES', 'Choose at least one device for Wi-Fi Guard.', { mutationAttempted: false });
    const absent = missing(user, pass);
    if (absent) return absent;
    const session = await login(target, user, pass);
    if (session === null) return unreachable();
    if (session.denied) return denied(session.routerSaid);
    try {
      if (!session.endpoints.read || !session.endpoints.write) return unsupported('Lights Out could not find this Hitron gateway\'s Device Filter settings.');
      let before;
      try { before = await read(session); } catch { before = null; }
      if (!before) return unsupported('This Hitron gateway\'s Device Filter settings were not in a form Lights Out knows.');
      const foreign = before.rules.filter(rule => !hitronIsOurs(rule));
      const devices = [];
      let rules = before.rules.map(rule => rule.raw);
      let type = before.type;
      if (block) {
        if (before.type === HITRON_TYPES.allowListed) return unsupported('Device Filter on this gateway is set to Allow Listed, which Lights Out leaves alone.');
        if (foreign.length) return unsupported('Device Filter on this gateway already has your own managed devices; Lights Out will not change how they are filtered.');
        for (const mac of macs) {
          if (!before.rules.some(rule => rule.mac === mac)) rules.push(hitronNewRule(before, mac));
          devices.push({ mac, state: 'pending' });
        }
        type = HITRON_TYPES.blockListed;
      } else {
        for (const mac of macs) {
          const rule = before.rules.find(item => item.mac === mac);
          devices.push({ mac, state: rule && !hitronIsOurs(rule) ? 'skipped' : 'pending' });
        }
        const drop = new Set(macs);
        rules = before.rules.filter(rule => !(hitronIsOurs(rule) && drop.has(rule.mac))).map(rule => rule.raw);
        const left = before.rules.filter(rule => !(hitronIsOurs(rule) && drop.has(rule.mac)));
        if (!left.length && before.type === HITRON_TYPES.blockListed) type = HITRON_TYPES.allowAll;
        if (!devices.some(device => device.state === 'pending')) return summarize('hitron', devices, block);
      }
      let written = false;
      try { written = await write(session, before, rules, type); } catch { written = false; }
      let after = null;
      try { after = await read(session); } catch { after = null; }
      for (const device of devices) {
        if (device.state !== 'pending') continue;
        if (!after) { device.state = written ? 'unconfirmed' : 'failed'; continue; }
        const rule = after.rules.find(item => item.mac === device.mac);
        if (block) device.state = after.type === HITRON_TYPES.blockListed && rule && rule.managed ? 'blocked' : 'failed';
        else device.state = !rule || after.type !== HITRON_TYPES.blockListed ? 'allowed' : 'failed';
      }
      // A block the router did not take is undone at once: the router's
      // previous Device Filter settings go back exactly as they were read.
      if (block && devices.some(device => device.state === 'failed')) {
        try { await write(session, before, before.rules.map(rule => rule.raw), before.type); } catch { /* the lifecycle retries the restore */ }
      }
      if (!written && devices.every(device => device.state !== 'blocked' && device.state !== 'allowed')) {
        return failure('hitron', 'ROUTER_REFUSED', 'The Hitron gateway did not take the Device Filter change.', { mutationAttempted: true, devices });
      }
      return summarize('hitron', devices, block);
    } finally {
      await logout(session);
    }
  }

  // Signs in and reads, changes nothing. No MAC address or password in the reply.
  async function probe(target, user, pass) {
    const absent = missing(user, pass);
    if (absent) return absent;
    const session = await login(target, user, pass);
    if (session === null) return unreachable();
    if (session.denied) return denied(session.routerSaid);
    try {
      let filter = null;
      try { filter = await read(session); } catch { filter = null; }
      const ready = Boolean(filter && session.endpoints.write);
      const report = {
        success: true, provider: 'hitron', changed: false, api: session.api, ready,
        endpoints: { read: session.endpoints.read, write: session.endpoints.write, devices: session.endpoints.devices, pagesRead: session.endpoints.pagesRead || 0 },
        filter: filter ? { type: filter.type, typeKey: filter.typeKey, rulesKey: filter.rulesKey, ruleKeys: filter.ruleKeys, rules: filter.rules.length, yours: filter.rules.filter(rule => !hitronIsOurs(rule)).length } : null
      };
      if (!session.endpoints.read || !session.endpoints.write) report.note = 'Signed in, but Lights Out could not find the Device Filter settings on this gateway. Use the Custom webhook, and send this report with Copy diagnostics.';
      else if (!filter) report.note = 'Signed in and found Device Filter, but its settings were not in a form Lights Out knows. Use the Custom webhook, and send this report with Copy diagnostics.';
      else if (filter.type === HITRON_TYPES.allowListed || report.filter.yours) report.note = 'Signed in and read Device Filter. It already has your own settings, so Lights Out will not block devices here; use the Custom webhook.';
      else report.note = 'Signed in and read Device Filter. Lights Out can block and give back Wi-Fi on this gateway. Nothing was changed.';
      if (filter && (filter.type === HITRON_TYPES.allowListed || report.filter.yours)) report.ready = false;
      return report;
    } finally {
      await logout(session);
    }
  }

  return {
    block: (target, user, pass, macs) => setDevices(target, user, pass, macs, true),
    unblock: (target, user, pass, macs) => setDevices(target, user, pass, macs, false),
    probe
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

// ─────────────────────────────────────────────────────────────────────────────
// UniFi (Ubiquiti consoles and the self-hosted UniFi Network app)
// ─────────────────────────────────────────────────────────────────────────────

// UniFi OS consoles (Dream Machine, Cloud Gateway, Cloud Key) answer on 443
// and put the Network app under /proxy/network. The self-hosted app answers
// on 8443 with no prefix.
const UNIFI_PLACES = Object.freeze([
  { port: 443, login: '/api/auth/login', prefix: '/proxy/network' },
  { port: 8443, login: '/api/login', prefix: '' }
]);

// UniFi OS wants its anti-forgery token on every write. It comes as a reply
// header, and inside the session cookie's own token on versions without one.
function unifiCsrf(reply) {
  if (reply.csrf) return reply.csrf;
  const token = /(?:^|;\s*)TOKEN=([^;]+)/.exec(reply.cookieHeader || '');
  const body = token ? token[1].split('.')[1] : '';
  if (!body) return '';
  try { return String(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')).csrfToken || ''); } catch { return ''; }
}

function createUnifi({ post }) {
  async function login(target, user, pass) {
    const places = target.port ? UNIFI_PLACES.map(p => ({ ...p, port: target.port })) : UNIFI_PLACES;
    let denied = false;
    for (const place of places) {
      const base = `${target.http ? 'http' : 'https'}://${hostFor(target.ip)}:${place.port}`;
      try {
        const reply = await post(`${base}${place.login}`, JSON.stringify({ username: user, password: pass }), { 'Content-Type': 'application/json' }, { allowSelfSigned: true });
        if (!reply.cookieHeader) continue;
        return { api: `${base}${place.prefix}/api/s/default`, cookie: reply.cookieHeader, csrf: unifiCsrf(reply) };
      } catch (e) {
        // 499 is UniFi OS asking for a two-step code this app cannot answer.
        if (/^HTTP (400|401|403|499)$/.test(String(e && e.message))) denied = true;
      }
    }
    return denied ? 'denied' : null;
  }

  async function ask(session, path, body) {
    const headers = { Cookie: session.cookie, 'Content-Type': 'application/json' };
    if (session.csrf) headers['X-CSRF-Token'] = session.csrf;
    const reply = await post(`${session.api}${path}`, body ? JSON.stringify(body) : '', headers, { allowSelfSigned: true, method: body ? 'POST' : 'GET' });
    if (reply.csrf) session.csrf = reply.csrf;
    const data = JSON.parse(reply.body);
    if (!data || !data.meta || data.meta.rc !== 'ok') throw new Error('refused');
    return Array.isArray(data.data) ? data.data : [];
  }

  async function setDevices(target, user, pass, rawMacs, block) {
    const macs = cleanMacs(rawMacs);
    if (!macs.length) return failure('unifi', 'NO_DEVICES', 'Choose at least one device for Wi-Fi Guard.', { mutationAttempted: false });
    const session = await login(target, user, pass);
    if (session === null) return failure('unifi', 'ROUTER_UNREACHABLE', 'Lights Out could not reach UniFi (ports 443 and 8443). Nothing was changed.', { mutationAttempted: false });
    if (session === 'denied') return failure('unifi', 'ROUTER_LOGIN_FAILED', 'UniFi did not accept that sign-in. Use a local admin account without two-step sign-in. Nothing was changed.', { mutationAttempted: false });
    const devices = [];
    let attempted = false;
    for (const mac of macs) {
      const id = mac.toLowerCase();
      try {
        attempted = true;
        await ask(session, '/cmd/stamgr', { cmd: block ? 'block-sta' : 'unblock-sta', mac: id });
      } catch { devices.push({ mac, state: 'failed' }); continue; }
      try {
        const [seen] = await ask(session, `/stat/user/${id}`);
        const isBlocked = Boolean(seen && seen.blocked === true);
        devices.push({ mac, state: !seen ? 'unconfirmed' : isBlocked === block ? (block ? 'blocked' : 'allowed') : 'failed' });
      } catch { devices.push({ mac, state: 'unconfirmed' }); }
    }
    const result = summarize('unifi', devices, block);
    return result.success ? result : { ...result, mutationAttempted: attempted };
  }

  return {
    block: (target, user, pass, macs) => setDevices(target, user, pass, macs, true),
    unblock: (target, user, pass, macs) => setDevices(target, user, pass, macs, false)
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// MikroTik (RouterOS 7, REST)
// ─────────────────────────────────────────────────────────────────────────────

const MIKROTIK_FILTER = '/rest/ip/firewall/filter';

function createMikrotik({ post }) {
  async function connect(target, user, pass) {
    const headers = { Authorization: `Basic ${Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')}`, 'Content-Type': 'application/json' };
    const bases = target.port ? [`http://${hostFor(target.ip)}:${target.port}`] : [`https://${hostFor(target.ip)}`, `http://${hostFor(target.ip)}`];
    let denied = false;
    let old = false;
    for (const base of bases) {
      const session = { base, headers };
      try { await print(session); return session; } catch (e) {
        const text = String(e && e.message);
        // A refused password is final: never offer it again over plain HTTP.
        if (/^HTTP (401|403)$/.test(text)) { denied = true; break; }
        if (/^HTTP 404$/.test(text)) old = true;
      }
    }
    return denied ? 'denied' : old ? 'old' : null;
  }

  async function command(session, name, body) {
    const reply = await post(`${session.base}${MIKROTIK_FILTER}/${name}`, JSON.stringify(body || {}), session.headers, { allowSelfSigned: true });
    return reply.body ? JSON.parse(reply.body) : [];
  }
  async function print(session) {
    const rules = await command(session, 'print');
    if (!Array.isArray(rules)) throw new Error('unexpected');
    return rules.filter(rule => rule && rule.chain === 'forward');
  }
  const isOurs = rule => rule.comment === LIGHTS_OUT_RULE_NAME && rule.action === 'drop';
  const off = rule => String(rule.disabled) === 'true';
  // A rule only blocks when nothing that lets traffic through comes first.
  function blocks(rules, mac) {
    for (const rule of rules) {
      if (isOurs(rule)) { if (!off(rule) && normalizeMac(rule['src-mac-address'] || '') === mac) return true; continue; }
      if (!off(rule) && String(rule.dynamic) !== 'true') return false;
    }
    return false;
  }

  async function setDevices(target, user, pass, rawMacs, block) {
    const macs = cleanMacs(rawMacs);
    if (!macs.length) return failure('mikrotik', 'NO_DEVICES', 'Choose at least one device for Wi-Fi Guard.', { mutationAttempted: false });
    const session = await connect(target, user, pass);
    if (session === null) return failure('mikrotik', 'ROUTER_UNREACHABLE', 'Lights Out could not reach the MikroTik router. Turn on its www-ssl (or www) service. Nothing was changed.', { mutationAttempted: false });
    if (session === 'denied') return failure('mikrotik', 'ROUTER_LOGIN_FAILED', 'The MikroTik router did not accept the user name or password. Nothing was changed.', { mutationAttempted: false });
    if (session === 'old') return failure('mikrotik', 'ROUTER_UNSUPPORTED', 'This MikroTik router has no REST service. It needs RouterOS 7. Nothing was changed.', { mutationAttempted: false });
    try {
      for (const mac of macs) {
        const rules = await print(session);
        const mine = rules.filter(rule => isOurs(rule) && normalizeMac(rule['src-mac-address'] || '') === mac);
        if (block && blocks(rules, mac)) continue;
        for (const rule of mine) await command(session, 'remove', { '.id': rule['.id'] });
        if (!block) continue;
        const top = rules.find(rule => String(rule.dynamic) !== 'true' && !mine.includes(rule));
        await command(session, 'add', {
          chain: 'forward', action: 'drop', 'src-mac-address': mac, comment: LIGHTS_OUT_RULE_NAME,
          ...(top ? { 'place-before': top['.id'] } : {})
        });
      }
      const after = await print(session);
      const devices = macs.map(mac => {
        const there = after.some(rule => isOurs(rule) && normalizeMac(rule['src-mac-address'] || '') === mac);
        const ok = block ? blocks(after, mac) : !there;
        return { mac, state: !ok ? 'failed' : block ? 'blocked' : 'allowed' };
      });
      return summarize('mikrotik', devices, block);
    } catch {
      return failure('mikrotik', 'ROUTER_ERROR', 'The MikroTik router stopped answering part-way. Lights Out will give Wi-Fi back.', { mutationAttempted: true });
    }
  }

  return {
    block: (target, user, pass, macs) => setDevices(target, user, pass, macs, true),
    unblock: (target, user, pass, macs) => setDevices(target, user, pass, macs, false)
  };
}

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
  createHitron,
  createUnifi,
  createMikrotik,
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
  parseHitronFilter,
  findHitronEndpoints,
  findHitronPages,
  hitronRuleName,
  HITRON_TYPES,
  NETGEAR_PORTS
};
