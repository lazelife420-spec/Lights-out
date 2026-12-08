'use strict';

// Calendar sign-in (calendarSignIn.js): the whole OAuth PKCE + loopback flow
// against a fake provider. The "browser" is a function that follows the
// authorize URL the way Google or Microsoft would: it calls the loopback
// redirect with a code and the state. Never a real account.

const assert = require('node:assert/strict');
const test = require('node:test');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const S = require('../calendarSignIn');
const calProviders = require('../calendarProviders');

const CLIENTS = S.cleanClients({
  google: { clientId: 'synthetic-google-client.apps.googleusercontent.com', clientSecret: 'synthetic-desktop-secret' },
  outlook: { clientId: '00000000-1111-2222-3333-444444444444' }
});

// Encrypts by XOR so the file never holds the token in plaintext.
const fakeKeychain = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: text => Buffer.from(Buffer.from(text, 'utf8').map(b => b ^ 0x5a)),
  decryptString: buf => Buffer.from(buf.map(b => b ^ 0x5a)).toString('utf8')
});

function tmpStore(available = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-signin-'));
  const file = path.join(dir, 'calendar-sign-in.json');
  return { file, store: S.createTokenStore({ filePath: () => file, safeStorage: fakeKeychain(available) }) };
}

function idToken(email) {
  const part = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${part({ alg: 'none' })}.${part({ email })}.sig`;
}

function browserGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); }).on('error', reject);
  });
}

// A fake provider: remembers the code challenge, checks the verifier.
function fakeProvider({ denied = false, wrongState = false, refreshReply = null } = {}) {
  const seen = { authorize: null, token: [], revoked: [] };
  let challenge = null;
  const openExternal = async url => {
    const u = new URL(url);
    seen.authorize = u;
    challenge = u.searchParams.get('code_challenge');
    const back = new URL(u.searchParams.get('redirect_uri').replace('localhost', '127.0.0.1'));
    back.searchParams.set('state', wrongState ? 'forged' : u.searchParams.get('state'));
    if (denied) back.searchParams.set('error', 'access_denied');
    else back.searchParams.set('code', 'auth-code-1');
    setTimeout(() => { void browserGet(back.toString()).catch(() => {}); if (wrongState) setTimeout(() => {}, 0); }, 5);
  };
  const request = async (url, { form }) => {
    if (url.endsWith('/revoke')) { seen.revoked.push(form.token); return { status: 200, json: {} }; }
    seen.token.push({ url, form });
    if (form.grant_type === 'authorization_code') {
      const ok = form.code === 'auth-code-1'
        && crypto.createHash('sha256').update(form.code_verifier).digest('base64url') === challenge;
      return ok
        ? { status: 200, json: { access_token: 'access-1', expires_in: 3600, refresh_token: 'refresh-1', id_token: idToken('owner@example.com') } }
        : { status: 400, json: { error: 'invalid_grant' } };
    }
    if (form.grant_type === 'refresh_token') return refreshReply || { status: 200, json: { access_token: 'access-2', expires_in: 3600 } };
    return { status: 400, json: { error: 'unsupported_grant_type' } };
  };
  return { seen, openExternal, request };
}

test('Google: PKCE S256, state, loopback 127.0.0.1, offline access, read-only scope', async () => {
  const { file, store } = tmpStore();
  const provider = fakeProvider();
  let clock = 1_000_000;
  const signIn = S.createSignIn({ clients: CLIENTS, store, openExternal: provider.openExternal, request: provider.request, now: () => clock });
  const result = await signIn.signIn('google');
  assert.equal(result.success, true, JSON.stringify(result));
  const auth = provider.seen.authorize;
  assert.equal(auth.origin + auth.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(auth.searchParams.get('access_type'), 'offline');
  assert.match(auth.searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.match(auth.searchParams.get('scope'), /calendar\.events\.readonly/);
  assert.doesNotMatch(auth.searchParams.get('scope'), /auth\/calendar(\s|$)/, 'never the read-write scope');
  assert.equal(provider.seen.token[0].form.client_secret, 'synthetic-desktop-secret');
  assert.equal(result.status.account, 'owner@example.com');
  // The token file never holds the refresh token in plaintext.
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /refresh-1/);
  assert.equal(await signIn.accessToken('google'), 'access-1', 'cached until it expires');
  clock += 3600 * 1000;
  assert.equal(await signIn.accessToken('google'), 'access-2', 'refreshed a minute before expiry');
  const out = await signIn.signOut('google');
  assert.equal(out.revoked, true);
  assert.deepEqual(provider.seen.revoked, ['refresh-1']);
  assert.equal(signIn.status('google').signedIn, false);
});

test('Outlook: public client (no secret), localhost redirect, offline_access, rotated refresh token kept', async () => {
  const { store } = tmpStore();
  const provider = fakeProvider({ refreshReply: { status: 200, json: { access_token: 'access-2', expires_in: 3600, refresh_token: 'refresh-2' } } });
  let clock = 0;
  const signIn = S.createSignIn({ clients: CLIENTS, store, openExternal: provider.openExternal, request: provider.request, now: () => clock });
  assert.equal((await signIn.signIn('outlook')).success, true);
  const auth = provider.seen.authorize;
  assert.equal(auth.hostname, 'login.microsoftonline.com');
  assert.match(auth.searchParams.get('redirect_uri'), /^http:\/\/localhost:\d+\/$/);
  assert.match(auth.searchParams.get('scope'), /offline_access/);
  assert.match(auth.searchParams.get('scope'), /Calendars\.Read/);
  assert.equal(provider.seen.token[0].form.client_secret, undefined);
  clock += 2 * 3600 * 1000;
  assert.equal(await signIn.accessToken('outlook'), 'access-2');
  assert.equal(store.read('outlook').refreshToken, 'refresh-2');
});

test('a revoked sign-in is removed and asks to sign in again', async () => {
  const { store } = tmpStore();
  const provider = fakeProvider({ refreshReply: { status: 400, json: { error: 'invalid_grant' } } });
  let clock = 0;
  const signIn = S.createSignIn({ clients: CLIENTS, store, openExternal: provider.openExternal, request: provider.request, now: () => clock });
  await signIn.signIn('google');
  clock += 2 * 3600 * 1000;
  assert.equal(await signIn.accessToken('google'), null);
  const st = signIn.status('google');
  assert.equal(st.signedIn, false);
  assert.equal(st.needsSignIn, true);
});

test('offline refresh keeps the sign-in', async () => {
  const { store } = tmpStore();
  const provider = fakeProvider();
  let clock = 0;
  const signIn = S.createSignIn({ clients: CLIENTS, store, openExternal: provider.openExternal,
    request: async (url, opts) => (opts.form.grant_type === 'refresh_token' ? Promise.reject(new Error('offline')) : provider.request(url, opts)), now: () => clock });
  await signIn.signIn('google');
  clock += 2 * 3600 * 1000;
  assert.equal(await signIn.accessToken('google'), null);
  assert.equal(signIn.status('google').signedIn, true);
});

test('a denied consent or a forged state saves nothing', async () => {
  const denied = tmpStore();
  const p1 = fakeProvider({ denied: true });
  const r1 = await S.createSignIn({ clients: CLIENTS, store: denied.store, openExternal: p1.openExternal, request: p1.request }).signIn('google');
  assert.equal(r1.success, false);
  assert.equal(r1.code, 'DENIED');
  assert.equal(denied.store.read('google'), null);

  const forged = tmpStore();
  const p2 = fakeProvider({ wrongState: true });
  const listen = opts => S.listenLoopback({ ...opts, timeoutMs: 300 });
  const r2 = await S.createSignIn({ clients: CLIENTS, store: forged.store, openExternal: p2.openExternal, request: p2.request, listen }).signIn('google');
  assert.equal(r2.success, false);
  assert.equal(p2.seen.token.length, 0, 'a forged state never reaches the token endpoint');
  assert.equal(forged.store.read('google'), null);
});

test('no client IDs, or no protected storage: sign-in refuses and opens nothing', async () => {
  let opened = false;
  const open = async () => { opened = true; };
  const noClients = S.createSignIn({ clients: {}, store: tmpStore().store, openExternal: open });
  assert.equal((await noClients.signIn('google')).code, 'NOT_SET_UP');
  assert.equal(noClients.status('outlook').configured, false);
  const noKeychain = S.createSignIn({ clients: CLIENTS, store: tmpStore(false).store, openExternal: open });
  assert.equal((await noKeychain.signIn('google')).code, 'NO_KEYCHAIN');
  assert.equal(opened, false);
});

test('client files: only well-formed IDs are used; the shipped file is empty', () => {
  assert.deepEqual(S.cleanClients({ google: { clientId: 'x', clientSecret: '' }, outlook: { clientId: 'bad id with spaces' } }), {});
  assert.deepEqual(S.cleanClients({ google: { clientId: 'abc123.apps.googleusercontent.com' } }), { google: { clientId: 'abc123.apps.googleusercontent.com' } }, 'the secret is optional');
  const shipped = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'oauth-clients.json'), 'utf8'));
  assert.deepEqual(S.cleanClients(shipped), {}, 'no client ID is committed until the owner registers one');
});

test('calendar fetch uses the sign-in before an API key, and reports an expired one', async () => {
  const signIn = { isSignedIn: id => id === 'google', accessToken: async () => null };
  const events = await calProviders.fetchAllEvents({ builtin: { enabled: false }, google: { apiKey: 'k', calendarId: 'c' } }, new Date(), 1, { recordStatus: true, signIn });
  assert.deepEqual(events, []);
  assert.equal(calProviders.getLastFetchStatus().google.reason, 'http-401');
});
