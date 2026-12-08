'use strict';
// The portable-update download is bounded by progress, not by a total deadline.
// v11.5.1 and earlier gave the request AbortSignal.timeout(120 s), and in
// Electron (verified on 43.8.4) that signal also aborts a body that is still
// arriving, so the ~150 MB ZIP failed every time below about 10 Mbit/s.
// These tests run the real updater.js with Electron's net.fetch replaced by a
// fake whose body errors with AbortError when the request signal aborts, as
// Electron's does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const policy = require('../updaterPolicy');

const PAYLOAD = crypto.randomBytes(64 * 1024);
const SLICES = 16;
const DIGEST = crypto.createHash('sha256').update(PAYLOAD).digest('hex');
const VERSION = '99.0.0';
const NAME = `Lights-Out-Portable-v${VERSION}-win-x64.zip`;
const DOWNLOAD_URL = `https://${policy.DOWNLOAD_HOST}/lights-out/v${VERSION}/${NAME}`;
const TRUTH = {
  schemaVersion: 1,
  id: 'lights-out',
  release: { publicVersion: VERSION },
  download: { available: true, url: DOWNLOAD_URL, sha256: DIGEST },
  artifacts: [{ filename: NAME, platform: 'Windows', distType: 'Portable ZIP', downloadUrl: DOWNLOAD_URL, sha256: DIGEST, sizeBytes: PAYLOAD.length }]
};

// Sends PAYLOAD in SLICES pieces, gapMs apart; stops sending (without closing)
// after `hangAfter` pieces.
function streamingBody(signal, { gapMs, hangAfter = Infinity }) {
  const size = PAYLOAD.length / SLICES;
  let sent = 0;
  let timer = null;
  const stream = new ReadableStream({
    start(controller) {
      const onAbort = () => {
        clearTimeout(timer);
        try { controller.error(new DOMException('The operation was aborted', 'AbortError')); } catch { /* closed */ }
      };
      signal.addEventListener('abort', onAbort, { once: true });
      const tick = () => {
        if (sent >= hangAfter) return;
        controller.enqueue(new Uint8Array(PAYLOAD.subarray(sent * size, (sent + 1) * size)));
        sent += 1;
        if (sent === SLICES) {
          signal.removeEventListener('abort', onAbort);
          controller.close();
          return;
        }
        timer = setTimeout(tick, gapMs);
      };
      timer = setTimeout(tick, gapMs);
    }
  });
  return new Response(stream, { status: 200, headers: { 'content-length': String(PAYLOAD.length) } });
}

function loadUpdater(download) {
  const fakeNet = {
    fetch: async (url, init = {}) => {
      if (url === policy.TRUTH_URL) return new Response(JSON.stringify(TRUTH), { status: 200 });
      if (url === DOWNLOAD_URL) return download(init.signal);
      throw new Error(`unexpected URL ${url}`);
    }
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { app: { getPath: () => os.tmpdir() }, net: fakeNet };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve('../updater')];
    return require('../updater');
  } finally {
    Module._load = originalLoad;
  }
}

async function runDownload(download, timing) {
  const updater = loadUpdater(download);
  const offer = await updater.checkForUpdate();
  assert.equal(offer.available, true, JSON.stringify(offer));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-updater-timing-'));
  try {
    const startedAt = Date.now();
    const result = await updater.downloadVerifiedUpdate(dir, timing);
    return { result, elapsedMs: Date.now() - startedAt, files: fs.readdirSync(dir), saved: result.filePath && fs.existsSync(result.filePath) ? fs.readFileSync(result.filePath) : null };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('a slow download that keeps arriving finishes, however long it takes in total', async () => {
  // 16 pieces 40 ms apart take ~640 ms: more than three stall windows, all of it progress.
  const { result, elapsedMs, files, saved } = await runDownload(signal => streamingBody(signal, { gapMs: 40 }), { stallMs: 200, maxMs: 10000 });
  assert.equal(result.success, true, JSON.stringify(result));
  assert.equal(result.code, 'VERIFIED_PORTABLE_ZIP_SAVED');
  assert.ok(elapsedMs > 3 * 200, `the transfer outlasted the stall window (${elapsedMs} ms)`);
  assert.deepEqual(files, [NAME]);
  assert.ok(saved.equals(PAYLOAD), 'the saved ZIP is the exact payload');
});

test('slow local disk work is not a network stall', async () => {
  // Windows runners (and real PCs with antivirus) can take longer than the
  // stall window to create the file or write a chunk. Only time spent waiting
  // for data from the network counts toward the stall window.
  const fsp = require('node:fs/promises');
  const realOpen = fsp.open;
  const delay = ms => new Promise(r => setTimeout(r, ms));
  fsp.open = async (...args) => {
    await delay(300);
    const handle = await realOpen(...args);
    const realWrite = handle.write.bind(handle);
    handle.write = async (...w) => { await delay(250); return realWrite(...w); };
    return handle;
  };
  try {
    const { result } = await runDownload(signal => streamingBody(signal, { gapMs: 40 }), { stallMs: 200, maxMs: 20000 });
    assert.equal(result.success, true, JSON.stringify(result));
    assert.equal(result.code, 'VERIFIED_PORTABLE_ZIP_SAVED');
  } finally {
    fsp.open = realOpen;
  }
});

test('a download that stops sending is abandoned after the stall window, leaving nothing behind', async () => {
  const { result, files } = await runDownload(signal => streamingBody(signal, { gapMs: 20, hangAfter: 3 }), { stallMs: 200, maxMs: 10000 });
  assert.equal(result.success, false);
  assert.equal(result.code, 'UPDATE_DOWNLOAD_STALLED');
  assert.match(result.error, /No data arrived/);
  assert.deepEqual(files, [], 'no partial file and no ZIP');
});

test('a server that never answers counts as a stall', async () => {
  const neverAnswers = signal => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('The operation was aborted', 'AbortError')), { once: true });
  });
  const { result, files } = await runDownload(neverAnswers, { stallMs: 150, maxMs: 10000 });
  assert.equal(result.code, 'UPDATE_DOWNLOAD_STALLED');
  assert.deepEqual(files, []);
});

test('the overall limit still ends a transfer that never completes', async () => {
  const { result, files } = await runDownload(signal => streamingBody(signal, { gapMs: 40 }), { stallMs: 200, maxMs: 250 });
  assert.equal(result.success, false);
  assert.equal(result.code, 'UPDATE_DOWNLOAD_TIMEOUT');
  assert.deepEqual(files, []);
});

test('production limits allow a ~150 MB ZIP on a slow connection', () => {
  const { DOWNLOAD_TIMING } = loadUpdater(() => { throw new Error('unused'); });
  assert.ok(DOWNLOAD_TIMING.stallMs >= 30 * 1000, 'a stall is at least 30 s without data');
  // 160 MB at 1 Mbit/s is ~21 minutes; the cap must allow it.
  assert.ok(DOWNLOAD_TIMING.maxMs >= 60 * 60 * 1000, 'the overall cap is at least an hour');
  const src = fs.readFileSync(path.join(__dirname, '..', 'updater.js'), 'utf8');
  assert.doesNotMatch(src, /DOWNLOAD_TIMEOUT_MS/, 'no fixed total deadline on the download');
});
