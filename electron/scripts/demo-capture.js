'use strict';
/* global state, document, startTimer -- used only inside page.evaluate callbacks, which run in the app's renderer */

// Records the 60-second launch demo from the REAL app, in Test Mode.
//
//   node scripts/demo-capture.js --out ../demo-out
//
// What it does:
// - starts this checkout's Electron app with a throwaway user-data folder and
//   LIGHTS_OUT_QA_POWER_LOCK=1, so no power request can reach the OS, and
//   picks Test Mode in first run, so no light, Wi-Fi or power action runs;
// - drives the real UI over the DevTools protocol (Playwright connectOverCDP):
//   first run, a whole-house Mode, the running Timer, the finale, the receipt;
// - records the renderer with Page.startScreencast (no screen grab, so it never
//   captures anything else on the desktop);
// - cuts a 60-second MP4 with ffmpeg: the 1-minute countdown is sped up and a
//   caption names each scene. Captions are drawn by ffmpeg, never in the app.
//
// Needs: ffmpeg on PATH, and Playwright resolvable (require('playwright')).
// On Linux run it under xvfb-run. It never touches your installed profile.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const argOut = process.argv.indexOf('--out');
const OUT = path.resolve(argOut > 0 ? process.argv[argOut + 1] : path.join(ROOT, '..', 'demo-out'));
const FRAMES = path.join(OUT, 'frames');
const WIDTH = 1280;
const HEIGHT = 800;
const PORT = 9300 + Math.floor(Math.random() * 400);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function electronBinary() {
  const dist = path.join(ROOT, 'node_modules', 'electron', 'dist');
  if (process.platform === 'win32') return path.join(dist, 'electron.exe');
  if (process.platform === 'darwin') return path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron');
  return path.join(dist, 'electron');
}

