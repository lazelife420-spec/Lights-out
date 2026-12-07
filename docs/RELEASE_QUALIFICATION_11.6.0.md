# Lights Out v11.6.0 release qualification

Status: **published on GitHub on 2026-12-07 at 08:36:49Z** as
[Lights Out v11.6.0](https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.6.0),
marked Latest.

- **Source:** the owner approved publication ("Yes, publish"). `main` was
  pushed from `a53f0a8` to `6400112`. The annotated tag `v11.6.0` (tag object
  `6c2a657`) points at `6400112`.
- **CI** run `47778477864` passed:
  - Lint & Smoke;
  - Android debug qualification;
  - Package (Windows): its packaged proofs, `verify-windows-release` and the
    strict provenance check on `6400112`.
- **First publish attempt:** it stalled downloading the build artifact
  (264,736,078 bytes, digest `a01b622d…`) and hit its 10-minute limit. The
  re-run of that job alone (attempt 2) re-verified the same artifact's hashes,
  its source pin and `SHA256SUMS.txt`, then published it.
- **Published bytes,** built by CI (the rc3 bytes below are the local
  qualification build, not these):
  - `Lights-Out-Setup-v11.6.0.exe`: 110,782,940 bytes, SHA-256
    `9b3d8dc2897b67a0d3e94f161f81ec915ecc706765cf44281e518a74f44054e3`.
  - `Lights-Out-Portable-v11.6.0-win-x64.zip`: 154,700,810 bytes, SHA-256
    `fe976c44e6e0c48d4ca6521fbe0b97d7649b624d221e374205f2f1b9ba11e0cf`.
  - The release also carries `SHA256SUMS.txt`, `BUILD-MANIFEST.json` and
    `WINDOWS-VERIFICATION.json`.
- **Published files checked locally** (2026-12-07): all five release files
  were downloaded.
  - They match GitHub's asset digests, `SHA256SUMS.txt` and
    `BUILD-MANIFEST.json`.
  - `WINDOWS-VERIFICATION.json` records that the installer's 1,432 files
    match the 1,432 portable entries. It also records 60 settings layout
    checks on the installed runtime, a QA uninstall, and production
    registration untouched.
  - The published portable ZIP holds the same 1,432 paths as rc3's
    `win-unpacked`:
    - 1,310 are byte-identical;
    - 121 text files differ only in line endings;
    - the last is `native/WindowsSuspend.exe`, which is rebuilt on every
      build (see the rc2 comparison below).
