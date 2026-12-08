'use strict';
// LIFX and Govee lights through the WiZ provider (lifxLan.js, goveeLan.js,
// wizLights.request's brand routing). Loopback simulators only: no real
// light, no broadcast to a real network.
const test = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const fs = require('node:fs');
const path = require('node:path');
const lifx = require('../lifxLan');
const govee = require('../goveeLan');
const wiz = require('../wizLights');

function lifxSim(ip = '127.0.0.31') {
  const bulb = { hue: 0, saturation: 0, brightness: 32768, kelvin: 2700, power: 65535 };
  const socket = dgram.createSocket('udp4');
  const seen = [];
  socket.on('message', (data, remote) => {
    const msg = lifx.decode(data);
    if (!msg) return;
    seen.push(msg.type);
    const reply = (type, payload) => {
      const out = lifx.encode(type, payload, { seq: msg.seq, source: msg.source });
      out.write('d073d5001337', 8, 'hex');
      socket.send(out, remote.port, remote.address);
    };
    if (msg.type === lifx.TYPE.LightGet) {
      const p = Buffer.alloc(52);
      p.writeUInt16LE(bulb.hue, 0); p.writeUInt16LE(bulb.saturation, 2); p.writeUInt16LE(bulb.brightness, 4); p.writeUInt16LE(bulb.kelvin, 6); p.writeUInt16LE(bulb.power, 10);
      p.write('Desk', 12);
      reply(lifx.TYPE.LightState, p);
    } else if (msg.type === lifx.TYPE.LightSetColor) {
      const p = msg.payload;
      Object.assign(bulb, { hue: p.readUInt16LE(1), saturation: p.readUInt16LE(3), brightness: p.readUInt16LE(5), kelvin: p.readUInt16LE(7) });
      reply(lifx.TYPE.Acknowledgement);
    } else if (msg.type === lifx.TYPE.LightSetPower) {
      bulb.power = msg.payload.readUInt16LE(0);
      reply(lifx.TYPE.Acknowledgement);
    }
  });
  return new Promise(resolve => socket.bind(0, ip, () => resolve({ bulb, seen, port: socket.address().port, close: () => socket.close() })));
}

function goveeSim(ip, replyPort) {
  const light = { onOff: 1, brightness: 60, color: { r: 255, g: 255, b: 255 }, colorTemInKelvin: 3000 };
  const socket = dgram.createSocket('udp4');
  const cmds = [];
  socket.on('message', data => {
    const { msg } = JSON.parse(data.toString());
    cmds.push(msg.cmd);
    if (msg.cmd === 'turn') light.onOff = msg.data.value;
    if (msg.cmd === 'brightness') light.brightness = msg.data.value;
    if (msg.cmd === 'colorwc') { light.color = msg.data.color; light.colorTemInKelvin = msg.data.colorTemInKelvin; }
    if (msg.cmd === 'devStatus') socket.send(JSON.stringify({ msg: { cmd: 'devStatus', data: light } }), replyPort, '127.0.0.1');
  });
  return new Promise(resolve => socket.bind(0, ip, () => resolve({ light, cmds, port: socket.address().port, close: () => socket.close() })));
}

test('LIFX packets follow the documented header', () => {
  const b = lifx.encode(102, lifx.colorPayload({ hue: 0, saturation: 0, brightness: 65535, kelvin: 3500 }), { ack: true, seq: 0, source: 2 });
  assert.equal(b.toString('hex').slice(0, 16), '3100001402000000');
  assert.equal(b.length, 49);
  assert.equal(b[22], 2, 'ack_required');
  assert.equal(b.readUInt16LE(32), 102);
  assert.deepEqual(lifx.decode(b).type, 102);
  assert.equal(lifx.decode(Buffer.alloc(10)), null);
  const tagged = lifx.encode(2, undefined, { tagged: true });
  assert.equal(tagged.readUInt16LE(2), 0x3400);
});

