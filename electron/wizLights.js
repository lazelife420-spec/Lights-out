'use strict';

// WiZ local UDP API. Discovery and verification only read state. Commands go
// to explicitly configured private IPv4 addresses, never to a broadcast.
const dgram = require('node:dgram');
const net = require('node:net');
const os = require('node:os');
const PORT = 38899;
// LIFX and Govee lights sit in the same list as WiZ ones, each with a brand
// (wizDevices[].brand). request() hands a non-WiZ light to its own LAN
// adapter, which answers in WiZ's shapes, so everything above it (the Lights
// page, rules, scenes, a run's dim and off) works the same for every brand.
const BRANDS = Object.freeze(['wiz', 'lifx', 'govee']);
const brands = new Map();
let adapters = null;
function adapterFor(ip) {
  const brand = brands.get(ip);
  if (!brand || brand === 'wiz') return null;
  adapters ||= { lifx: require('./lifxLan'), govee: require('./goveeLan') };
  return adapters[brand] || null;
}
// smartLights calls this whenever the configured devices change.
function setBrands(devices) {
  brands.clear();
  for (const d of Array.isArray(devices) ? devices : []) if (d && isLocalAddress(d.ip) && BRANDS.includes(d.brand) && d.brand !== 'wiz') brands.set(d.ip, d.brand);
}
const brandOf = ip => brands.get(ip) || 'wiz';
// getPilot, getSystemConfig and setPilot are idempotent, so a request resends
// the same datagram on this cadence until a matching reply or its timeout.
const RETRANSMIT_MS = 300;

function isLocalAddress(ip) {
  if (net.isIP(ip) !== 4) return false;
  const [a, b, c, d] = ip.split('.').map(Number);
  return d !== 255 && d !== 0 && (a === 10 || a === 127 ||
    (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 169 && b === 254 && c !== 255));
}

function normalizeAddresses(value) {
  const parts = Array.isArray(value) ? value : String(value || '').split(/[\s,;]+/);
  return [...new Set(parts.map(ip => String(ip).trim()).filter(isLocalAddress))].sort().slice(0, 32);
}

function request(ip, method, params = {}, { port = PORT, timeoutMs = 1500, retransmitMs = RETRANSMIT_MS } = {}) {
  if (!isLocalAddress(ip)) return Promise.resolve({ success: false, code: 'INVALID_ADDRESS', message: 'Enter a local WiZ light IP address.' });
  if (!['getPilot', 'getSystemConfig', 'setPilot'].includes(method)) return Promise.resolve({ success: false, code: 'INVALID_METHOD' });
  const adapter = adapterFor(ip);
  if (adapter) {
    // WiZ's port and resend cadence do not apply; adapterPort (tests and
    // proofs) points the adapter at a simulator.
    const { port: _wizPort, retransmitMs: _r, adapterPort, ...rest } = arguments[3] || {};
    return adapter.request(ip, method, params, { timeoutMs, ...rest, ...(adapterPort ? { port: adapterPort } : {}) });
  }
  return new Promise(resolve => {
    const socket = dgram.createSocket('udp4');
    const packet = Buffer.from(JSON.stringify({ method, params }));
    const interval = Number(retransmitMs) > 0 ? Math.max(10, Number(retransmitMs)) : 0;
    let done = false, resend = null;
    const finish = value => {
      if (done) return;
      done = true; clearTimeout(timer); clearInterval(resend);
      try { socket.close(); } catch { /* bind may have failed */ }
      resolve(value);
    };
    const timer = setTimeout(() => finish({ success: false, code: 'TIMEOUT', message: 'WiZ did not answer. Check Wi-Fi and Allow local communication in the WiZ app.' }), timeoutMs);
    timer.unref?.();
    socket.on('error', () => finish({ success: false, code: 'NETWORK_ERROR', message: 'Could not reach WiZ on the local network.' }));
    socket.on('message', (data, remote) => {
      if (remote.address !== ip || remote.port !== port || data.length > 8192) return;
      let reply;
      try { reply = JSON.parse(data.toString('utf8')); } catch { return; }
      if (reply?.method !== method) return;
      if (reply.error) return finish({ success: false, code: 'DEVICE_REJECTED', message: 'WiZ rejected the command. Check the device firmware and local communication setting.' });
      if (!reply.result || typeof reply.result !== 'object' || Array.isArray(reply.result)) return;
      if (method === 'setPilot' && reply.result.success !== true) return finish({ success: false, code: 'DEVICE_REJECTED', message: 'WiZ did not confirm the light change.' });
      if (method === 'getPilot' && typeof reply.result.state !== 'boolean') return;
      finish({ success: true, result: reply.result });
    });
    // One lost request or reply must not drop a light from a run: resend the
    // identical datagram until a matching reply, a rejection or the timeout.
    // Only the first send failing is fatal; a later one is left to the timeout.
    const sendFailed = () => finish({ success: false, code: 'NETWORK_ERROR', message: 'Could not send the WiZ request.' });
    const send = first => {
      if (done) return;
      try {
        socket.send(packet, port, ip, error => { if (error && first) sendFailed(); });
      } catch {
        if (first) sendFailed();
      }
    };
    socket.bind(0, () => {
      if (done) return;
      send(true);
      if (interval && !done) {
        resend = setInterval(() => send(false), interval);
        resend.unref?.();
      }
    });
  });
}