- **Proof Foundry record and download mirror** (2026-12-07, owner: "Yes,
  refresh it"). These are what installed copies read.
  - The five files serve from
    `https://downloads.theprooffoundry.com/lights-out/v11.6.0/` with
    identical bytes.
  - The record `https://theprooffoundry.com/truth/products/lights-out.json`
    names v11.6.0, with the Setup and ZIP hashes above and commit `6400112`.
  - It comes from site commit `57eacc7`, deployed after a stage check: all
    378 served files byte-identical, and only the Lights Out record and the
    record index changed. The production deployment is `818480ab`. Site
    master is `1e0fcf6` (PR #5), the same tree.
  - Installed copies of v11.5.2 that came from Setup are now offered the
    v11.6.0 installer in place. Portable copies, and copies on v11.5.1 or
    earlier, get the portable ZIP.

## Scope

On top of the published v11.5.2 (`4db94d2`), 25 commits:

- **Light control v1** (`5efb617`, `f2695c7`, `8a49163`, `6e9916b`, `36d4be0`,
  `6616062`, `b622d6a`, `cf6f7dc`, `3d6aa32`):
  - direct light control, and a run releasing its lights;
  - the Lights page;
  - five built-in scenes (Night, Dim, Bright, Off, Proof Foundry) and up to
    16 saved ones;
  - light rules on the Schedule page (up to 32). **Run light rules** is off by
    default, and a rule never starts a timer or a power action;
  - a downgrade test against v11.5.2 settings;
  - the Electron proof `light-control-electron-proof.js`.
- **Schedules** (`4a511c8`, `0fd1de7`, `9c016e6`):
  - every rule leaves a record (Missed / Skipped, with the reason), and a miss
    is told once;
  - No PC action rules save;
  - **behaviour change:** each imported calendar chooses Start a Test Mode
    countdown (the default), Start a real countdown or Only list them, and its
    own ending. The owner kept Test Mode as the default on 2026-12-07.
- **CI** (`9c9dcb7`, `a53f0a8`): the v11.5.2 fixture keeps LF on Windows
  checkouts, and the e2e lanes count the Lights nav item and let the Lights
  page settle. CI on `a53f0a8` is green (run `47727621782`).
- `064484a`: the Wi-Fi timers v1 plan (docs only, not built).
- `dd4f1ea`: the release commit. It sets version 11.6.0 in the package
  metadata, the app's version labels, README.txt, AGENTS.md, README.md, the
  site page, the changelog and `docs/RELEASE_NOTES_11.6.0.md`.
- `1da7610`: positioning. At the owner's choice, the tagline is now "Light
  control, schedules, Wi-Fi control and timers for Windows" in About, the
  README, README.txt, the package description and the site page.
- `6119ce6`: the site page is rebuilt around lights, schedules, Wi-Fi and
  timers.
  - The product screenshots were re-shot from v11.6.0. The new Lights and
    light-rules shots use simulated loopback WiZ bulbs under the QA power lock.
  - The Proof Foundry kit now fills every file name, link and version from
    the release. It drops candidate-only content and refuses a page that names
    another release's files.
  - The README cancel sentence is restored.
- `0c19884`: the site page's UI and layout are polished. It was checked at
  desktop and phone widths, with no horizontal overflow.
- `4073b8c`: the README and site page present Lights Out for Android as a
  standalone app. It has its own timer, WiZ lights, routines and schedule, and
  needs no PC, account or pairing. It is in testing and is not part of the
  Windows download.
- `ba5ba06`: app UI polish. An audit covered every page and Settings category
  at the 900x640 minimum and at 1280x860, using an isolated profile, the QA
  power lock and simulated bulbs. It found no overflow or clipping. Three small
  fixes:
  - link chevron spacing;
  - the Lights empty-state label;
  - the Schedule history disclosure marker.
- `03b8cdb`, `74a625c`, `6400112`: the app's screens are named for lights,
  schedules, Wi-Fi and timers instead of bedtime. For example, Schedule's
  "Bedtime rules" is now "Repeat rules", "Next bedtime" is "Next scheduled
  end", and Settings and Devices lost "Make the night yours" and "Bedside
  control".
  - With the owner's approval ("Yes, rename it"), the stored starting repeat
    rule is now called "Lights out".
  - Real sleep and shutdown wording, and every Test Mode, cancel and
    missed-run sentence, are unchanged in meaning. An independent review of
    `03b8cdb` found no functional or safety change.
  - Kept on purpose include:
    - the Wi-Fi router rule name "Lights Out Bedtime Block", because renaming
      it could orphan rules already on a router;
    - "Estimated Bedtime Deficit", which really is about sleep;
    - the wind-down and Ritual names.

Android: the bundled phone routine model
(`companion-android/app/src/main/assets/phone/routine-model.js`,
`routine-transfer-ui.js`) changed with the Windows light-rule model in
`6e9916b` and `4a511c8`. CI's Android debug qualification covers it: it was
green on `a53f0a8`, and `companion-android/` has not changed since. There is
no Android release in this version.

## Evidence on `6400112` (rc3, 2026-12-07)

The local evidence folder is `review/QA-11.6.0-CANDIDATE-20261207/`, which is
not tracked:

- Its `rc3/` subfolder holds this build's logs, proofs and host snapshots.
- `rc2/` holds the proofs of the superseded `ba5ba06` build. rc2 passed the
  same build, verify and proof gates as rc3 below (Setup `bb14a17f…`, portable
  `dff7e74f…`). The read-only file check and the host snapshots are new in
  rc3.
- The files at its top level are an earlier run on `f5ecb0a`, the release
  commit's first hash, which has the same tree as `dd4f1ea`.
- An `rc1` build of `6119ce6` passed `verify-windows-release` but was
  superseded before its strict verify.

- **Source gates on `6400112`:**
  - ESLint: 0 errors;
  - all 97 `electron/*.js` files pass `node --check` (`rc3/node-check.log`);
  - unit: 2,128/2,128;
  - smoke: 384/384.
  - Reality Gate also ran `lo-lint`, `lo-unit-dot` and `lo-smoke` at
    `6400112` under an owner-approved, run-only scope: all exit 0 (smoke
    384/0), receipts FINALIZED. Their signatures were not checked
    independently.
- **Candidate build** (`dist-native-v11.6.0-rc3/`, 2026-12-07 07:39–07:42Z):
  - The release build's manifest names version `11.6.0` and source
    `6400112489989bf4299aead4faf817f10d0d77ba`, with a clean tracked tree.
    It has 1,432 runtime files, Electron 43.8.4, and the same
    `package-lock.json` as rc2.
  - `Lights-Out-Setup-v11.6.0.exe`: 110,673,337 bytes, SHA-256
    `dcaadc51165dbdfa682178f843f77da201be8dae1bdc3d066fec33ab8524d939`.
  - `Lights-Out-Portable-v11.6.0-win-x64.zip`: 154,696,539 bytes, SHA-256
    `c5ee4546b949c06ca0ae3c44b8888bdce43da9cd4ce64ebf19c874db19e091e0`.
  - `verify-windows-release` passed (07:42–07:43Z). It used an isolated QA
    install and uninstall, and production registration was not touched:
    - the installer's 1,432 files match the 1,432 portable entries;
    - 24 page, theme and viewport layouts with unclipped navigation;
    - 60 settings layout checks;
    - a real dry-run timer start, pause, resume and cancel;
    - mini controls and the native full-screen clock.
  - The strict `release-artifacts.js verify --release` passed: HEAD equals the
    manifest's source and the tracked tree is clean.
  - An independent read-only check also passed:
    - every one of the 1,432 manifest entries matches `win-unpacked` by size
      and SHA-256, with no undeclared file;
    - both artifacts match the manifest and `SHA256SUMS.txt`;
    - the ZIP has no traversal paths or duplicates, and its entries equal the
      manifest by path and size.
  - **Compared with rc2:** 1,407 files unchanged, 25 changed, none added or
    removed.
    - 24 are the app files the three rename commits touched.
    - The 25th is `native/WindowsSuspend.exe`. It is compiled from the
      unchanged, tracked `WindowsSuspend.cs` on every build, and it differs
      between any two builds (rc2 and rc2-qa came from the same commit and
      differ too).
  - These local bytes are not the published ones. CI builds the release
    artifacts from the tag.
  - The QA build (`dist-native-v11.6.0-rc3-qa/`) was built from the same
    commit, with no installer. Its `resources/app/.qa-build.json` marker makes
    it the extra 1,433rd file.
- **Packaged proofs** on the rc3 QA build (`rc3/`, 2026-12-07 07:44–08:00Z).
  Every process ran with `LIGHTS_OUT_QA_POWER_LOCK=1` and a throwaway profile.
  All four exited 0:
  - `packaged-truth-smoke --local-only` passed every stage:
    - packaged process and CDP ownership;
    - the production default port, read-only;
    - occupied-port failure (the expected failure), then retry;
    - widget and notifications;
    - the shell nav contract, routes and modes, and the off state;
    - Test Mode timer controls;
    - cleanup with 0 power actions, 0 owned processes, 0 owned firewall
      rules and the temporary profile removed.
  - `night-modes-electron-proof`: 8/8. It runs the source checkout at
    `6400112` with Electron 43.8.4, not the packaged exe. The Dry Run
    completion was verified and 0 real power actions ran.
  - `light-control-electron-proof`: 7/7, packaged, on simulated loopback
    bulbs. The rule fired 54 s after its minute and changed only the light it
    named. The v11.5.2 settings round trip worked.
  - `calendar-electron-proof`: 14/14, packaged. The missed rules were told
    once, and all 6 runs ended cancelled with no power command.
- **Host unchanged** (`rc3/host-baseline-before.json`, `-after.json`,
  metadata only):
  - the installed app's registration (v11.5.0) and its watchdog task;
  - all 24 files at the top of the real profile, by size and timestamp;
  - 4 Lights Out firewall rules before and after;
  - no Lights Out process left running.

## Not covered

- **A real in-app update to v11.6.0.** No installed older copy was updated
  through the live record. Only the record, its download links and the
  mirrored bytes were checked.
- **The published app was not run.** The packaged proofs ran on the rc3 QA
  build, not on the CI-built bytes.
- **Windows Sandbox.** No upgrade from the published v11.5.2 in a clean
  Sandbox: not run for this candidate.
- **Interactive desktop gate** (`desktop-ux-functional-gate`). It needs the
  owner's unlocked desktop. Not run.
- **Reality Gate on the packaged build.** Reality Gate ran only the source
  profiles (lint, unit, smoke) at `6400112`. It did not run the build or the
  packaged proofs.
- **Physical hardware:**
  - a real WiZ or Hue bulb with light rules and scenes (the proofs use
    simulated loopback bulbs only);
  - Wi-Fi Guard on a real router or adapter;
  - the phone companion on a real phone.
- **Signing.** Android production signing, and Authenticode for the Windows
  packages (unsigned).

## Owner decisions still open

- **Light control step-5 deviations:**
  - light rules are their own Schedule section, not a Timer/Lights picker;
  - QA, proof and installer-verification launches reach loopback lights only.
- **Social card image.** It still shows the old "bedtime system" tagline.
  `docs/LANDING.md` and `docs/SALES_COPY.md` are still bedtime-framed too.
- **Site page with the new screen names.** `dda6e34` (branch
  `claude/sad-tu-e66275`, on top of `6400112`) changes several things:
  - it updates `docs/index.html`, `docs/LANDING.md` and `docs/SALES_COPY.md`;
  - it recaptures the product shots with the renamed screens;
  - its social card carries a new line, "Your lights, Wi-Fi and PC, on your
    schedule.".

  It changes no file under `electron/`. It was waiting for v11.6.0 to be
  published, which is now done. It is not on `main`: the new social card line
  is the owner's call.
