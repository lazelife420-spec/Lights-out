# Lights Out v11.5.1 release qualification

Status: **published** 2026-12-05T18:31:38Z (see Published).

## Published

- Annotated tag `v11.5.1` on `833992a`, pushed at the owner's instruction on
  2026-12-05. Release run `47553217123`: all jobs green (Lint & Smoke, Android
  debug qualification, Package (Windows), Publish verified release). Not a
  draft or pre-release, and marked latest. The `main` push run `47553206132`
  was green too (publish skipped, as it is for branch pushes).
- CI-built assets (these are the release; the Sandbox builds below were
  pre-tag checks of the same commit, so their bytes differ):
  - `Lights-Out-Setup-v11.5.1.exe` (110,654,598 bytes)
    `0795ea86406bd2a048caeae01fc9dfccbfa935ebb164e69d2bd27d8abb17777a`
  - `Lights-Out-Portable-v11.5.1-win-x64.zip` (154,628,166 bytes)
    `33393af260b5421a31a52a830aee109e6b4b62260270fc658e4faddedf1f6176`
  - Both match the published `SHA256SUMS.txt` and GitHub's own asset digests.
- `BUILD-MANIFEST.json`: `sourceCommit` `833992a`, no tracked or uncommitted
  source changes, Electron 43.8.4, package lock
  `eab9633cc2bd3d60b2af3bdf05f659799eac89b9846e56fcf503e51d6c7d0783`.
- `WINDOWS-VERIFICATION.json`: passed. 1,423 installer files matched and 1,423
  portable entries; the QA install was uninstalled; the production
  registration was untouched; 60 settings layout checks.
- Proof Foundry record (what installed apps check for updates): refreshed to
  v11.5.1 on 2026-12-05.
  - The CI-built files were uploaded to
    `https://downloads.theprooffoundry.com/lights-out/v11.5.1/` and re-checked
    against `SHA256SUMS.txt` after upload.
  - The website was deployed from `proof-foundry-site` commit `d310f23`
    (branch `release/lights-out-v11.5.1`) through its stage and production
    gates. All 378 served files matched the qualified build; the six other
    products kept production's release facts.
  - `https://theprooffoundry.com/truth/products/lights-out.json` now names
    v11.5.1. The updater policies shipped in v11.2.0, v11.3.4 and v11.5.0
    offer it; v11.5.1 is not offered to itself.

## After publication: upgrade from an installed v11.5.0 (2026-12-05)

Both upgrade paths were run in Windows Sandbox with networking on, from the
published v11.5.0 Setup (installed silently per user). Each run used the live
Proof Foundry record and the download mirror. All steps passed. The evidence
is in the local folder `review/UPDATE-PATH-11.5.1-20261205/`, which is not
tracked: `README.md`, `out/report.json`, screenshots and `SHA256SUMS`.

- **In-app update.** v11.5.0's launch check found v11.5.1. About ›
  Download verified ZIP saved the exact release ZIP (`33393af2…`,
  154,628,166 bytes) in 6.1 s. The copy extracted to its own folder started as
  v11.5.1 with the earlier settings, no timer, and "You're on the latest
  version".
- **Installer upgrade.** The v11.5.1 Setup `/S` over the v11.5.0 install
  exited 0. The install, shortcuts, Add/Remove Programs and Run at login all
  name v11.5.1. The app started as v11.5.1 with the earlier settings and Run at
  login still on.

Findings (fixed in source after v11.5.1, not in the published build):

- The download had a fixed 120-second limit for the whole transfer. In
  Electron that limit also cuts off a body still arriving, so the update could
  not download below about 10 Mbit/s. The download is now bounded by a 60 s
  no-data limit and a 2 h backstop.
- The footer update badge did not appear after the launch check, because the
  check finished before the window listened. The window now also reads the
  known result.

Open (not changed): after the in-app update, an installed copy keeps
launching v11.5.0. The Start menu, desktop shortcut, Run at login and
Add/Remove Programs still point at the old install, and the extracted v11.5.1
shows Run at login as off. The installer path does not have this problem.

## Scope

On top of the published v11.5.0 (`eb002ac`):

- `864765d`: Tonight's plan card names the next automatic run (Autopilot or
  an armed Schedule rule), its ending and Test Mode.
- `69239cf`: the idle analog dial is centred in the ring; Tonight warns before
  Start when the selected Sleep or Hibernate ending is unavailable.
- `09b36db`, `6c5b05d`: bounded timer inputs, quarantine of corrupt settings
  JSON, guarded First Light cleanup, surfaced import write failures; QA flags
  only work in QA-stamped builds, and the Electron production fuses are set.
