# Lights Out engineering audit, 2026-12-08

Scope: `main` at `d891323` (v11.6.0 plus the Android rename), desktop app in `electron/` and the Android app in `companion-android/`, plus a short look at draft PR 49. Read-only: nothing was changed or pushed.

Follow-up (same day): M1, M3, M4, M5 and L3 are fixed in the change that
adds this file; M2 has a written proposal in
[PAIRING_TOKEN_PROPOSAL_2026-12-08.md](PAIRING_TOKEN_PROPOSAL_2026-12-08.md).
The rest are open or wait on owner decisions.

Second follow-up (same day): M2 and L1 are implemented as described in the
"As built" section of the pairing proposal (separate derived keys, challenge
login for phones, one-time short codes with per-address waits, signed family
commands).

Baseline: the requested `review/ENGINEERING-AUDIT-20261127.md` does not exist on `main` or any pushed branch. The most recent audit in the repo is `docs/audit/PRODUCTION_AUDIT_2026-11-25.md` (v11.3.0), so that is the baseline used here.

## Checks run on main

| Check | Result |
| --- | --- |
| `eslint .` | Clean |
| `node --check` on every tracked `.js` | Clean |
| Unit tests (`node --test`) | 2,105 pass, 1 fail, 22 skipped (Windows-only PowerShell/DPAPI/NSIS tests) |
| Smoke (`scripts/smoke.js`) | 384 pass, 0 fail |
| `npm audit --omit=dev` (shipped deps) | 0 advisories |
| `npm audit` (incl. dev deps) | 1 critical, 1 high, 1 low (all dev/build-time, see L3) |
| GitHub CI on `d891323` | Lint & Smoke, Android, Package (Windows) all green |

No High or Critical issues found in shipped code.

## Medium

