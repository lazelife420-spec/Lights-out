'use strict';

// LIFX LAN protocol (documented at lan.developer.lifx.com), spoken as if it were a
// WiZ bulb: request(ip, 'getPilot' | 'getSystemConfig' | 'setPilot', params)
// returns the same shapes wizLights.request does, so the Lights page, light
// rules, scenes and a run's dim and off reach a LIFX bulb unchanged.
//
// - Binary UDP on port 56700, one configured private IPv4 address per light,
//   never a broadcast (discover() is the one read-only broadcast).
// - Reads use res_required; every write uses ack_required and counts only
//   once the bulb acknowledges it.
// - WiZ scenes have no LIFX equivalent: a scene is refused, never guessed.
// Checked against a loopback simulator only; not yet on a real LIFX bulb.

const dgram = require('node:dgram');

const PORT = 56700;
const HEADER = 36;
const TYPE = Object.freeze({ GetService: 2, StateService: 3, GetVersion: 32, StateVersion: 33, Acknowledgement: 45, LightGet: 101, LightSetColor: 102, LightState: 107, LightSetPower: 117 });
const RETRANSMIT_MS = 300;
let sequence = 0;
const SOURCE = (Math.floor(Math.random() * 0xfffffff0) + 2) >>> 0;

function encode(type, payload = Buffer.alloc(0), { tagged = false, ack = false, res = false, seq = 0, source = SOURCE } = {}) {
  const buf = Buffer.alloc(HEADER + payload.length);
  buf.writeUInt16LE(buf.length, 0);
  buf.writeUInt16LE(1024 | 0x1000 | (tagged ? 0x2000 : 0), 2);
  buf.writeUInt32LE(source >>> 0, 4);
  // target (8 bytes) zero = all devices at this address
  buf.writeUInt8((res ? 1 : 0) | (ack ? 2 : 0), 22);
  buf.writeUInt8(seq & 0xff, 23);
  buf.writeUInt16LE(type, 32);
  payload.copy(buf, HEADER);
  return buf;
}

function decode(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < HEADER || buf.length > 1024) return null;
  const size = buf.readUInt16LE(0);
  if (size !== buf.length) return null;
  if ((buf.readUInt16LE(2) & 0x0fff) !== 1024) return null;
  return { source: buf.readUInt32LE(4), target: buf.subarray(8, 14).toString('hex'), seq: buf.readUInt8(23), type: buf.readUInt16LE(32), payload: buf.subarray(HEADER) };
}

// HSBK <-> WiZ pilot fields.
const toPercent = v => Math.max(0, Math.min(100, Math.round(v / 65535 * 100)));
function hsvToRgb(h, s, v) {
  const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][((i % 6) + 6) % 6];
  return [r, g, b].map(x => Math.round(x * 255));
}
function rgbToHs(r, g, b) {
  const [R, G, B] = [r, g, b].map(x => x / 255);
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  let h = 0;
  if (d) h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h = ((h * 60) + 360) % 360;
  return { hue: Math.round(h / 360 * 65535) & 0xffff, saturation: max ? Math.round(d / max * 65535) : 0 };
}

function parseState(payload) {
  if (!payload || payload.length < 52) return null;
  const hue = payload.readUInt16LE(0), saturation = payload.readUInt16LE(2), brightness = payload.readUInt16LE(4), kelvin = payload.readUInt16LE(6);
  const power = payload.readUInt16LE(10);
  const label = payload.subarray(12, 44).toString('utf8').replace(/\0.*$/s, '');
  return { hue, saturation, brightness, kelvin, power, label };
}

// LightState -> getPilot result (WiZ shape).
function pilotFromState(s, mac = '') {
  const pilot = { state: s.power > 0, dimming: Math.max(0, toPercent(s.brightness)), mac };
  if (s.saturation < 655) pilot.temp = s.kelvin;
  else { const [r, g, b] = hsvToRgb(s.hue / 65536, s.saturation / 65535, 1); Object.assign(pilot, { r, g, b }); }
  return pilot;
}

// setPilot params + current state -> { color: HSBK | null, power: 0 | 65535 | null }.
function planSet(params, current) {
  if (params.sceneId !== undefined) return { error: 'UNSUPPORTED' };
  const look = ['dimming', 'temp', 'r', 'g', 'b'].some(k => params[k] !== undefined);
  let color = null;
  if (look) {
    color = { hue: current.hue, saturation: current.saturation, brightness: current.brightness, kelvin: current.kelvin || 3500 };
    if (Number.isFinite(params.dimming)) color.brightness = Math.round(Math.max(1, Math.min(100, params.dimming)) / 100 * 65535);
    if (Number.isFinite(params.temp)) { color.kelvin = Math.max(1500, Math.min(9000, Math.round(params.temp))); color.saturation = 0; }
    if ([params.r, params.g, params.b].every(Number.isInteger)) Object.assign(color, rgbToHs(params.r, params.g, params.b));
  }
  const power = params.state === true ? 65535 : params.state === false ? 0 : null;
  return { color, power };
}

