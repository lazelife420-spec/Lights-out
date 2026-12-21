'use strict';
// A stand-in PC for the phone's "PC timer in notifications" check. It runs the
// real companion server (companion.js) on loopback with a test pairing secret,
// sends a running Test timer every second, and answers like main.js does:
// the first snooze is applied, the second is refused (tonight's limit), and a
// cancel ends the run. No power action, no LAN, no real app state.
//
//   node scripts/fake-pc-for-phone-shade.js <port> <masterSecret>
// Prints "READY <phoneKey>" when listening. Used by PcTimerLiveTest (Android
// JVM test, LO_PC_SHADE_PORT/LO_PC_SHADE_KEY).
const companion = require('../companion');
const remoteControl = require('../remoteControl');

const port = Number(process.argv[2]) || 58799;
const secret = process.argv[3] || 'phone-shade-test-secret';
let remaining = 1800;
let running = true;
let snoozes = 0;
let rev = 1;

function state() {
  companion.broadcast({
    type: 'state', stateRevision: ++rev, running, paused: false,
    remainingSeconds: running ? remaining : 0, totalSeconds: 3600,
    action: 'shutdown', phase: running ? 'countdown' : 'idle', pcName: 'TEST-PC', dryRun: true
  });
}

companion.onMessage((cmd, _client, v3) => {
  if (!v3) return;
  const done = (status, reason) => v3.resolve({ status, reason, stateRevision: ++rev });
  if (cmd.action === 'snooze') {
    if (!running) return done('rejected', 'no_active_timer');
    if (snoozes >= 1) return done('rejected', 'snooze_refused');
    snoozes += 1; remaining += cmd.seconds || 300;
    console.log(`SNOOZE ${cmd.seconds}`);
    return done('completed');
  }
  if (cmd.action === 'cancel') {
    if (!running) return done('rejected', 'no_active_timer');
    running = false;
    console.log('CANCEL');
    done('completed');
    return state();
  }
  return done('rejected', 'unsupported_action');
});

companion.start({ token: secret, host: '127.0.0.1', port }).then(() => {
  setInterval(() => { if (running && remaining > 0) remaining -= 1; state(); }, 1000);
  console.log(`READY ${remoteControl.derivePhoneKey(secret)}`);
});
