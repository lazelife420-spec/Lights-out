'use strict';
// Open the packaged macOS app once, in a throwaway profile with the QA power
// lock on, and require that it starts, writes its startup log and quits by
// itself. No timer is started and no power action can be dispatched:
// LIGHTS_OUT_QA_POWER_LOCK=1 blocks every one, and --no-auto-start keeps it idle.
// Usage: node scripts/mac-launch-smoke.js "<path>/Lights Out.app"

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const TIMEOUT_MS = 90000;

async function main() {
  const appPath = path.resolve(process.argv[2] || '');
  const binary = path.join(appPath, 'Contents', 'MacOS', 'Lights Out');
  if (process.platform !== 'darwin') throw new Error('mac-launch-smoke runs on macOS only');
  if (!fs.existsSync(binary)) throw new Error(`Packaged binary missing: ${binary}`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lights-out-mac-smoke-'));
  const env = { ...process.env, LIGHTS_OUT_QA_POWER_LOCK: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(binary, [`--user-data-dir=${profile}`, '--minimized', '--no-auto-start', '--test-quit-after-start=8000'],
    { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`App did not quit within ${TIMEOUT_MS / 1000} s`)); }, TIMEOUT_MS);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('exit', exitCode => { clearTimeout(timer); resolve(exitCode); });
  });
  const logFile = path.join(profile, 'startup.log');
  const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
  console.log(log.split('\n').slice(-40).join('\n'));
  if (code !== 0) throw new Error(`App exited with ${code}\n${output.slice(-4000)}`);
  if (!/test-quit-after-start triggered/.test(log)) throw new Error('Startup log does not show the self-quit; the app may not have finished starting.');
  if (/Power command evidence/.test(log)) throw new Error('A power command was recorded during the smoke launch.');
  console.log('macOS packaged launch smoke passed: started, stayed idle, quit by itself.');
}

main().catch(error => { console.error(error.message); process.exit(1); });