function colorPayload(c, durationMs = 0) {
  const p = Buffer.alloc(13);
  p.writeUInt16LE(c.hue & 0xffff, 1); p.writeUInt16LE(c.saturation & 0xffff, 3);
  p.writeUInt16LE(c.brightness & 0xffff, 5); p.writeUInt16LE(c.kelvin & 0xffff, 7); p.writeUInt32LE(durationMs >>> 0, 9);
  return p;
}
function powerPayload(level, durationMs = 0) {
  const p = Buffer.alloc(6); p.writeUInt16LE(level, 0); p.writeUInt32LE(durationMs >>> 0, 2); return p;
}

// One exchange: send until a reply of `expect` with our sequence arrives.
function exchange(ip, type, payload, expect, { port = PORT, timeoutMs = 1500, ack = false, res = false } = {}) {
  return new Promise(resolve => {
    const socket = dgram.createSocket('udp4');
    const seq = (sequence = (sequence + 1) & 0xff);
    const packet = encode(type, payload, { ack, res, seq });
    let done = false, resend = null;
    const finish = value => {
      if (done) return; done = true; clearTimeout(timer); clearInterval(resend);
      try { socket.close(); } catch { /* not bound */ }
      resolve(value);
    };
    const timer = setTimeout(() => finish({ success: false, code: 'TIMEOUT', message: 'LIFX did not answer. Check that the bulb is on the same Wi-Fi.' }), timeoutMs);
    timer.unref?.();
    socket.on('error', () => finish({ success: false, code: 'NETWORK_ERROR', message: 'Could not reach LIFX on the local network.' }));
    socket.on('message', (data, remote) => {
      if (remote.address !== ip || remote.port !== port) return;
      const msg = decode(data);
      if (!msg || msg.source !== SOURCE || msg.seq !== seq || msg.type !== expect) return;
      finish({ success: true, msg });
    });
    const send = () => { try { socket.send(packet, port, ip, () => {}); } catch { /* left to the timeout */ } };
    socket.bind(0, () => { if (done) return; send(); resend = setInterval(send, RETRANSMIT_MS); resend.unref?.(); });
  });
}

async function readState(ip, opts) {
  const r = await exchange(ip, TYPE.LightGet, undefined, TYPE.LightState, { ...opts, res: true });
  if (!r.success) return r;
  const state = parseState(r.msg.payload);
  return state ? { success: true, state, mac: r.msg.target } : { success: false, code: 'BAD_REPLY', message: 'LIFX sent a reply Lights Out does not understand.' };
}

async function request(ip, method, params = {}, opts = {}) {
  if (method === 'getPilot') {
    const r = await readState(ip, opts);
    return r.success ? { success: true, result: pilotFromState(r.state, r.mac) } : r;
  }
  if (method === 'getSystemConfig') {
    // LIFX colour bulbs take colour and white; the module name says so to the
    // capability check (lightControl.wizCapabilityFrom). A white-only LIFX
    // model would be offered colour it cannot show (it shows white instead).
    return { success: true, result: { moduleName: 'LIFX_RGBTW', brand: 'lifx' } };
  }
  if (method !== 'setPilot') return { success: false, code: 'INVALID_METHOD' };
  const current = await readState(ip, opts);
  if (!current.success) return current;
  const plan = planSet(params || {}, current.state);
  if (plan.error) return { success: false, code: 'DEVICE_REJECTED', message: 'LIFX has no WiZ scenes. Choose a level, warmth or colour.' };
  if (plan.color) {
    const r = await exchange(ip, TYPE.LightSetColor, colorPayload(plan.color), TYPE.Acknowledgement, { ...opts, ack: true });
    if (!r.success) return r;
  }
  if (plan.power !== null) {
    const r = await exchange(ip, TYPE.LightSetPower, powerPayload(plan.power), TYPE.Acknowledgement, { ...opts, ack: true });
    if (!r.success) return r;
  }
  return { success: true, result: { success: true } };
}

// Read-only broadcast: GetService. -> [{ ip, brand: 'lifx' }]
function discover({ timeoutMs = 2200, broadcasts = ['255.255.255.255'], port = PORT, isLocalAddress = () => true } = {}) {
  return new Promise(resolve => {
    const socket = dgram.createSocket('udp4');
    const found = new Map(); let done = false;
    const finish = () => { if (done) return; done = true; clearTimeout(timer); try { socket.close(); } catch { /* */ } resolve([...found.values()]); };
    const timer = setTimeout(finish, timeoutMs); timer.unref?.();
    socket.on('error', finish);
    socket.on('message', (data, remote) => {
      const msg = decode(data);
      if (!msg || msg.type !== TYPE.StateService || remote.port !== port || !isLocalAddress(remote.address)) return;
      found.set(remote.address, { ip: remote.address, brand: 'lifx' });
    });
    socket.bind(0, () => {
      if (done) return;
      try { socket.setBroadcast(true); } catch { return finish(); }
      const packet = encode(TYPE.GetService, undefined, { tagged: true, res: true });
      for (const host of broadcasts) { try { socket.send(packet, port, host, () => {}); } catch { /* per interface */ } }
    });
  });
}

module.exports = { PORT, TYPE, encode, decode, parseState, pilotFromState, planSet, colorPayload, powerPayload, rgbToHs, hsvToRgb, request, discover };