function broadcastAddresses() {
  const addresses = new Set(['255.255.255.255']);
  for (const iface of Object.values(os.networkInterfaces()).flat()) {
    if (!iface || iface.internal || iface.family !== 'IPv4' || !isLocalAddress(iface.address)) continue;
    const ip = iface.address.split('.').map(Number), mask = iface.netmask.split('.').map(Number);
    addresses.add(ip.map((n, i) => n | (255 ^ mask[i])).join('.'));
  }
  return [...addresses];
}

function discover({ timeoutMs = 2200, broadcasts = broadcastAddresses(), port = PORT } = {}) {
  return new Promise(resolve => {
    const socket = dgram.createSocket('udp4');
    const found = new Map(); let done = false;
    const finish = () => {
      if (done) return; done = true; clearTimeout(timer);
      try { socket.close(); } catch { /* bind may have failed */ }
      resolve([...found.values()].sort((a, b) => a.ip.localeCompare(b.ip)));
    };
    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();
    socket.on('error', finish);
    socket.on('message', (data, remote) => {
      if (data.length > 8192 || remote.port !== port || !isLocalAddress(remote.address)) return;
      try {
        const reply = JSON.parse(data.toString('utf8'));
        if (reply.method !== 'getPilot' || typeof reply.result?.state !== 'boolean' || !/^[a-f\d]{12}$/i.test(reply.result?.mac || '')) return;
        found.set(remote.address, { ip: remote.address, on: reply.result.state });
      } catch { /* ignore unrelated LAN messages */ }
    });
    socket.bind(0, () => {
      if (done) return;
      try { socket.setBroadcast(true); } catch { return finish(); }
      const packet = Buffer.from(JSON.stringify({ method: 'getPilot', params: {} }));
      for (const host of broadcasts) {
        try { socket.send(packet, port, host, () => {}); } catch { /* ignore per-interface send failure */ }
      }
    });
  });
}

function normalizeLook(value = {}) {
  const bounded = (number, fallback, min, max) => Number.isFinite(Number(number))
    ? Math.max(min, Math.min(max, Math.round(Number(number)))) : fallback;
  return {
    mode: ['current', 'white', 'color', 'scene'].includes(value?.mode) ? value.mode : 'current',
    brightness: bounded(value?.brightness, 50, 10, 100),
    temperature: bounded(value?.temperature, 2700, 2200, 6500),
    color: /^#[a-f\d]{6}$/i.test(value?.color || '') ? value.color : '#ff9f43',
    sceneId: bounded(value?.sceneId, 14, 1, 28)
  };
}

function normalizeDevices(value, selected = []) {
  const devices = new Map(normalizeAddresses(selected).map(ip => [ip, { ip, name: '', room: '' }]));
  for (const device of (Array.isArray(value) ? value : []).slice(0, 64)) {
    if (!device || !isLocalAddress(device.ip)) continue;
    const label = text => typeof text === 'string' ? text.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 60) : '';
    const clean = { ip: device.ip, name: label(device.name), room: label(device.room) };
    // A WiZ light has no brand key, so a file older builds wrote is unchanged.
    if (BRANDS.includes(device.brand) && device.brand !== 'wiz') clean.brand = device.brand;
    devices.set(device.ip, clean);
  }
  return [...devices.values()].slice(0, 64);
}

function lookPilot(value) {
  const look = normalizeLook(value);
  if (look.mode === 'scene') return { sceneId: look.sceneId };
  if (look.mode === 'white') return { temp: look.temperature };
  if (look.mode === 'color') return { r: parseInt(look.color.slice(1, 3), 16), g: parseInt(look.color.slice(3, 5), 16), b: parseInt(look.color.slice(5, 7), 16) };
  return {};
}