- `e660e16`, `d7ff622`: Night Light changes are confirmed before Lights Out
  takes restore ownership, and the prior setting is restored byte for byte.
- `120334c`: BOM-free `.qa-build.json` under Windows PowerShell 5.1.
- `2297d62`, `ffc37ef`: backup import preview with ID-collision warnings, and
  an exact rollback to the pre-import settings if saving fails.
- `c30ac37`, `c5e8d98`: Phone Companion pairing with the six-character code,
  rate-limited, with malformed requests rejected.
- `833992a`: the release commit (version 11.5.1 in package metadata, the app's
  version labels, README.txt, AGENTS.md, the site page, the changelog and the
  release notes) plus the desktop UX gate's Power & Safety hit-test fix.

Android: no source change since v11.5.0.

## Evidence on `833992a` (before the tag)

The evidence below was produced on 2026-12-02 and is kept in the local
qualification folder `Projects\Qualification\Lights-Out\Lights-Out-v11.5.1-833992a\`
(outside this repo): `qualification-report.md`, `source-profiles.json` and the
two guest report captures.

- **Reality Gate source profiles** (Codex Headless Live Wire principal, grant
  `5125d70a-fe02-4b3b-ac0c-5ec76ca89bb2`, run-only, no editable files). Each
  profile ran once at the pinned commit, tree, Node binary, package lock and
  test-input hashes (`source-profiles.json`
  `5d8cd269dc2fde81623635bec1486dc9a2e7ff8a4791e0c792940d27fb49793c`).
  All 207 checks passed, exit code 0, finalized receipts:

  | Profile | Checks | Receipt |
  |---|---:|---|
  | `power-action-lock-parity` | 17/17 | `acfa6595-330b-4142-94c1-1e5b453193e6` |
  | `tonight-plan` | 79/79 | `07507ff4-b634-41a0-bd08-96b76f4a2c80` |
  | `suspend-capability` | 22/22 | `0bc8ed56-a547-4bef-af13-2ce42b4bbd78` |
  | `wind-down-ownership` | 10/10 | `4fa4e927-b44b-4904-923e-d32ebef00a02` |
  | `settings-import-recovery` | 9/9 | `27e582a2-5f9a-4ee7-8508-68ee26bace81` |
  | `qa-runtime-contract` | 29/29 | `962c71fc-5b04-47d0-a751-f4a63b1ef1c7` |
  | `companion-unit` | 36/36 | `23e385d7-1c3a-4774-8e9e-b24057102bd8` |
  | `docs-version-sync` | 5/5 | `6245b5d8-9f34-47ff-b018-346ced611094` |

  Receipt signatures were not independently HMAC-verified.
- **Offline Windows Sandbox, QA lane** (no network, no host profile): offline
  dependency install, native packaging, staged fuse verification,
  `packaged-truth-local`, Night Modes, and the interactive desktop gate
  (311 s; phases startup, shell-nav, shared-start, use-tonight, settings,
  active-run; 51 screenshots). A guest-private dry-run profile was used, owned
  processes were cleaned up, and **0 real power actions** were recorded.
  Result: PASS.
- **Offline Windows Sandbox, production lane**: production packaging (no QA
  stamp), staged fuse verification, installer and portable verification
  (1,423 files each, 60 settings layout checks), uninstall confirmed, no
  installer scratch left, strict release provenance. Result: PASS. Sandbox
  installer `3beeb74261d7c8240d21ac9a1d10ee4f7cff07b566f1422d434b483a00f5c626`.
- Both guest report captures match the SHA-256 values in the qualification
  report, and both read `QUALIFICATION RESULT: PASS` for `833992a`.
- **Local source gates** (2026-12-05, on `833992a`): ESLint 0 errors; all 90
  `electron/*.js` files pass `node --check`; unit 1,888/1,888; smoke 372/372.

## Not covered

- The interactive desktop gate and the installer checks ran on the Sandbox
  builds, not on the CI-published bytes. Those bytes passed CI's own unattended
  gates: unit tests, window geometry, packaged E2E (`--ci`) and installer,
  checksum and provenance verification.
- Upgrades from versions before v11.5.0 (the upgrade from v11.5.0 is under
  After publication).
- The physical checks from v11.5.0 (No PC action on a real WiZ bulb, real Lock)
  were not repeated.
- Wi-Fi Guard on a real adapter or router (experimental).
- The phone companion on a real phone.
- Android field QA and production signing.
- Authenticode signing: packages are unsigned.
- The in-app update on a real slow connection. The Sandbox link was fast, and
  the slow-link limit was found by reading the code, then confirmed in Electron.
