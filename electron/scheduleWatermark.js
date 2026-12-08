// The time the Schedule checks last looked through, kept on disk so the next
// launch can record the rules that came due while Lights Out was not running
// (as "missed", never started late).
//
// - One small file in userData: { schemaVersion: 1, timer, lights }, each a
//   time in ms or null. 'timer' is for timer rules (Auto-start), 'lights' for
//   light rules (Run light rules), 'wifi' for Wi-Fi timers (Run Wi-Fi
//   timers). null means "nothing to catch up": the
//   switch was off, or nothing was saved yet.
// - It holds times only: never a rule, a setting or a credential. It is not
//   part of "Export all data".
// - A file that is missing, unreadable or odd reads as null, so a damaged file
//   can only make the next launch record less, never start anything.
// - It is written once a minute while a switch is on, so the write is a plain
//   temp-file-and-rename, not the fsync-and-backup write used for settings.

'use strict';

const fs = require('node:fs');

const KINDS = Object.freeze(['timer', 'lights', 'wifi']);

function validTime(value) {
  return Number.isFinite(value) && value > 0 && Number.isInteger(value) ? value : null;
}

// read() -> parsed object or null; write(data) -> true when saved.
function createWatermarkStore({ read, write }) {
  let cache = null;
  function load() {
    if (cache) return cache;
    let data = null;
    try { data = read(); } catch { data = null; }
    const ok = data && typeof data === 'object' && data.schemaVersion === 1;
    cache = { timer: ok ? validTime(data.timer) : null, lights: ok ? validTime(data.lights) : null, wifi: ok ? validTime(data.wifi) : null };
    return cache;
  }
  return {
    get(kind) {
      if (!KINDS.includes(kind)) return null;
      return load()[kind];
    },
    // Saves only when the value changes. Returns false when the write failed
    // (the next call tries again).
    set(kind, value) {
      if (!KINDS.includes(kind)) return false;
      const current = load();
      const next = value === null ? null : validTime(value);
      if (current[kind] === next) return true;
      const updated = { ...current, [kind]: next };
      let saved = false;
      try { saved = write({ schemaVersion: 1, ...updated }) === true; } catch { saved = false; }
      if (saved) cache = updated;
      return saved;
    }
  };
}

function createFileWatermarkStore(getFile) {
  return createWatermarkStore({
    read: () => {
      const file = getFile();
      if (!fs.existsSync(file)) return null;
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    },
    write: data => {
      const file = getFile();
      const tmp = `${file}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(tmp, JSON.stringify(data));
        fs.renameSync(tmp, file);
        return true;
      } catch {
        try { fs.unlinkSync(tmp); } catch { /* nothing to clean */ }
        return false;
      }
    }
  });
}

module.exports = { createWatermarkStore, createFileWatermarkStore, KINDS };
