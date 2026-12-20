'use strict';

// Wi-Fi Guard: says when a device with a new private address turns up while a
// block is on.
//
// A block goes by a device's Wi-Fi address. A phone set to change its private
// address can drop off and rejoin as "new", and the block does not know it.
// Nothing on this PC can prove which device it is, so the message says what
// was seen and what it could mean, once per address.
//
// How it looks: the PC's own neighbour table (`arp -a`). Windows only lists
// devices it has tried to reach, so each check first sends one empty packet to
// each address on the PC's own /24 network (discard port; nothing answers).
// Only while a router or webhook block is on, and never off the home network.

const dgram = require('node:dgram');
const { normMac, isPrivateMac } = require('./wifiCoverage');

const CHECK_MS = 3 * 60 * 1000;
const SETTLE_MS = 2500;
const LAN_PROVIDERS = new Set(['tplink', 'asus', 'netgear', 'hitron', 'unifi', 'mikrotik', 'webhook']);
const PRIVATE_V4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

function sweepTargets(iface) {
  if (!PRIVATE_V4.test(String(iface || ''))) return [];
  const net = iface.split('.').slice(0, 3).join('.');
  const out = [];
  for (let i = 1; i < 255; i++) if (`${net}.${i}` !== iface) out.push(`${net}.${i}`);
  return out;
}

function sweep(iface, { createSocket = () => dgram.createSocket('udp4') } = {}) {
  const targets = sweepTargets(iface);
  if (!targets.length) return Promise.resolve(false);
  return new Promise(resolve => {
    const socket = createSocket();
    let left = targets.length;
    const finish = () => { try { socket.close(); } catch { /* already closed */ } resolve(true); };
    socket.on('error', finish);
    const one = () => { if (--left === 0) finish(); };
    for (const ip of targets) socket.send(Buffer.alloc(0), 9, ip, one);
  });
}

// New private addresses in `arp` that were not known before the block.
function newPrivate(arp, known) {
  return (arp || []).filter(e => e.type === 'dynamic' && e.mac && isPrivateMac(e.mac) && !known.has(e.mac));
}

function message(names, entry) {
  const who = names.length === 1 ? names[0] : 'one of the blocked devices';
  return `A device with a new private Wi-Fi address (${entry.ip}) joined while Wi-Fi Guard is on. It could be ${who} back under a new address, which the block does not cover, or just a visitor. To stop a phone doing this, set its Private Wi-Fi Address to Fixed or Off, then add it again.`;
}

function createSlipWatch({ read, notify, sweepNetwork = sweep, wait = ms => new Promise(r => setTimeout(r, ms)), every = CHECK_MS, setTimer = setInterval, clearTimer = clearInterval, log = () => {} }) {
  let timer = null;
  let known = new Set();
  let watched = new Map();
  let generation = 0;

  async function look() {
    const first = await read();
    const iface = first.gateways[0] && first.gateways[0].iface;
    try { await sweepNetwork(iface); } catch { /* the table still has what Windows knows */ }
    await wait(SETTLE_MS);
    return (await read()).arp;
  }

  async function check() {
    const mine = generation;
    let arp;
    try { arp = await look(); } catch { return []; }
    if (mine !== generation || !watched.size) return [];
    const fresh = newPrivate(arp, known);
    for (const entry of fresh) {
      known.add(entry.mac);
      notify(message([...watched.values()].filter(Boolean), entry), entry);
    }
    return fresh;
  }

  // A block was accepted. The first look only learns who is already here.
  async function blocked(config) {
    const c = config || {};
    const macs = (c.deviceMacs || []).map(normMac).filter(Boolean);
    if (!LAN_PROVIDERS.has(c.provider) || !macs.length) return;
    const names = c.deviceNames && typeof c.deviceNames === 'object' ? c.deviceNames : {};
    for (const mac of macs) { watched.set(mac, typeof names[mac] === 'string' ? names[mac] : ''); known.add(mac); }
    if (timer) return;
    const mine = ++generation;
    timer = setTimer(() => { check().catch(() => {}); }, every);
    if (timer && timer.unref) timer.unref();
    try {
      const arp = await look();
      if (mine === generation) for (const e of arp) known.add(e.mac);
    } catch { log('Wi-Fi Guard: the network list could not be read'); }
  }

  function restored(config) {
    for (const mac of ((config && config.deviceMacs) || []).map(normMac)) watched.delete(mac);
    if (watched.size) return;
    generation++;
    if (timer) clearTimer(timer);
    timer = null;
    known = new Set();
    watched = new Map();
  }

  return { blocked, restored, check, active: () => Boolean(timer) };
}

module.exports = { createSlipWatch, newPrivate, sweepTargets, sweep, message, CHECK_MS };