function pilotState({ on = true, brightness = 254, colorTemp, look } = {}) {
  if (!on || Number(brightness) <= 0) return { state: false };
  const value = Number.isFinite(Number(brightness)) ? Number(brightness) : 254;
  const pilot = { state: true, dimming: Math.max(10, Math.min(100, Math.round(value / 254 * 100))) };
  if (look) Object.assign(pilot, lookPilot(look));
  else if (Number.isFinite(Number(colorTemp)) && Number(colorTemp) > 0) pilot.temp = Math.max(2200, Math.min(6500, Math.round(1000000 / Number(colorTemp))));
  return pilot;
}

async function verify(addresses) {
  const ips = normalizeAddresses(addresses);
  if (!ips.length) return { success: false, code: 'NOT_CONFIGURED', message: 'Discover WiZ lights or enter their local IP addresses.' };
  const replies = await Promise.all(ips.map(ip => request(ip, 'getPilot')));
  const reachable = replies.filter(reply => reply.success).length;
  return { success: reachable === ips.length, code: reachable === ips.length ? 'VERIFIED' : 'UNREACHABLE',
    message: reachable === ips.length ? `Connected: ${reachable} WiZ light${reachable === 1 ? '' : 's'}. No light was changed.` : `${reachable} of ${ips.length} WiZ lights answered. Check Wi-Fi and Allow local communication in the WiZ app.`, reachable, total: ips.length };
}

async function setLights(addresses, options, requestOptions, { preservePower = false, released = new Set(), isCurrent = () => true } = {}) {
  const ips = normalizeAddresses(addresses);
  if (!ips.length) return { success: false, code: 'NOT_CONFIGURED', message: 'No WiZ lights configured.' };
  const replies = await Promise.all(ips.map(async ip => {
    if (preservePower && released.has(ip)) return { success: true, skipped: true };
    const params = pilotState(options);
    if (preservePower && params.state) {
      const live = await request(ip, 'getPilot', {}, requestOptions);
      if (!live.success) return live;
      if (!live.result.state) { released.add(ip); return { success: true, skipped: true }; }
      delete params.state;
    }
    if (!isCurrent()) return { success: true, skipped: true };
    return request(ip, 'setPilot', params, requestOptions);
  }));
  const changed = replies.filter(reply => reply.success && !reply.skipped).length;
  const skipped = replies.filter(reply => reply.skipped).length;
  const success = replies.every(reply => reply.success);
  return { success, code: success ? 'OK' : 'PARTIAL', message: `${changed} of ${ips.length} WiZ lights confirmed the change.${skipped ? ` ${skipped} left under manual control.` : ''}` };
}

// A configured light that does not answer at dim start stays in the snapshot
// as `unreached` rather than being dropped from the run. Its placeholder
// "assumed on" pilot keeps it a target of the final off, but nothing is ever
// written from it: each dim tick re-reads the live state first (adopting it
// as the restore point, or yielding the light if it is off), and restore only
// touches lights a dim actually changed.
async function readStates(addresses, requestOptions) {
  const ips = normalizeAddresses(addresses);
  return Promise.all(ips.map(async ip => {
    const reply = await request(ip, 'getPilot', {}, requestOptions);
    return reply.success ? { ip, pilot: reply.result } : { ip, pilot: { state: true }, unreached: true };
  }));
}

function restorePilot(pilot) {
  if(pilot.state!==true)return{state:false};
  const result={state:true};
  if(Number.isFinite(pilot.dimming))result.dimming=Math.max(10,Math.min(100,Math.round(pilot.dimming)));
  if(Number.isInteger(pilot.sceneId)&&pilot.sceneId>0&&pilot.sceneId<1000)result.sceneId=pilot.sceneId;
  else if(Number.isFinite(pilot.temp)&&pilot.temp>0)result.temp=Math.max(1000,Math.min(12000,Math.round(pilot.temp)));
  else for(const key of ['r','g','b','c','w'])if(Number.isInteger(pilot[key]))result[key]=Math.max(0,Math.min(255,pilot[key]));
  return result;
}

// The bulb's own look (scene, white or colour) without power or level.
function ownLook(pilot) {
  const params = restorePilot(pilot || {});
  delete params.state; delete params.dimming;
  return params;
}