### M1. The "known" daylight-saving test failure is a real time bomb, not a container quirk
`electron/test/ux-clock.test.js:6` pins `TZ=America/Vancouver` and `:80-85` expect Vancouver to fall back to PST on 2026-11-01. Current tz data (2026e, in Node 24's ICU here) has British Columbia on permanent UTC-7, so the clock stays at PDT and the test gets "2:10 AM" instead of "1:10 AM PST". It fails on any machine with current tz data, not only in cloud containers. CI is green today only because CI's Node still ships older tz data; the next Node/ICU bump in CI turns Lint & Smoke and Package (Windows) red and blocks a release. The app code (`renderer-utils.js:179-192`) is fine.
Fix: switch the fixture to `America/Los_Angeles` (still falls back; verified 1:10 AM, offset 480).

### M2. One pairing token does three jobs, in cleartext on the LAN
The same 192-bit `rc.token` is:
- the phone's WebSocket credential, sent as a URL query (`?t=`) over plain HTTP (`main.js:2782`, `companion.js:76-81`);
- the source of the 6-character short code, which is just its first 6 hex characters (`main.js:2790`, `companion.js:102-105`);
- the family command server's token, also plain HTTP, with no replay protection or failed-attempt counter (`main.js:2932`, `family.js:243-283`).
Anyone who captures one request on the same Wi-Fi (shared/guest networks, or a phone browser history that keeps the `?t=` URL) holds lasting start/cancel/shutdown control until the owner regenerates the code. Remote commands are allowlisted and never force a shutdown (`remoteControl.js:35-61`), which limits the damage. This was a deliberate design trade-off; it is listed so it stays a conscious one.
Fix options: derive separate per-purpose secrets (HMAC of the master token), stop exposing a token prefix as the short code, rotate the token on a schedule or after pairing, add a failure counter to the family server.

### M3. Electron is behind on patches and its major version is near end of support
`electron/package.json:217` locks Electron 43.8.4. 43.9.1 shipped 2026-12-04 (Chromium security fixes ride on patch releases). Electron supports the latest three majors (45, 44, 43 today), so 43 drops out of support when Electron 46 ships.
Fix: bump to 43.9.1 now; plan the move to 45 (the owner's own Claude desktop already runs 45.6.1).

### M4. Autopilot fires from one long timer with no re-arm on wake or clock change
`electron/autopilot.js:131-167` computes the delay once and sets a single `setTimeout` up to 24 h ahead. Nothing in the repo listens for `powerMonitor` `resume`, or for system time/zone changes. If the PC sleeps, the clock is corrected, or the time zone changes, the start can land at the wrong wall-clock time; the 5-minute lateness guard (`autopilot.js:27`) then records it as missed rather than starting. Repeat rules are safe because they poll every 60 s (`main.js:4926`).
Fix: re-arm on `powerMonitor` `resume` / `unlock-screen`, or check the target from the existing 60 s schedule tick.

### M5. Android version numbers have not moved since 11.2.0
`companion-android/app/build.gradle:45-46` is `versionCode 4`, `versionName '11.2.0'`, while Android-visible changes keep landing (the Timer rename in `d891323`, PR 49's icon). Any APK built for release from this tree has the same versionCode as the last one and will not install as an update.
Fix: bump both as part of the next Android release, ideally checked in CI.

## Low

### L1. Anyone on the LAN can lock short-code pairing until restart
The short-code failure counter is global, not per client, and only resets on server restart (`companion.js:63,107-118,716-726`). Five bad POSTs from any device lock code pairing for everyone. A request with no `Origin` header counts as same-origin (`companion.js:87-89`), so non-browser clients pass that check. QR pairing still works.
Fix: time-based unlock (e.g. 60 s backoff) or per-IP counting.

### L2. Updates are integrity-checked but not authenticity-checked; installer is unsigned
The updater checks the download's SHA-256 against the digest in the same GitHub release metadata (`updater.js:164-253`, `updaterPolicy.js:172-194`), so it proves the file arrived intact, not who built it. The installer has no Authenticode signature (`CHANGELOG.md:936`), so SmartScreen warns. The app only reveals the file, never runs it (`main.js:3390-3391`). Owner decision: buy a code-signing certificate.

### L3. Dev/build dependency advisories
`cross-spawn` 7.0.6 (critical, Windows command injection; via eslint and `rcedit`, which runs at build time), `ws` 8.22.0 (high, DoS), `minimatch` (low). None ship in the app. `npm audit fix` has fixes for all three.

### L4. Items carried over from the 2026-11-25 audit that are still open
- Wi-Fi Guard blocking is still enabled (`main.js:50` `blockingAllowed: true`) and still only unit-tested; the audit asked the owner to keep it experimental or switch it off until tested on real hardware. No decision is recorded.
- The suspend helper is still compiled without `/deterministic` (`CHANGELOG.md:528`), so installer hashes are not reproducible.
- Downgrade to v11.2.0 still cannot decrypt newer credentials.

### L5. Android copy and build leftovers
- The foreground-service description says "bedtime timers" (`AndroidManifest.xml`, `PROPERTY_SPECIAL_USE_FGS_SUBTYPE`); the finish notification says "Lights out. Stars up." with a moon icon (`PhoneTimerStore.kt:86-90`). Both go against the product naming rule.
- Release build has `minifyEnabled false` (`build.gradle:72`): bigger APK, no shrinking.

### L6. Test coverage gaps
- Android: no tests for `PhoneTimerReceiver` re-arm after boot/time change, `PhoneTimerService`, `LightNotificationService`, `SubnetScanner` or `MainActivity`; no instrumented tests at all. Doze/OEM behaviour and direct-boot remain device-only (also deferred in the last audit).
- Desktop: no test covers Autopilot across sleep or clock change (M4). The 22 Windows-only tests run only in the Windows CI job, which is fine as long as that job stays required.

## Checked and found sound
- Renderer: CSP `script-src 'self'` with no inline script (`index.html:6`); every `innerHTML` with user or calendar data goes through `escapeHtml`; navigation and `window.open` locked to the app page (`main.js:473-495`); widget preload exposes only `close-widget`.
- Power: dispatcher maps a fixed action set to fixed `shutdown.exe`/`rundll32` arguments (`powerActionDispatcher.js:8-14`); remote commands are allowlisted and bounded and never force.
- PowerShell: interpolated values are validated or single-quote-escaped (`alarm.js`, `wifiGuard.js`, `main.js:1915-1945`); runs are time- and output-bounded (`main.js:2997-3040`).
- Credentials: DPAPI via `safeStorage`; exports redacted.
- Android WebView: file/content access off, asset-loader origin only, message listener locked to the asset origin and main frame; debugging only in debug builds; `allowBackup=false`.
- CI: actions pinned by SHA, shipped deps audited, publish only on a tag that matches the package version, artifacts re-hashed before publish.

Fixed items in the 2026-11-25 audit were not re-traced one by one; their regression tests (`production-audit-regressions.test.js` and others) are in the suite and pass.

## Draft PR 49 (UI polish), short look
CI: Lint & Smoke and Android pass; Package (Windows) was still running. Diff is 10 files, +180/-34, almost all copy, icons and CSS appended at the end of `styles.css`. Points:
1. `renderer-receipts.js:745` shortens weekdays with `toLocaleDateString(..., {weekday:'short'}).slice(0, 2)`. Fine in English, but some locales share the first two letters (Hungarian Szerda/Szombat both become "Sz"). Low; acceptable if the app is English-only.
2. It changes the Android bundled page (`assets/phone/index.html`) without a version bump (see M5). Fine for a draft; matters at Android release time.
3. "Wind-Down" is gone from the UI; it remains in code comments and in the "Movie Wind-Down" mode name, which is a mode title, not a section name.
4. Nothing risky to behaviour: the only logic change hides the header Save button when there are no modes (`renderer-profiles.js:231-234`).
Verdict: fine to merge once the Windows job is green.

## Suggested order
1. M1 (one-line test fixture fix, prevents a surprise red release).
2. M3 Electron 43.9.1 bump, L3 `npm audit fix`.
3. M4 Autopilot re-arm on resume.
4. M5 at the next Android release.
5. Owner decisions: M2 token design, L2 code signing, L4 Wi-Fi Guard blocking.