test('LIFX through wizLights: read, dim, warm, colour and off, each acknowledged', async () => {
  const sim = await lifxSim();
  try {
    wiz.setBrands([{ ip: '127.0.0.31', brand: 'lifx' }]);
    const opts = { adapterPort: sim.port, timeoutMs: 1000 };
    const read = await wiz.request('127.0.0.31', 'getPilot', {}, opts);
    assert.deepEqual([read.success, read.result.state, read.result.dimming, read.result.temp], [true, true, 50, 2700]);
    assert.equal((await wiz.request('127.0.0.31', 'getSystemConfig', {}, opts)).result.moduleName, 'LIFX_RGBTW');
    assert.equal((await wiz.request('127.0.0.31', 'setPilot', { dimming: 20, temp: 2200 }, opts)).success, true);
    assert.deepEqual([Math.round(sim.bulb.brightness / 65535 * 100), sim.bulb.kelvin, sim.bulb.saturation], [20, 2200, 0]);
    assert.equal((await wiz.request('127.0.0.31', 'setPilot', { r: 255, g: 0, b: 0 }, opts)).success, true);
    const red = await wiz.request('127.0.0.31', 'getPilot', {}, opts);
    assert.deepEqual([red.result.r, red.result.g, red.result.b], [255, 0, 0]);
    assert.equal((await wiz.request('127.0.0.31', 'setPilot', { state: false }, opts)).success, true);
    assert.equal(sim.bulb.power, 0);
    const scene = await wiz.request('127.0.0.31', 'setPilot', { sceneId: 14 }, opts);
    assert.deepEqual([scene.success, scene.code], [false, 'DEVICE_REJECTED']);
  } finally { sim.close(); wiz.setBrands([]); }
});

test('Govee through wizLights: commands in order, every change read back', async () => {
  const replyPort = 40000 + Math.floor(Math.random() * 2000);
  const sim = await goveeSim('127.0.0.41', replyPort);
  try {
    wiz.setBrands([{ ip: '127.0.0.41', brand: 'govee' }]);
    const opts = { adapterPort: sim.port, replyPort, timeoutMs: 1000, settleMs: 20 };
    const read = await wiz.request('127.0.0.41', 'getPilot', {}, opts);
    assert.deepEqual([read.success, read.result.state, read.result.dimming, read.result.temp], [true, true, 60, 3000]);
    assert.equal((await wiz.request('127.0.0.41', 'setPilot', { state: true, dimming: 25, temp: 2200 }, opts)).success, true);
    assert.deepEqual([sim.light.brightness, sim.light.colorTemInKelvin], [25, 2200]);
    assert.deepEqual(sim.cmds.slice(1, 4), ['turn', 'brightness', 'colorwc'], 'power on first');
    assert.equal((await wiz.request('127.0.0.41', 'setPilot', { state: false }, opts)).success, true);
    assert.equal(sim.light.onOff, 0);
    assert.equal((await wiz.request('127.0.0.41', 'setPilot', { sceneId: 3 }, opts)).code, 'DEVICE_REJECTED');
  } finally { sim.close(); wiz.setBrands([]); }
});

test('Govee: a change the light does not show is not confirmed; silence times out', async () => {
  assert.equal(govee.confirms({ dimming: 40 }, { state: true, dimming: 60 }), false);
  assert.equal(govee.confirms({ state: false }, { state: true, dimming: 60 }), false);
  assert.equal(govee.confirms({ state: true, dimming: 40 }, { state: true, dimming: 41 }), true);
  const r = await govee.request('127.0.0.42', 'getPilot', {}, { port: 9, replyPort: 40000 + Math.floor(Math.random() * 2000) + 2000, timeoutMs: 300 });
  assert.equal(r.code, 'TIMEOUT');
  assert.deepEqual(govee.commandsFor({ state: false, dimming: 30 }).commands.map(c => c.cmd), ['brightness', 'turn']);
});

test('brands: only WiZ, LIFX and Govee; a WiZ light keeps the old shape; the setup key changes with a brand', () => {
  const devices = wiz.normalizeDevices([{ ip: '192.168.1.20', brand: 'lifx', name: 'Desk' }, { ip: '192.168.1.21', brand: 'wiz' }, { ip: '192.168.1.22', brand: 'nanoleaf' }]);
  assert.deepEqual(devices.map(d => d.brand), ['lifx', undefined, undefined]);
  assert.ok(!('brand' in devices[1]));
  wiz.setBrands(devices);
  assert.deepEqual(['192.168.1.20', '192.168.1.21', '192.168.1.22'].map(wiz.brandOf), ['lifx', 'wiz', 'wiz']);
  wiz.setBrands([]);
  const sl = fs.readFileSync(path.join(__dirname, '..', 'smartLights.js'), 'utf8');
  assert.match(sl, /wizLights\.setBrands\(config\.wizDevices\)/);
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  for (const f of ['lifxLan.js', 'goveeLan.js']) assert.ok(pkg.build.files.includes(f), f);
});