// overlay(index, count, level): an optional short frame on top of the dim
// (the imminent-action beacon). It receives the level the dim would write and
// may never exceed it; once it ends, the next write puts the look back.
async function dimStates(snapshot,progress,warm,requestOptions, { look, frame, overlay, isCurrent = () => true } = {}) {
  progress=Math.max(0,Math.min(1,Number(progress)||0));
  const chosen = normalizeLook(look);
  const replies=await Promise.all(snapshot.filter(item=>item.pilot.state===true && !item.released && !item.finished).map(async item=>{
    // Recheck the live power state. An off command from WiZ yields this light
    // for the rest of the run, including cancel/restore. Unreachable lights
    // are skipped rather than written from a stale snapshot.
    const live = await request(item.ip, 'getPilot', {}, requestOptions);
    if (!isCurrent()) return { success: true };
    if (!live.success) return live;
    // First answer from a light unreached at dim start: nothing has changed it
    // yet, so its live state is the owner's state and becomes the restore point.
    if (item.unreached) { delete item.unreached; item.pilot = live.result; }
    if (!live.result.state) { item.released = true; return { success: true }; }
    const baseline = chosen.mode !== 'current' ? chosen.brightness
      : Number.isFinite(item.pilot.dimming) ? Math.max(10, Math.min(100, item.pilot.dimming)) : 10;
    // Brightness/mode changes are separate from power in the WiZ local API.
    // Never include state:true in an automatic dim, even between read/write.
    const params=progress>=1?{state:false}:{dimming:Math.max(10,Math.round(baseline*(1-progress)))};
    if (progress < 1 && frame) Object.assign(params, frame(snapshot.indexOf(item),snapshot.length));
    else if (progress < 1 && item.overlaid) Object.assign(params, chosen.mode === 'current' ? ownLook(item.pilot) : lookPilot(chosen));
    else if (progress < 1 && !item.lookApplied) Object.assign(params, lookPilot(chosen));
    if(warm&&progress<1)params.temp=Math.max(2200,Math.round((chosen.mode === 'white' ? chosen.temperature : Number(item.pilot.temp)||2700)*(1-progress)+2200*progress));
    if (warm) { delete params.sceneId; delete params.r; delete params.g; delete params.b; }
    let overlaid = false;
    if (progress < 1 && typeof overlay === 'function') {
      const level = Number.isFinite(params.dimming) ? params.dimming : 10;
      const top = overlay(snapshot.indexOf(item), snapshot.length, level);
      if (top && [top.r, top.g, top.b].every(Number.isInteger)) {
        delete params.temp; delete params.sceneId; delete params.c; delete params.w;
        Object.assign(params, { r: top.r, g: top.g, b: top.b,
          dimming: Math.max(10, Math.min(level, Math.round(Number(top.dimming) || 10))) });
        // Marked before sending: a lost reply may still have changed the bulb.
        overlaid = item.overlaid = true;
      }
    }
    const reply = await request(item.ip,'setPilot',params,requestOptions);
    if (reply.success) { item.changed = true; item.lookApplied = true; if (!overlaid) item.overlaid = false; if (progress >= 1) item.finished = true; }
    return reply;
  }));
  // A configured light that has never answered this run is not done.
  const unreached = snapshot.filter(item => item.unreached).length;
  const success = replies.every(reply => reply.success) && !unreached;
  return { success, code: success ? 'OK' : 'PARTIAL', ...(unreached ? { unreached } : {}) };
}

async function restoreStates(snapshot,requestOptions) {
  const replies=await Promise.all((snapshot||[]).filter(item => item.pilot.state === true && !item.released && item.changed).map(async item=>{
    const live = await request(item.ip, 'getPilot', {}, requestOptions);
    if (!live.success) return live;
    if (!live.result.state) { item.released = true; return { success: true }; }
    const params = restorePilot(item.pilot);
    // Cancel never powers a light on, including an off between read/write.
    delete params.state;
    return request(item.ip,'setPilot',params,requestOptions);
  }));
  return {provider:'wiz',success:replies.every(reply=>reply.success),code:replies.every(reply=>reply.success)?'RESTORED':'RESTORE_PARTIAL',message:replies.every(reply=>reply.success)?'WiZ lights restored.':'Some WiZ lights could not be restored.'};
}

// WiZ, LIFX and Govee discovery at once (all read-only). -> [{ ip, on?, brand }]
async function discoverAll(options = {}) {
  adapters ||= { lifx: require('./lifxLan'), govee: require('./goveeLan') };
  const safe = p => p.catch(() => []);
  const [wiz, lifx, govee] = await Promise.all([
    safe(discover(options)),
    safe(adapters.lifx.discover({ broadcasts: broadcastAddresses(), isLocalAddress })),
    safe(adapters.govee.discover({ isLocalAddress }))
  ]);
  const found = new Map();
  for (const light of [...govee, ...lifx, ...wiz.map(l => ({ ...l, brand: 'wiz' }))]) found.set(light.ip, light);
  return [...found.values()].sort((a, b) => a.ip.localeCompare(b.ip));
}

module.exports = { PORT, RETRANSMIT_MS, BRANDS, setBrands, brandOf, discoverAll, isLocalAddress, normalizeAddresses, normalizeDevices, normalizeLook, lookPilot, request, discover, pilotState, verify, setLights, readStates, restorePilot, dimStates, restoreStates };
