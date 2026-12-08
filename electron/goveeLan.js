'use strict';

// Govee LAN API, spoken as if it were a WiZ bulb (see lifxLan.js): the
// Lights page, light rules, scenes and a run's dim and off reach a Govee
// light through wizLights.request unchanged.
//
// - JSON over UDP: commands to the light's port 4003, replies to this PC's
//   port 4002, discovery by multicast to 239.255.255.250:4001. LAN control
//   has to be switched on for the device in the Govee Home app.
// - Govee does not acknowledge a command, so every setPilot is read back
//   (devStatus) and counts only when the light reports the new state.
// - No Govee account or cloud key is used.
// - WiZ scenes have no Govee equivalent: a scene is refused.
// Checked against a loopback simulator only; not yet on a real Govee light.

const dgram = require('node:dgram');

const COMMAND_PORT = 4003;
const REPLY_PORT = 4002;
const SCAN_PORT = 4001;
const MULTICAST = '239.255.255.250';
const SETTLE_MS = 250;

// One shared receiver per reply port (only one socket gets a unicast reply).
const receivers = new Map(); // port -> { socket, ready, waiters: Set }
function receiver(port) {
  let r = receivers.get(port);
  if (r) return r;
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  r = { socket, waiters: new Set(), ready: null };
  r.ready = new Promise(resolve => {
    socket.once('error', () => { receivers.delete(port); resolve(false); });
    socket.bind(port, () => { socket.unref?.(); resolve(true); });
  });
  socket.on('message', (data, remote) => {
    if (data.length > 8192) return;
    let msg;
    try { msg = JSON.parse(data.toString('utf8')).msg; } catch { return; }
    if (!msg || typeof msg.cmd !== 'string') return;
    for (const w of [...r.waiters]) w(msg, remote);
  });
  receivers.set(port, r);
  return r;
}
function release(port) {
  const r = receivers.get(port);
  if (r && !r.waiters.size) { receivers.delete(port); try { r.socket.close(); } catch { /* */ } }
}

function send(ip, port, msg) {
  return new Promise(resolve => {
    const s = dgram.createSocket('udp4');
    s.on('error', () => { try { s.close(); } catch { /* */ } resolve(false); });
    s.send(Buffer.from(JSON.stringify({ msg })), port, ip, err => { try { s.close(); } catch { /* */ } resolve(!err); });
  });
}

// devStatus, resent every 300 ms until this light answers.
async function status(ip, { port = COMMAND_PORT, replyPort = REPLY_PORT, timeoutMs = 1500 } = {}) {
  const r = receiver(replyPort);
  if (!(await r.ready)) return { success: false, code: 'NETWORK_ERROR', message: 'Another app is using Govee’s LAN port on this PC.' };
  return new Promise(resolve => {
    let done = false, resend = null;
    const waiter = (msg, remote) => {
      if (remote.address !== ip || msg.cmd !== 'devStatus' || !msg.data || typeof msg.data !== 'object') return;
      finish({ success: true, data: msg.data });
    };
    const finish = value => {
      if (done) return; done = true; clearTimeout(timer); clearInterval(resend);
      r.waiters.delete(waiter); release(replyPort); resolve(value);
    };
    // Not unref'd: the receiver socket is, and this timer must still fire.
    const timer = setTimeout(() => finish({ success: false, code: 'TIMEOUT', message: 'Govee did not answer. Turn on LAN Control for this light in the Govee Home app.' }), timeoutMs);
    r.waiters.add(waiter);
    const ask = () => send(ip, port, { cmd: 'devStatus', data: {} });
    ask(); resend = setInterval(ask, 300); resend.unref?.();
  });
}

function pilotFromStatus(d) {
  const pilot = { state: Number(d.onOff) === 1, dimming: Math.max(0, Math.min(100, Math.round(Number(d.brightness) || 0))) };
  const k = Number(d.colorTemInKelvin);
  if (Number.isFinite(k) && k > 0) pilot.temp = Math.round(k);
  else if (d.color && [d.color.r, d.color.g, d.color.b].every(Number.isInteger)) Object.assign(pilot, { r: d.color.r, g: d.color.g, b: d.color.b });
  return pilot;
}

