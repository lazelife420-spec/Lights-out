# Lights Out v11.5.2 release qualification

Status: **published** 2026-12-06T05:41:18Z (see Published). The release
commit is `4db94d2` ("release: prepare v11.5.2 (Windows)"), source-qualified in
Reality Gate before the tag.

## Published

- At the owner's instruction on 2026-12-06, `main` was pushed
  `fd8dc9a..4db94d2`, and the annotated tag `v11.5.2` on `4db94d2` was pushed
  after it.
  - Release run `47613392064`: all jobs green (Lint & Smoke, Android debug
    qualification, Package (Windows), Publish verified release). The release
    is not a draft or pre-release, and it is marked latest.
  - The `main` push run `47613382538` was green too. Its publish step was
    skipped, as for every branch push.
- CI-built assets. These are the release. The Sandbox candidate below was a
  pre-tag check of the same commit, so its bytes differ.
  - `Lights-Out-Setup-v11.5.2.exe` (110,729,285 bytes)
    `f7eaf532cb613ff9d6c1755a3617c6b08f779157861e59438a5f8c3682e41a2c`
  - `Lights-Out-Portable-v11.5.2-win-x64.zip` (154,634,141 bytes)
    `39c44d952fe07dcad79221f032513a7e72b925e0842c60de2bfc83ba3451bf36`
  - Both match the published `SHA256SUMS.txt` and GitHub's own asset digests.
- `BUILD-MANIFEST.json` records:
  - `sourceCommit` `4db94d2`, with no tracked or uncommitted source changes;
  - Electron 43.8.4;
  - 1,424 runtime files;
  - package lock
    `b9e92b28e4d4a7f8d2868177f7db0a09bf5d3d1561c060fefd53378535b8dfdf`, the
    same as the Reality Gate pin.
- `WINDOWS-VERIFICATION.json` passed:
  - 1,424 installer files and 1,424 portable entries matched;
  - the QA install was uninstalled, and the production registration was
    untouched;
  - 60 settings layout checks passed.
- Proof Foundry record (what installed apps check for updates): **not yet
  refreshed**. It still lists v11.5.1, so no installed copy is offered v11.5.2
  until the record and the download mirror name it.

## Scope

On top of the published v11.5.1 (`833992a`):

- `53aad1a`: an update download is bounded by a 60 s no-data limit and a 2 h
  backstop instead of a fixed 120 s for the whole transfer, so it finishes on
  slow connections. The footer update badge appears after the launch check.
- `48c8631`: a copy installed with Setup is offered that version's verified
  installer (About › Download verified installer) instead of the portable ZIP.
  `installKind.js` decides "installed" from `Uninstall.exe` beside the exe and
  the HKCU `Uninstall\LightsOut` `InstallLocation`. Setup reads the same value
  (`InstallDirRegKey`), so it upgrades a custom-folder install where it is.
  Lights Out only saves the verified file; it never runs it.
- `fd8dc9a`: the install check runs as a plain `-Command` and once per
  launch; an unreadable answer is tried again at the next check.
- `bae007e`, `198dc63`: v11.5.1 publication docs.
- `4db94d2`: the release commit (version 11.5.2 in package metadata, the app's
  version labels, README.txt, AGENTS.md, README.md, the site page, the
  changelog and `docs/RELEASE_NOTES_11.5.2.md`).

The package lock changed only in its two version fields. Android: no source
change since v11.5.1.

## Evidence on `4db94d2` (2026-12-05 and 2026-12-06)

