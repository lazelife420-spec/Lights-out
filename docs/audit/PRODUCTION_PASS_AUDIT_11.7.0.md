# Production pass audit: v11.7.0 release candidate (2026-12-08)

Scope: `main` at `4a096bf` (PR 61 "Ship v11.7.0" plus PR 68), against the
v11.6.0 tag: 200 files, +13.6k/-0.9k lines. Store signing, picture
sanitizing and calendar OAuth are not in this release (draft PRs 63 and 66);
they got a separate security read, below.

## Checks run

| Check | Result |
| --- | --- |
| eslint, `node --check` on every tracked JS file | Clean |
| Unit tests | 2,265 pass, 0 fail, 23 skipped (Windows-only) |
| Smoke | 399 pass |
| `npm audit` (all deps) | 0 advisories |
| Real browser (Chromium) against the 11.7.0 phone server | Passed: phone paired on 11.6.0 (old token in storage) migrates and logs in; old `?t=` link migrates; fresh `#k=` link logs in; wrong key gets the re-pair screen |
| Short-code pairing over HTTP | Passed: code works once, reuse refused, cross-origin refused, per-address backoff after 3 wrong codes |
| Packaged file list | Every file `main.js`, `index.html` and the runtime modules load is in `package.json` `build.files` |
| Reproducible build workflow | Green on the PR 61 head; runs again on the tag |
| Release notes vs code | Checked: house mode presets and limit of 8, sunset offsets up to 3 h, Still here? and weekly recap off by default, 24 phone faces, lock-screen actions, Android 11.7.0 / versionCode 6, power action held until Wi-Fi restore is confirmed, short codes single use and 10 minutes |

No Critical or High issue found in the release candidate.

## Findings

### Medium

**M1. Release key not pinned yet (tag gate, owner).**
`electron/release-signing/allowed_signers` holds only comments, so no
release can carry a checkable owner signature yet, while the release notes
and `docs/VERIFYING_A_RELEASE.md` describe one. The owner hardware check
already lists "make your release key and pin it" as step 1 after the
hardware pass. Do it before the tag, or the "owner signature" check has
nothing to check.

**M2. Pricing copy promises more than the plan (owner decision).**
`docs/index.html` ("Will Lights Out stay free?"), `docs/LANDING.md:18`,
`docs/SALES_COPY.md:37` and `README.md:49` say nothing free today becomes
paid, while the same pages name whole-house Modes, the proof timeline,
Wi-Fi off-times by device and sunset rules (all free in v11.7.0) as Pro
features later. `docs/PRICING.md` squares it with free founder keys for
v11.7.0 users, but the public pages do not say that, and a new user after
Pro opens would lose them. Pick one: keep those four free forever, or say
plainly on the public pages that they are a free preview in v11.7.0 and
that existing users get a founder key. Not changed here.

### Low (fixed in this change)

**L1. The unit test command also ran fixtures and helpers as tests.**
`npm test` was `node --test` with no pattern, which runs every `.js`/`.cjs`
under `test/`, including `test/fixtures/v11.5.2/*.js` and `test/helpers/*`.
In a checkout where Electron is not yet provisioned, the old `settings.js`
fixture calls `require('electron')`, and parallel test processes race the
lazy Electron download (`EEXIST`), failing the run for a reason unrelated
to the code. Now `node --test "test/**/*.test.js"`: the same 2,288 real
tests, minus the 8 non-test files.

**L2. Release notes overstated the old-link behaviour.**
They said an old pairing link "shows an update or re-pair notice". In fact
the old link and an older Android app keep working (the page migrates
itself) and the notice appears in Phone Companion settings on the PC.
Reworded.

### Low (noted, not changed)

- The "old pairing link seen" notice clears only when the companion
  restarts or the code is regenerated, which is what the notice asks for.
- The license check (`electron/license.js`) is not wired into the app and
  `license/public-keys.json` is empty, which matches the CHANGELOG ("not yet
  wired"). It accepts any pinned key type; pin only Ed25519 keys.

## Draft PRs (not in v11.7.0)

**PR 63, Studio Store.**
- Medium: `storeService.js` `sanitizePictures()` returns the original,
  un-re-encoded face when the re-encoded one fails validation
  (`return result.ok ? result.face : face`). It should drop the pictures
  (or refuse the face), never fall back to the raw input.
- Medium: pictures are capped by bytes but not by pixel size before
  `nativeImage.createFromDataURL` decodes them in the main process. A small
  PNG can declare a huge canvas; read the width and height from the PNG/JPEG/
  WebP header and refuse anything over, say, 4096 px before decoding.
- Note: a share's signature is checked against the key inside the share, so
  it proves the file was not changed since its maker signed it, not who the
  maker is. Say so in the UI ("signed by key ab12…", not "verified").

**PR 66, calendar sign-in and router blocks.** OAuth uses authorization
code with PKCE (S256), a random state, a one-shot loopback listener and a
refresh token sealed with safeStorage. No issues found in the parts read.
Router drivers speak plain HTTP to a private-LAN router address, as the
v11.6.0 drivers do; that stays a known limit until tested on real routers.
