# Lights Out v11.5.0 release qualification

Status: **prepared, not published.** CI publishes only when the `v11.5.0` tag
is pushed.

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

## Before publishing (owner)

1. Rebuild from the release commit and run `release-artifacts verify --release`.
   Or let CI build it from the tag.
2. Installer cases: a fresh install; an upgrade from v11.4.0 and from v11.2.0
   (the version installed on the owner's PC); the uninstall matrix.
3. Physical checks, with the owner's rules for the real bulb: one real **Lock**
   run started after saving Settings, which must lock and not shut down; and
   one **No PC action** run with the WiZ bulb, where the lights dim and switch
   off and Windows does nothing.
4. Push the `v11.5.0` tag; then refresh the Proof Foundry record (it still
   says v11.2.0) with `electron/scripts/build-proof-foundry-kit.js`.

## Not covered

- Wi-Fi Guard on a real adapter or router (experimental).
- The phone companion on a real phone.
- Android field QA and production signing.
- Authenticode signing: packages are unsigned.
