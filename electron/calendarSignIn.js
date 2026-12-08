// Calendar sign-in: Google Calendar and Outlook / Microsoft 365 with OAuth
// 2.0 for native apps (RFC 8252), the way both companies document it for
// desktop apps:
//
// - Authorization code flow with PKCE (S256) and a random state, in the
//   person's own browser (never an embedded window, never their password in
//   Lights Out).
// - Loopback redirect: a one-shot HTTP listener on 127.0.0.1 on a free port,
//   up to 5 minutes, that accepts exactly one GET with the matching state.
//   Google: redirect_uri http://127.0.0.1:<port>/ (Desktop app client, any
//   port). Microsoft: http://localhost:<port>/ (the "Mobile and desktop
//   applications" platform with http://localhost registered; Entra ignores
//   the port for localhost). The listener answers on both 127.0.0.1 and ::1.
// - Read-only scopes: Google calendar.events.readonly, Microsoft
//   Calendars.Read, plus openid/email to show which account is signed in, and
//   offline_access / access_type=offline for a refresh token.
// - The refresh token is the only thing kept, encrypted by the OS keychain
//   (Electron safeStorage: DPAPI on Windows, Keychain on macOS, libsecret on
//   Linux) in its own file, never in settings.json, an export or a log. No
//   keychain, no sign-in: there is no plaintext fallback. Access tokens live
//   in memory only and are refreshed a minute before they expire. A refresh
//   token the provider rejects (revoked, expired, password changed) is
//   deleted and the calendar reports "Sign in again".
// - Client IDs come from oauth-clients.json beside the app (the owner
//   registers them once; docs/CALENDAR_SIGN_IN_SETUP.md). A Google Desktop
//   app client may also have a client secret, which Google documents as
//   optional and not confidential for installed apps; when present it is
//   sent only to Google's token endpoint. A build
//   without IDs shows sign-in as not set up and keeps the old fields.
//
// Everything is injected (store, openExternal, request, listen, now) so
// tests run the whole flow against a fake provider on loopback.

'use strict';

const crypto = require('crypto');
const http = require('http');

const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
const EXPIRY_MARGIN_MS = 60 * 1000;

const PROVIDERS = Object.freeze({
  google: Object.freeze({
    id: 'google',
    name: 'Google Calendar',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    revoke: 'https://oauth2.googleapis.com/revoke',
    scope: 'openid email https://www.googleapis.com/auth/calendar.events.readonly',
    redirectHost: '127.0.0.1',
    extraAuthorize: Object.freeze({ access_type: 'offline', prompt: 'consent' }),
    usesSecret: true
  }),
  outlook: Object.freeze({
    id: 'outlook',
    name: 'Outlook',
    authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    revoke: null,
    scope: 'openid email offline_access https://graph.microsoft.com/Calendars.Read',
    redirectHost: 'localhost',
    extraAuthorize: Object.freeze({ prompt: 'select_account' }),
    usesSecret: false
  })
});