async function main() {
  let chromium;
  try { ({ chromium } = require('playwright')); } catch { throw new Error('Playwright is needed: npm i -g playwright (no browser download needed).'); }
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(FRAMES, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'lights-out-demo-'));
  const env = { ...process.env, LIGHTS_OUT_SUPPRESS_TRAY: '1', LIGHTS_OUT_QA_POWER_LOCK: '1' };
  delete env.NODE_OPTIONS;
  if (env.LIGHTS_OUT_QA_POWER_LOCK !== '1') throw new Error('refusing to record without the QA power lock');
  const args = [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`, '--no-auto-start'];
  if (process.platform === 'linux') args.push('--no-sandbox', '--disable-gpu', '--password-store=basic');
  const child = spawn(electronBinary(), args, { env, stdio: 'ignore' });

  let browser;
  for (let i = 0; i < 60 && !browser; i++) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); } catch { await wait(500); }
  }
  if (!browser) throw new Error('Lights Out did not open a DevTools port');
  const page = browser.contexts()[0].pages()[0];
  await page.waitForFunction(() => typeof state !== 'undefined' && state.settingsLoaded === true, null, { timeout: 30000 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });

  // Frames arrive only when the screen changes; each keeps its own timestamp.
  const frames = [];
  const scenes = [];
  cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
    const at = metadata.timestamp || Date.now() / 1000;
    const file = path.join(FRAMES, `f${String(frames.length).padStart(5, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    frames.push({ file, t: at });
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  const now = () => Date.now() / 1000;
  const mark = (name, caption, speed = 1) => { scenes.push({ name, caption, speed, t: now() }); };
  const click = async (selector, pause = 900) => { await page.click(selector); await wait(pause); };

  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1 });
  // A tiny repaint each 100 ms keeps frames flowing when nothing moves.
  await page.evaluate(() => {
    const tick = document.createElement('div');
    tick.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;opacity:0.01;pointer-events:none;z-index:2147483647';
    document.body.appendChild(tick);
    let on = false;
    setInterval(() => { on = !on; tick.style.background = on ? '#000' : '#010101'; }, 100);
  });

  // 1. First run, as a new user sees it.
  await page.waitForSelector('#onboarding', { state: 'visible' });
  mark('welcome', 'New install. Two quick choices.');
  await wait(3800);
  await click('.onboard-seg[data-onboard-field="action"] [data-value="sleep"]', 700);
  await click('.onboard-seg[data-onboard-field="minutes"] [data-value="30"]', 900);
  await click('.onboard-seg[data-onboard-field="start"] [data-value="tap"]', 700);
  await click('#onboard-next', 900);
  mark('test-mode', 'Test Mode: the whole run plays out, nothing powers off.');
  await click('.onboard-mode-choice[data-run-mode="test"]', 2200);
  await click('#onboard-next', 1800);
  await click('#onboard-next', 1500);
  mark('one-tap', 'One tap puts the whole house to bed.');
  await wait(3000);

  // 2. A whole-house Mode: lights, Wi-Fi and the PC in one tap.
  mark('modes', 'One Mode for the whole house: lights, Wi-Fi, PC.');
  await click('[data-ns-tab="modes"]', 1500);
  const hasHouse = await page.locator('#house-modes-section').isVisible();
  if (hasHouse) {
    await click('#btn-add-house-mode', 900);
    const form = page.locator('.hm-editor');
    await form.locator('input[type="text"]').pressSequentially('Whole house to bed', { delay: 45 });
    const selects = form.locator('select');
    const sceneOptions = await selects.nth(0).locator('option').allTextContents();
    if (sceneOptions.length > 1) await selects.nth(0).selectOption({ index: 1 });
    await wait(500);
    await form.locator('input[type="number"]').fill('1');
    await selects.nth(2).selectOption('sleep').catch(() => {});
    await wait(900);
    await click('.hm-editor button[type="submit"]', 1400);
    mark('tap', 'One tap.');
    await click('.hm-card:has-text("Whole house to bed") .hm-start', 1800);
  } else {
    // Builds without whole-house Modes: start a 1-minute timer instead.
    mark('tap', 'One tap.');
    await page.evaluate(() => startTimer(60));
    await wait(1800);
  }

  // 3. The countdown, sped up in the cut, then the finale.
  await click('[data-ns-tab="lib"]', 800).catch(() => {});
  mark('countdown', 'Cancel any time until the very last second.', 4);
  await page.waitForFunction(() => !state.running, null, { timeout: 150000 }).catch(() => {});
  mark('finale', 'Test Mode: the finale plays. Nothing powered off.');
  await wait(9000);

  // 4. The proof.
  mark('proof', 'Every night leaves a receipt you can check.');
  await click('[data-ns-tab="stats"]', 2500);
  await wait(1500);
  await page.mouse.wheel(0, 500);
  await wait(4000);
  mark('end', 'end');
  await wait(300);

  await cdp.send('Page.stopScreencast');
  await browser.close().catch(() => {});
  child.kill();
  await wait(1500);
  try { fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { console.warn(`Could not remove ${userData}; delete it by hand.`); }
  fs.writeFileSync(path.join(OUT, 'scenes.json'), JSON.stringify({ frames: frames.map(f => ({ file: path.basename(f.file), t: f.t })), scenes }, null, 2));
  cut(frames, scenes);
}

// Build the MP4: each scene's frames at their real timing (divided by the
// scene's speed), then a caption per scene and a closing card.
function cut(frames, scenes) {
  const font = ['/usr/share/fonts/opentype/inter/Inter-SemiBold.otf', 'C:\\Windows\\Fonts\\segoeuib.ttf'].find(f => fs.existsSync(f));
  const parts = [];
  let videoT = 0;
  const captions = [];
  for (let s = 0; s < scenes.length - 1; s++) {
    const scene = scenes[s];
    const end = scenes[s + 1].t;
    const inScene = frames.filter(f => f.t >= scene.t && f.t < end);
    if (!inScene.length) continue;
    const start = videoT;
    inScene.forEach((f, i) => {
      const next = i + 1 < inScene.length ? inScene[i + 1].t : end;
      const dur = Math.max(0.001, (next - f.t) / scene.speed);
      parts.push(`file '${f.file.replace(/\\/g, '/')}'\nduration ${dur.toFixed(3)}`);
      videoT += dur;
    });
    captions.push({ text: scene.caption, from: start, to: videoT });
  }
  parts.push(`file '${frames[frames.length - 1].file.replace(/\\/g, '/')}'`);
  const list = path.join(OUT, 'frames.txt');
  fs.writeFileSync(list, parts.join('\n') + '\n');
  const esc = t => t.replace(/\\/g, '\\\\').replace(/'/g, '\u2019').replace(/:/g, '\\:').replace(/,/g, '\\,');
  const fontArg = font ? `fontfile='${font.replace(/\\/g, '/').replace(/:/g, '\\:')}':` : '';
  const draw = captions.map(c => `drawtext=${fontArg}text='${esc(c.text)}':fontsize=30:fontcolor=white:box=1:boxcolor=0x06090dcc:boxborderw=18:x=(w-text_w)/2:y=h-86:enable='between(t,${c.from.toFixed(2)},${c.to.toFixed(2)})'`);
  const body = path.join(OUT, 'body.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', [`scale=${WIDTH}:${HEIGHT}`, 'fps=30', ...draw].join(','), '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '20', body]);
  // Closing card: the story line and where to get it.
  const card = path.join(OUT, 'card.mp4');
  const line1 = esc('One tap puts the whole house to bed.');
  const line2 = esc('And you can prove it happened.');
  const line3 = esc('Lights Out for Windows · free · open source · no account');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=0x06090d:s=${WIDTH}x${HEIGHT}:d=5:r=30`, '-vf',
    [`drawtext=${fontArg}text='${line1}':fontsize=46:fontcolor=white:x=(w-text_w)/2:y=h/2-80`,
      `drawtext=${fontArg}text='${line2}':fontsize=46:fontcolor=0x3df5da:x=(w-text_w)/2:y=h/2-14`,
      `drawtext=${fontArg}text='${line3}':fontsize=24:fontcolor=0x9fb0c2:x=(w-text_w)/2:y=h/2+70`].join(','),
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '20', card]);
  const concat = path.join(OUT, 'concat.txt');
  fs.writeFileSync(concat, `file '${body.replace(/\\/g, '/')}'\nfile '${card.replace(/\\/g, '/')}'\n`);
  const final = path.join(OUT, 'lights-out-demo-60s.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concat, '-c', 'copy', final]);
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', final]).toString().trim());
  console.log(`Demo: ${final} (${seconds.toFixed(1)} s, ${captions.length} scenes)`);
}

main().catch(error => { console.error(error.message || error); process.exit(1); });