The Sandbox evidence is in the local folder
`review/QA-11.5.2-CANDIDATE-20261205/`, which is not tracked. It holds the
README, the Sandbox kit, `out/report.json`, screenshots and `SHA256SUMS`. The
Reality Gate evidence is in the local qualification folder
`Projects\Qualification\Lights-Out\Lights-Out-v11.5.2-4db94d2\`, outside this
repo. It holds `qualification-report.md`, `source-profiles.json` and
`rg-source-runs.json`.

- **Reality Gate source profiles** (2026-12-06):
  - The owner applied a Truth phase pinned to `4db94d2`
    (`V11_5_2_CANDIDATE_QUALIFICATION`).
  - The owner approved a run-only scope for the enrolled Claude principal
    `rg.local.1a015856-480e-4f8c-bef8-c1fd4702f7d9`, with no editable files.
  - Each profile ran once at the pinned commit, tree, Node binary, package lock
    and 22 test-input hashes (`source-profiles.json`
    `1512cf33e031ae99907de06aa103fec2bd8a2ecb8ec140ac97a8ccef8d4b9c21`).
    Those hashes matched before the first run and after the last.
  - All 290 checks passed. Every run was `ALLOW / SUCCESS / FINALIZED /
    RELEASED` with exit code 0. The finalized receipts:

  | Profile | Checks | Receipt |
  |---|---:|---|
  | `power-action-lock-parity` | 17/17 | `1f06fc2d-d1a9-4c6f-8afc-e57a98857ada` |
  | `tonight-plan` | 79/79 | `2eb66daa-757e-49a6-ae15-e1d86e11bdef` |
  | `suspend-capability` | 22/22 | `aaf44751-a788-4b39-ab14-03f0ab7d94e1` |
  | `wind-down-ownership` | 10/10 | `b67a1c81-49d9-488d-a3c6-11a76937b695` |
  | `settings-import-recovery` | 9/9 | `922773f1-84e1-4cf7-aa44-f9e8a564d20a` |
  | `qa-runtime-contract` | 29/29 | `9bb50314-6d36-467b-8cef-edccbd12f071` |
  | `companion-unit` | 36/36 | `9d705a6f-05b1-4635-b364-f93792f5ac41` |
  | `docs-version-sync` | 5/5 | `5bd8222d-30bd-472e-8c3e-250b39d551d2` |
  | `updater-install-path` | 83/83 | `db0f34d5-c215-4f65-859d-99a8ddf89b5e` |

  The first eight are the v11.5.1 profiles, unchanged. `updater-install-path`
  runs every test file added or changed since v11.5.1. Receipt signatures were
  not independently HMAC-verified.
- **Local source gates:**
  - ESLint 0 errors;
  - all 91 `electron/*.js` files pass `node --check`;
  - unit 1,937/1,937;
  - smoke 373/373.
- **Candidate build:** `package-native-windows.ps1` built into
  `dist-native-v11.5.2`. Electron 43.8.4, 1,424 runtime files.
  `BUILD-MANIFEST.json` names `sourceCommit` `4db94d2` with no tracked or
  uncommitted source changes. Package lock
  `b9e92b28e4d4a7f8d2868177f7db0a09bf5d3d1561c060fefd53378535b8dfdf`
  (line endings normalized).
  - `Lights-Out-Setup-v11.5.2.exe` (110,683,190 bytes)
    `1cd2ef8d36f33c6fd9f875962a6fea8986f286501202d8632a568b3e9848ad71`
  - `Lights-Out-Portable-v11.5.2-win-x64.zip` (154,630,188 bytes)
    `1a848c36152fb3077512a14181d034b19a01e85e73fd43f5af674fb6c9a2dc86`
- **Strict provenance** (`release-artifacts.js verify --release`, on the
  host): passed. It covers both artifacts, `SHA256SUMS.txt`, every runtime file
  and the packaged app equal to source at the clean `4db94d2`.
- **Windows Sandbox** (networking on, no host profile, inputs mapped
  read-only): all 15 steps passed in 272 s.
  - Release verification: the repo's `verify-windows-release.ps1`, minus its
    git-based artifact check, which ran strict on the host.
    - 1,424 installer files and 1,424 portable entries matched;
    - 60 settings layout checks and a dry-run timer pass;
    - the QA uninstall finished, and no production registration was made.
  - **Upgrade from the published v11.5.1, default folder:**
    - The v11.5.2 Setup refuses to run while v11.5.1 is open (exit 2, nothing
      changed).
    - After Quit it upgrades in place: every installed file equals the build
      and no stale files remain. Add/Remove Programs reads 11.5.2. The Start
      menu and desktop shortcuts and Run at login still start the same exe.
    - The app keeps the user's settings and Run at login, counts as
      installed, and offers nothing against the live v11.5.1 record. About
      says "You're on the latest version (v11.5.2)".
    - Uninstall removes the folder, registration, shortcuts and Run at login,
      and keeps the user's settings.
  - **Upgrade from the published v11.5.1, custom folder**
    (`/D=C:\Apps\Lights Out`): the v11.5.2 Setup run with no `/D=` upgrades
    that folder (`InstallDirRegKey`), with no second install. The copy counts
    as installed.
  - **Portable ZIP:** it extracts to exactly the build's files, starts as
    v11.5.2, counts as portable and registers nothing.
- Earlier on 2026-12-05, the in-app installer update itself passed in Sandbox
  on `fd8dc9a`, the same app code stamped 11.5.0 so that the live v11.5.1 was
  an update (`review/INSTALLER-UPDATE-fd8dc9a-20261205/`). An installed copy
  was offered the v11.5.1 installer, saved and verified it, and Setup refused
  while the app ran. After Quit it upgraded in place.

## After publication (owner)

- Refresh the Proof Foundry record and the download mirror with the CI-built
  assets above, so that installed copies are offered v11.5.2.
- **Reality Gate offline lanes (not run).** The Truth also allowed the offline
  Sandbox QA and production lanes, re-pinned to this candidate. The QA lane
  includes the interactive desktop gate and Night Modes. Neither ran before the
  tag.

## Not covered

- The interactive desktop gate, Night Modes and packaged-truth lanes on this
  build (the offline lanes above, not run). The CI-built bytes passed CI's own
  unattended gates.
- The in-app installer download on `4db94d2` itself. The live record still
  lists v11.5.1, so there is no newer release to offer. The same app code
  passed it on `fd8dc9a`.
- The upgrade from v11.5.1 using the CI-built v11.5.2 Setup. The Sandbox
  upgrades above used the pre-tag candidate build of the same commit.
- Upgrades from versions before v11.5.1. v11.5.1 and earlier offer the ZIP
  with their old two-minute download limit; the release notes tell installed
  users to run the v11.5.2 installer.
- The in-app update on a real slow connection.
- The physical checks (WiZ bulb, real Lock), Wi-Fi Guard on a real adapter or
  router, and the phone companion on a real phone.
- Android field QA and production signing (no Android change in this release).
- Authenticode signing: packages are unsigned.