const CLIENT_ID = /^[A-Za-z0-9._-]{8,200}$/;

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pkcePair(random = crypto.randomBytes) {
  const verifier = base64url(random(48));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

// oauth-clients.json -> { google: { clientId, clientSecret }, outlook: { clientId } }
// with only well-formed values kept.
function cleanClients(raw) {
  const out = {};
  const google = raw && raw.google;
  if (google && CLIENT_ID.test(String(google.clientId || ''))) {
    out.google = { clientId: google.clientId };
    // Optional for a Desktop app client (Google: a public client); sent only
    // to Google's token endpoint when the owner put one in.
    if (typeof google.clientSecret === 'string' && google.clientSecret.length >= 8 && google.clientSecret.length <= 200) out.google.clientSecret = google.clientSecret;
  }
  const outlook = raw && (raw.outlook || raw.microsoft);
  if (outlook && CLIENT_ID.test(String(outlook.clientId || ''))) out.outlook = { clientId: outlook.clientId };
  return out;
}

// The email in an ID token, for display only. The token came straight from
// the provider's token endpoint over TLS, so it is not re-verified here.
function emailFromIdToken(idToken) {
  if (typeof idToken !== 'string') return null;
  const part = idToken.split('.')[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    const email = claims.email || claims.preferred_username || claims.upn || null;
    return typeof email === 'string' && email.length <= 254 ? email : null;
  } catch { return null; }
}

const DONE_PAGE = ok => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Lights Out</title></head><body style="font-family:system-ui,sans-serif;background:#0b0f17;color:#e8edf5;display:grid;place-items:center;height:100vh;margin:0"><main style="text-align:center"><h1 style="font-weight:600">${ok ? 'Signed in' : 'Sign-in did not finish'}</h1><p>${ok ? 'You can close this tab and go back to Lights Out.' : 'Close this tab and try again from Lights Out.'}</p></main></body></html>`;

// One-shot loopback listener. -> { port, result: Promise<{ code } | { error }>, close() }
function listenLoopback({ state, timeoutMs = SIGN_IN_TIMEOUT_MS, path = '/' }) {
  return new Promise((resolve, reject) => {
    const servers = [];
    let settle;
    const result = new Promise(r => { settle = r; });
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      settle(value);
      setTimeout(() => servers.forEach(server => server.close()), 100);
    };
    const handler = (req, res) => {
      let url;
      try { url = new URL(req.url, 'http://127.0.0.1'); } catch { res.writeHead(400); res.end(); return; }
      if (req.method !== 'GET' || url.pathname !== path) { res.writeHead(404); res.end(); return; }
      const got = url.searchParams;
      if (got.get('state') !== state) { res.writeHead(400, { 'Content-Type': 'text/html' }); res.end(DONE_PAGE(false)); return; }
      const code = got.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(DONE_PAGE(Boolean(code)));
      finish(code ? { code } : { error: String(got.get('error') || 'no_code').slice(0, 64) });
    };
    const timer = setTimeout(() => finish({ error: 'timeout' }), timeoutMs);
    const v4 = http.createServer(handler);
    v4.on('error', error => { clearTimeout(timer); reject(error); });
    v4.listen(0, '127.0.0.1', () => {
      servers.push(v4);
      const port = v4.address().port;
      // 'localhost' may resolve to ::1 first; answer there too when we can.
      const v6 = http.createServer(handler);
      v6.on('error', () => {});
      v6.listen(port, '::1', () => servers.push(v6));
      resolve({ port, result, close: () => finish({ error: 'cancelled' }) });
    });
  });
}

// Minimal HTTPS form POST / GET returning { status, json }. Never logs.
function defaultRequest(url, { method = 'POST', form = null, headers = {} } = {}) {
  const https = require('https');
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    if (target.protocol !== 'https:') { reject(new Error('https only')); return; }
    const body = form ? new URLSearchParams(form).toString() : null;
    const req = https.request(target, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } : {}),
        ...headers
      },
      timeout: 15000
    }, res => {
      const chunks = [];
      let size = 0;
      res.on('data', chunk => { size += chunk.length; if (size > 256 * 1024) req.destroy(new Error('too large')); else chunks.push(chunk); });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'); } catch { json = null; }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

// Encrypted refresh-token file. safeStorage: Electron's, or a stub in tests.
// -> { available(), read(provider), write(provider, record), remove(provider) }
function createTokenStore({ filePath, safeStorage, fs = require('fs') }) {
  const load = () => {
    try { return JSON.parse(fs.readFileSync(filePath(), 'utf8')) || {}; } catch { return {}; }
  };
  const save = data => {
    const file = filePath();
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, file);
  };
  return {
    available: () => Boolean(safeStorage && safeStorage.isEncryptionAvailable()),
    read(provider) {
      const sealed = load()[provider];
      if (typeof sealed !== 'string' || !safeStorage || !safeStorage.isEncryptionAvailable()) return null;
      try {
        const record = JSON.parse(safeStorage.decryptString(Buffer.from(sealed, 'base64')));
        return record && typeof record.refreshToken === 'string' ? record : null;
      } catch { return null; }
    },
    write(provider, record) {
      if (!safeStorage || !safeStorage.isEncryptionAvailable()) throw new Error('keychain unavailable');
      const data = load();
      data[provider] = safeStorage.encryptString(JSON.stringify(record)).toString('base64');
      save(data);
    },
    remove(provider) {
      const data = load();
      if (!(provider in data)) return;
      delete data[provider];
      save(data);
    }
  };
}

function createSignIn({ clients = {}, store, openExternal, request = defaultRequest, listen = listenLoopback, now = () => Date.now(), random = crypto.randomBytes }) {
  const cache = new Map();    // provider -> { accessToken, expiresAt }
  const inFlight = new Map(); // provider -> { close }
  const problems = new Map(); // provider -> 'expired'

  const configured = provider => Boolean(PROVIDERS[provider] && clients[provider]);

  function status(provider) {
    const p = PROVIDERS[provider];
    if (!p) return null;
    const record = store.read(provider);
    return {
      provider,
      name: p.name,
      configured: configured(provider),
      keychain: store.available(),
      signedIn: Boolean(record),
      account: record ? record.account || null : null,
      needsSignIn: !record && problems.get(provider) === 'expired',
      signingIn: inFlight.has(provider)
    };
  }

  function tokenForm(p, extra) {
    const form = { client_id: clients[p.id].clientId, ...extra };
    if (p.usesSecret && clients[p.id].clientSecret) form.client_secret = clients[p.id].clientSecret;
    return form;
  }

  async function signIn(provider) {
    const p = PROVIDERS[provider];
    if (!p) return { success: false, code: 'UNKNOWN_PROVIDER', message: 'Unknown calendar.' };
    if (!configured(provider)) return { success: false, code: 'NOT_SET_UP', message: `${p.name} sign-in is not set up in this build yet.` };
    if (!store.available()) return { success: false, code: 'NO_KEYCHAIN', message: 'This PC\'s protected storage is not available, so Lights Out cannot keep a sign-in safely. Nothing was saved.' };
    if (inFlight.has(provider)) inFlight.get(provider).close();
    const { verifier, challenge } = pkcePair(random);
    const state = base64url(random(24));
    let loop;
    try { loop = await listen({ state }); } catch {
      return { success: false, code: 'NO_LOOPBACK', message: 'Lights Out could not open a local port for the sign-in. Nothing was saved.' };
    }
    inFlight.set(provider, loop);
    const redirectUri = `http://${p.redirectHost}:${loop.port}/`;
    const url = new URL(p.authorize);
    const params = { client_id: clients[provider].clientId, response_type: 'code', redirect_uri: redirectUri, scope: p.scope,
      state, code_challenge: challenge, code_challenge_method: 'S256', ...p.extraAuthorize };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    try { await openExternal(url.toString()); } catch {
      loop.close();
      inFlight.delete(provider);
      return { success: false, code: 'NO_BROWSER', message: 'Lights Out could not open your browser for the sign-in.' };
    }
    const outcome = await loop.result;
    inFlight.delete(provider);
    if (!outcome.code) {
      const messages = { timeout: 'The sign-in took longer than 5 minutes and was stopped.', cancelled: 'The sign-in was stopped.', access_denied: 'You did not allow Lights Out to read the calendar. Nothing was saved.' };
      return { success: false, code: outcome.error === 'access_denied' ? 'DENIED' : 'NOT_FINISHED', message: messages[outcome.error] || 'The sign-in did not finish. Nothing was saved.' };
    }
    let reply;
    try {
      reply = await request(p.token, { form: tokenForm(p, { grant_type: 'authorization_code', code: outcome.code, redirect_uri: redirectUri, code_verifier: verifier }) });
    } catch { return { success: false, code: 'TOKEN_FAILED', message: `Lights Out could not reach ${p.name} to finish the sign-in. Nothing was saved.` }; }
    const json = reply && reply.json;
    if (!reply || reply.status !== 200 || !json || typeof json.access_token !== 'string') {
      return { success: false, code: 'TOKEN_FAILED', message: `${p.name} did not finish the sign-in. Nothing was saved.` };
    }
    if (typeof json.refresh_token !== 'string' || !json.refresh_token) {
      return { success: false, code: 'NO_REFRESH_TOKEN', message: `${p.name} did not give Lights Out a lasting sign-in. Remove Lights Out from your account's connected apps, then sign in again.` };
    }
    const account = emailFromIdToken(json.id_token);
    try { store.write(provider, { refreshToken: json.refresh_token, account, at: new Date(now()).toISOString() }); } catch {
      return { success: false, code: 'NO_KEYCHAIN', message: 'Lights Out could not save the sign-in in this PC\'s protected storage. Nothing was saved.' };
    }
    cache.set(provider, { accessToken: json.access_token, expiresAt: now() + Math.max(60, Number(json.expires_in) || 3600) * 1000 });
    problems.delete(provider);
    return { success: true, code: 'OK', status: status(provider) };
  }

  // A fresh access token, or null with the reason recorded.
  async function accessToken(provider) {
    const p = PROVIDERS[provider];
    if (!p || !configured(provider)) return null;
    const cached = cache.get(provider);
    if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > now()) return cached.accessToken;
    const record = store.read(provider);
    if (!record) return null;
    let reply;
    try { reply = await request(p.token, { form: tokenForm(p, { grant_type: 'refresh_token', refresh_token: record.refreshToken, ...(provider === 'outlook' ? { scope: p.scope } : {}) }) }); }
    catch { return null; } // offline: try again next time, keep the sign-in
    const json = reply && reply.json;
    if (reply && reply.status === 200 && json && typeof json.access_token === 'string') {
      cache.set(provider, { accessToken: json.access_token, expiresAt: now() + Math.max(60, Number(json.expires_in) || 3600) * 1000 });
      // Microsoft rotates refresh tokens; keep the newest.
      if (typeof json.refresh_token === 'string' && json.refresh_token && json.refresh_token !== record.refreshToken) {
        try { store.write(provider, { ...record, refreshToken: json.refresh_token }); } catch { /* keep using the old one */ }
      }
      return json.access_token;
    }
    if (reply && reply.status >= 400 && reply.status < 500 && json && json.error === 'invalid_grant') {
      store.remove(provider);
      cache.delete(provider);
      problems.set(provider, 'expired');
    }
    return null;
  }

  async function signOut(provider) {
    const p = PROVIDERS[provider];
    if (!p) return { success: false, code: 'UNKNOWN_PROVIDER' };
    const record = store.read(provider);
    if (inFlight.has(provider)) inFlight.get(provider).close();
    cache.delete(provider);
    store.remove(provider);
    problems.delete(provider);
    let revoked = false;
    if (record && p.revoke) {
      try { const r = await request(p.revoke, { form: { token: record.refreshToken } }); revoked = Boolean(r && r.status === 200); } catch { revoked = false; }
    }
    return { success: true, code: 'OK', revoked, status: status(provider) };
  }

  return {
    status,
    signIn,
    signOut,
    accessToken,
    isSignedIn: provider => configured(provider) && Boolean(store.read(provider)),
    cancel: provider => { if (inFlight.has(provider)) inFlight.get(provider).close(); }
  };
}

module.exports = {
  PROVIDERS,
  SIGN_IN_TIMEOUT_MS,
  createSignIn,
  createTokenStore,
  cleanClients,
  pkcePair,
  emailFromIdToken,
  listenLoopback,
  base64url
};
