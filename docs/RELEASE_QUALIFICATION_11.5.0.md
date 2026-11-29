# Lights Out v11.5.0 release qualification

Status: **published** 2026-11-29T06:53:57Z (see Published).

## Published

- Tag `v11.5.0` on `eb002ac`. Release run `46234768176`: all jobs green
  (Lint & Smoke, Android debug qualification, Package (Windows), Publish
  verified release). Not a draft or pre-release, and marked latest.
- CI-built assets (these are the release; the local build was a pre-tag check):
  - `Lights-Out-Setup-v11.5.0.exe`
    `ad3e5dc0ad89d6b4d6348bbda6e91a37f25b0b9bc5d6ea4b7dfc2772af315c74`
  - `Lights-Out-Portable-v11.5.0-win-x64.zip`
    `d3c951d2348884ab9ef01ec619125900ba70bfc3c1fa394b7084de0dad6293dd`
- `WINDOWS-VERIFICATION.json`: passed. 1,423 installer files matched and 1,423
  portable entries; the QA install was uninstalled; the production
  registration was untouched; 60 settings layout checks.

## Scope

On top of the published v11.4.0 (`0921903`):

- `16a817f`: optional snooze limit per night; refused snoozes say why.
- `3afe924`: the **None** (No PC action) ending; fix for Lock silently
  becoming Shutdown after a Settings save.
- `3b641fe`: the six Ending chips stay on one row in compact windows. CI run
  `46208527272` on `3afe924` caught the readiness strip 28 px under the footer
  at 900×640 in 5 of 6 themes.
- The release commit: version 11.5.0 in package metadata, the app's version
  labels, README.txt, AGENTS.md, ROADMAP, the site page (a unit test ties its
  version to `package.json`), the changelog and these notes. The site's
  download links do not resolve until the `v11.5.0` release is published. The
  README download lines, LANDING and SALES_COPY keep naming the published
  v11.4.0 until then.

Android: no source change since v11.4.0.

## Evidence on `3b641fe` (the app code of this release)

The release commit changes only version strings and docs, so the app behaviour
is the one qualified here. The packaged artifacts must still be rebuilt from
the release commit.

- **CI** run `46215575461`: success. That covers Lint & Smoke, Android debug
  qualification, and Package (Windows), including `packaged-truth-smoke` with
  the Wi-Fi/firewall scope and the Night Modes proof.
- **Source gates:** ESLint 0 errors; unit 1,858/1,858; smoke 368/368, including
  a new guard for the compact Ending row, which fails against the unfixed CSS.
- **Packaged build** (`dist-native-qa`, `sourceCommit` `3b641fe`, clean):
  - `release-artifacts verify --release` passed.
  - `packaged-truth-smoke --local-only --ui-layouts`: 42 layouts, 0 overlaps,
    0 power actions.
  - No PC action proof 4/4; Night Modes 8/8; receipt recovery 13/13;
    companion v2 107/107; companion smoke 17/17.
  - WiZ settings (fake loopback bulb), portable launch and window geometry all
    passed.
- **Interactive desktop gate** (packaged): passed 6/6 phases, 0 power actions.
- **Reality Gate** (run-only scope, before RG was paused for routine testing):
  7 profiles, each exit 0 with a finalized receipt; signatures unverified.
- Details and receipt ids: `review/CANDIDATE-3b641fe-20261129/HANDOFF.md`
  (local review record).

## Release commit `d0ba1b8`

- **CI** run `46227441979`: success (Lint & Smoke, Android debug
  qualification, Package (Windows)); publish skipped because no tag was pushed.
- **Local build** (`dist-native-v1150`): version 11.5.0, `sourceCommit`
  `d0ba1b8`, clean. This is a local build; CI builds the published assets
  from the tag.
  - `Lights-Out-Setup-v11.5.0.exe`
    `b56b5ff922f8db64ed4a70bb6a5f08c026b0b0a13e4718942e876dacd635d938`
  - `Lights-Out-Portable-v11.5.0-win-x64.zip`
    `cb3e3788fc1ddb08b58100d7f1bd59bcb69dd6acb5c749c4fbe4326ac5f0674c`
- **Installer matrix** (`scripts/uninstall-matrix.ps1`, QA-isolated, QA
  power lock): **8/8 passed**, scenarios A–H:
  - install, launch and clean quit;
  - uninstall refused while running;
  - killed process;
  - reinstall;
  - unrelated sibling files kept;
  - upgrade over older app-owned files;
  - H: an upgrade from the published **v11.3.4** installer (hash checked
    against its release SHA256SUMS), uninstall leaving nothing.

  Two more full matrix runs (8/8 each) took scenario H from the published
  **v11.4.0** and **v11.2.0** installers. Both were downloaded from the GitHub
  releases and checked against each release's SHA256SUMS. Both upgrades
  succeeded, and the uninstall left nothing behind (v11.2.0 installed 690
  files, v11.4.0 1,629).
  The owner's real install (v11.2.0) and its registration were untouched.
  Scenario I (`-TestRegistration`) was not run, because a production
  registration exists on this PC.

## Before publishing (owner)

1. Done: rebuild and installer matrix (above).
2. Done: upgrade from the published v11.4.0 and v11.2.0 installers (above).
3. Done (owner-approved, 2026-11-29, local `dist-native-v1150` build of
   `d0ba1b8`, isolated profiles):
   - **No PC action with the owner's WiZ bulb** (QA lock on as a backstop). A
     real 75 s run, read directly over UDP: the bulb dimmed 100 → 10 % over the
     last minute and switched off at the end. Receipt `completed`, action
     `none`, real, no power request. The bulb was restored to its saved state.
   - **Real Lock after a Settings save** (QA lock off). The stored ending stayed
     `lock` after Save. The real 5 s run locked Windows (LogonUI.exe present),
     and the PC did not shut down.
4. Done: tag pushed and published. Still to do: refresh the Proof Foundry record (it still
   says v11.2.0) with `electron/scripts/build-proof-foundry-kit.js`.

## Not covered

- Wi-Fi Guard on a real adapter or router (experimental).
- The phone companion on a real phone.
- Android field QA and production signing.
- Authenticode signing: packages are unsigned.
