# Proposal: separate the pairing secrets (2026-12-08)

Status: implemented on 2026-12-08 (see "As built" at the end). Finding M2 in
[ENGINEERING_AUDIT_2026-12-08.md](ENGINEERING_AUDIT_2026-12-08.md).

## Today

One 192-bit token (`remoteControl.generateToken()`, saved as the remote-control
`token`) is used three ways:

| Use | Where | How it travels |
| --- | --- | --- |
| Phone link credential | `main.js` companion URL `?t=<token>`; `companion.js` `/pair-check`, WebSocket upgrade | Plain HTTP query string on the LAN |
| Short pairing code | `main.js` `shortCode: rc.token.slice(0, 6)`; `companion.js` `/pair-short` returns the full token | Shown on screen; code typed on the phone |
| Family command server | `main.js` `family.start({ token: rc.token })`; `family.js` `/command` | Plain HTTP header or JSON body on the LAN |

Consequences: anyone who captures one request on the same network (guest or
shared Wi-Fi), or reads a phone's browser history, holds lasting start, pause
and cancel control (and shutdown via start) until the owner regenerates the
code. The short code reveals 24 bits of the long-term token. The family
server counts no failures. Remote commands are allowlisted and never force a
shutdown, which limits the damage.

## Proposal

1. **Keep one master secret, never sent.** Store the 192-bit token as today,
   but derive purpose keys from it with HMAC-SHA256:
   `phoneKey = HMAC(master, "lo-phone-v1")`,
   `familyKey = HMAC(master, "lo-family-v1")`. Regenerating the master
   regenerates both.
2. **Short code is its own random value.** Generate a separate 6-character
   code with a short life (10 minutes or one successful pairing). `/pair-short`
   exchanges it for `phoneKey`. Never derive it from a long-term secret.
3. **Phone proves the key instead of sending it.** On WebSocket upgrade the
   desktop sends a random nonce; the phone answers `HMAC(phoneKey, nonce)`.
   The key no longer appears in URLs, so it is not in history, and a captured
   handshake cannot be replayed. The QR code still carries the key once, at
   pairing.
4. **Family commands are signed and fresh.** Each `/command` carries a
   timestamp and nonce and `HMAC(familyKey, body)`. The server refuses
   anything older than 60 seconds or a repeated nonce, and counts failures
   the same way the companion does.
5. **Fix the short-code lockout.** Replace the global "5 failures until
   restart" with a per-address backoff that clears itself, so one device on
   the network cannot lock pairing for everyone (audit L1).

## Compatibility and rollout

- Existing paired phones hold the raw token. Accept it for one release behind
  a "legacy pairing" flag, show "Re-pair this phone" in Phone Companion, then
  drop it.
- `companion.html` (served by the desktop) and the Android `MainActivity`
  page both need the challenge response; both are in this repo, so they ship
  together with the desktop.
- Protocol version bump for the companion hello (`protocol: 4`), so an old
  phone gets a clear "update the PC or re-pair" message instead of a silent
  failure.

## Why not TLS

A self-signed certificate on the LAN would make every phone browser show a
warning, and the PWA would lose "Add to Home Screen". The signed challenge
gives replay protection and keeps the secret off the wire without that cost.
The Secured Device Handoff work (`docs/SECURED_DEVICE_PAIRING_V1.md`) already
uses mutual TLS with pinned certificates for routine handoff and could replace
this later.

## Effort

About two days including tests: HMAC helpers and key derivation, upgrade
challenge in `companion.js` and both phone pages, family signing, legacy
acceptance window, and regression tests for replay, expiry and lockout.

## As built (2026-12-08)

Where the build differs from the proposal, and why:

- **Purpose keys** as proposed: `phoneKey = HMAC(master, "lo-phone-v1")`,
  `familyKey = HMAC(master, "lo-family-v1")` (`remoteControl.js`). Keys are
  lowercase hex; HMAC keys are their UTF-8 bytes so the phone page can compute
  the same values.
- **Challenge**: after the WebSocket upgrade the PC sends
  `{ type: "challenge", nonce }` (256-bit). The phone answers
  `{ type: "auth", proof: HMAC(phoneKey, "lo-phone-auth-v1|" + nonce) }`.
  A wrong answer, or any other frame first, closes with 1008 (the page shows
  "Pairing expired"). No answer in 10 s closes with 4000 (the page retries).
  Hello, state and commands start only after a correct answer.
- **No WebCrypto over LAN HTTP**: `crypto.subtle` exists only in secure
  contexts, so `companion.html` carries a small HMAC-SHA256 in plain JS. A
  unit test checks it against Node's crypto.
- **Key in the fragment**: the QR and link are
  `http://IP:PORT/?host=IP%3APORT#k=<phoneKey>`. A fragment is never sent in
  an HTTP request, so the key does not cross the network even at pairing by
  QR. Only the short-code exchange returns the key over HTTP, once.
- **Compatibility without a server-side legacy flag**: the page is always
  served by the desktop, so an existing phone gets the new page on its next
  load. That page turns the old saved token (or an old `?t=` link) into the
  phone key locally, stores the key and deletes the token. The server never
  accepts the raw token. A request that still carries `?t=` sets
  `legacyLinkSeen`, and Phone Companion asks the owner to update that phone
  or press Regenerate.
- **Hello stays `protocol: 3`**: the command protocol did not change, and old
  pages never talk to a new desktop, so the bump to 4 was not needed. The
  hello adds the capability `challenge-auth`.
- **Short code**: random, 6 hex characters, 10 minutes, one pairing, replaced
  after 10 wrong guesses across all addresses. Per-address wait after 3 wrong
  guesses: 30 s, doubling, at most 5 minutes, forgotten after 15 minutes.
- **Family**: headers `x-lightsout-timestamp`, `x-lightsout-nonce`,
  `x-lightsout-signature` over `"lo-family-cmd-v1\n" + ts + "\n" + nonce +
  "\n" + body`. 60 s skew, nonce cache, 5 failures in 10 minutes make that
  address wait 60 s. Outbound family commands are still refused locally
  (`PAIRING_REQUIRED`) because PC-to-PC pairing does not exist yet.

Limits that remain: without TLS, an attacker who can actively intercept LAN
traffic can still take over a session after a phone logs in, and the short-code
exchange returns the key over plain HTTP once. Passive capture and replay no
longer give control.