// setPilot params -> the Govee commands, in order. Power on goes first (a
// Govee light ignores brightness while off); power off goes last.
function commandsFor(params) {
  if (params.sceneId !== undefined) return { error: 'UNSUPPORTED' };
  const out = [];
  if (params.state === true) out.push({ cmd: 'turn', data: { value: 1 } });
  if (Number.isFinite(params.dimming)) out.push({ cmd: 'brightness', data: { value: Math.max(1, Math.min(100, Math.round(params.dimming))) } });
  if (Number.isFinite(params.temp)) out.push({ cmd: 'colorwc', data: { color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: Math.max(2000, Math.min(9000, Math.round(params.temp))) } });
  else if ([params.r, params.g, params.b].every(Number.isInteger)) out.push({ cmd: 'colorwc', data: { color: { r: params.r, g: params.g, b: params.b }, colorTemInKelvin: 0 } });
  if (params.state === false) out.push({ cmd: 'turn', data: { value: 0 } });
  return { commands: out };
}

// Does the read-back show the change? Level within 2, power exact.
function confirms(params, pilot) {
  if (params.state === false) return pilot.state === false;
  if (params.state === true && pilot.state !== true) return false;
  if (Number.isFinite(params.dimming) && Math.abs(pilot.dimming - Math.round(params.dimming)) > 2) return false;
  return true;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function request(ip, method, params = {}, opts = {}) {
  if (method === 'getPilot') {
    const r = await status(ip, opts);
    return r.success ? { success: true, result: pilotFromStatus(r.data) } : r;
  }
  if (method === 'getSystemConfig') return { success: true, result: { moduleName: 'GOVEE_RGBTW', brand: 'govee' } };
  if (method !== 'setPilot') return { success: false, code: 'INVALID_METHOD' };
  const plan = commandsFor(params || {});
  if (plan.error) return { success: false, code: 'DEVICE_REJECTED', message: 'Govee has no WiZ scenes. Choose a level, warmth or colour.' };
  for (const msg of plan.commands) {
    if (!(await send(ip, opts.port || COMMAND_PORT, msg))) return { success: false, code: 'NETWORK_ERROR', message: 'Could not send the Govee command.' };
  }
  await sleep(opts.settleMs ?? SETTLE_MS);
  const back = await status(ip, opts);
  if (!back.success) return back;
  return confirms(params, pilotFromStatus(back.data))
    ? { success: true, result: { success: true } }
    : { success: false, code: 'DEVICE_REJECTED', message: 'Govee did not confirm the light change.' };
}

// Read-only multicast scan. -> [{ ip, brand: 'govee', sku }]
async function discover({ timeoutMs = 2200, replyPort = REPLY_PORT, scanHost = MULTICAST, scanPort = SCAN_PORT, isLocalAddress = () => true } = {}) {
  const r = receiver(replyPort);
  if (!(await r.ready)) return [];
  const found = new Map();
  const waiter = msg => {
    if (msg.cmd !== 'scan' || !msg.data || typeof msg.data.ip !== 'string' || !isLocalAddress(msg.data.ip)) return;
    found.set(msg.data.ip, { ip: msg.data.ip, brand: 'govee', sku: typeof msg.data.sku === 'string' ? msg.data.sku.slice(0, 20) : '' });
  };
  r.waiters.add(waiter);
  await send(scanHost, scanPort, { cmd: 'scan', data: { account_topic: 'reserve' } });
  await sleep(timeoutMs);
  r.waiters.delete(waiter); release(replyPort);
  return [...found.values()];
}

module.exports = { COMMAND_PORT, REPLY_PORT, SCAN_PORT, MULTICAST, pilotFromStatus, commandsFor, confirms, request, discover, status };
