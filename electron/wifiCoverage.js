'use strict';

// Wi-Fi Guard coverage check (Pro). Read-only; sends nothing to the router
// and nothing to any device.
//
// 1. Is the router Lights Out talks to the router this PC actually uses? A
//    webhook or router address on another network (or a mistyped one) means
//    blocks never reach the devices. Compared with this PC's default gateway
//    (`route print -4 0.0.0.0`).
// 2. Which listed devices has this PC seen on its network lately (`arp -a`)?
//    "Not seen" is not "not covered": a sleeping phone may simply be quiet.
// 3. Which listed devices use a private (made-up) Wi-Fi address, which can
//    change and let the device rejoin as new (privateWifiAddress.js).

const MAC_RE = /([0-9a-f]{2}[:-]){5}[0-9a-f]{2}/i;

function normMac(mac) {
  const m = MAC_RE.exec(String(mac || ''));
  return m ? m[0].toLowerCase().replace(/-/g, ':') : null;
}
function isPrivateMac(mac) {
  const m = normMac(mac);
  return Boolean(m) && (parseInt(m.slice(0, 2), 16) & 0x02) === 0x02;
}

// `arp -a`: "  192.168.0.18          a8-bb-50-a7-71-15     dynamic"
function parseArp(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*(\d{1,3}(?:\.\d{1,3}){3})\s+((?:[0-9a-f]{2}-){5}[0-9a-f]{2})\s+(\w+)/i.exec(line);
    if (m && m[2].toLowerCase() !== 'ff-ff-ff-ff-ff-ff' && !/^01-00-5e/i.test(m[2])) out.push({ ip: m[1], mac: normMac(m[2]), type: m[3].toLowerCase() });
  }
  return out;
}

// `route print -4 0.0.0.0`: "          0.0.0.0          0.0.0.0      192.168.0.1     192.168.0.16     25"
function parseGateways(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d{1,3}(?:\.\d{1,3}){3})\s+(\d{1,3}(?:\.\d{1,3}){3})\s+(\d+)/.exec(line);
    if (m) out.push({ gateway: m[1], iface: m[2], metric: Number(m[3]) });
  }
  return out.sort((a, b) => a.metric - b.metric);
}

function hostOf(settings) {
  const s = settings || {};
  const candidates = [s.routerHost, s.routerIp, s.host, s.webhookUrl];
  for (const c of candidates) {
    if (typeof c !== 'string' || !c.trim()) continue;
    try { return new URL(/^[a-z]+:\/\//i.test(c) ? c : `http://${c}`).hostname; } catch { /* next */ }
  }
  return null;
}

function sameSubnet24(a, b) {
  const p = x => String(x || '').split('.').slice(0, 3).join('.');
  return Boolean(a && b) && p(a) === p(b);
}

// settings: Wi-Fi Guard settings ({ provider, deviceMacs, webhookUrl|routerHost, deviceNames? }).
function coverage({ settings, arp = [], gateways = [] }) {
  const s = settings || {};
  const macs = [...new Set((Array.isArray(s.deviceMacs) ? s.deviceMacs : []).map(normMac).filter(Boolean))];
  const names = s.deviceNames && typeof s.deviceNames === 'object' ? s.deviceNames : {};
  const seen = new Map(arp.map(e => [e.mac, e.ip]));
  const gw = gateways[0] ? gateways[0].gateway : null;
  const host = hostOf(s);
  let router;
  if (!host) router = { state: 'unknown', text: 'Wi-Fi Guard has no router address to check.' };
  else if (!gw) router = { state: 'unknown', text: 'This PC has no default gateway right now, so the router could not be checked.' };
  else if (host === gw) router = { state: 'ok', text: `Lights Out sends blocks to ${host}, the router this PC uses.` };
  else if (/^\d/.test(host) && !sameSubnet24(host, gw)) router = { state: 'mismatch', text: `Lights Out sends blocks to ${host}, but this PC's router is ${gw}. Blocks may never reach your devices.` };
  else router = { state: 'other', text: `Lights Out sends blocks to ${host}; this PC's router is ${gw}. Check that ${host} controls the Wi-Fi your devices use.` };
  const devices = macs.map(mac => ({
    mac,
    name: typeof names[mac] === 'string' ? names[mac] : '',
    seenAt: seen.get(mac) || null,
    privateAddress: isPrivateMac(mac)
  }));
  const privateCount = devices.filter(d => d.privateAddress).length;
  return {
    router,
    devices,
    seenCount: devices.filter(d => d.seenAt).length,
    privateCount,
    privateWarning: privateCount ? `${privateCount} device${privateCount === 1 ? ' uses a private Wi-Fi address' : 's use private Wi-Fi addresses'}. If one changes its address, it rejoins as a new device and slips past the block.` : ''
  };
}

function createCoverageReader({ execFileSync = require('node:child_process').execFileSync, platform = process.platform } = {}) {
  const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  return () => {
    if (platform !== 'win32') return { arp: [], gateways: [] };
    let arp = [];
    let gateways = [];
    try { arp = parseArp(run('arp.exe', ['-a'])); } catch { arp = []; }
    try { gateways = parseGateways(run('route.exe', ['print', '-4', '0.0.0.0'])); } catch { gateways = []; }
    return { arp, gateways };
  };
}

module.exports = { coverage, parseArp, parseGateways, normMac, isPrivateMac, hostOf, createCoverageReader };
