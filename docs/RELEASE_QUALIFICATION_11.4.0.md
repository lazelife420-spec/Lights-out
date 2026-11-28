# v11.4.0 release qualification

v11.4.0 is the Clock Studio release on v11.3.5. It does not claim
publication: CI publishes the `v11.4.0` GitHub release only after its own
gates pass, when the `v11.4.0` tag is pushed.

## Scope

On top of the published v11.3.5 (`7187593`):

- **Audit fixes** (`b8b3045`): Autopilot starts pass `forceShutdown:false`;
  durations clamped to 1 s–24 h and snooze to 1 h in main; Cancel with no
  cancellable run sends no partner notice; First Light refuses to schedule or
  remove under the QA lock or installer QA.
- **Firewall** (`4163b5e`): one Companion rule pair per executable, named from
  a hash of its path and replaced in place on every Same Wi-Fi start; the
  legacy per-process sweep stays for older leftovers.
- **Clock Studio** (`8989614` … `b777a35`, plan `docs/CLOCK_STUDIO_V1.md`):
  - `electron/clockFaces.js` validates every face (known keys and values,
    `#rrggbb`, plain bounded text, 8 KB import limit, no images, links or
    scripts); it has no `require`, IPC, fs, process or network.
  - `settings.js` keeps `app.clockStudioFace` and the `app.clock*` keys in
    step; validates `clockFaceLibrary` (24) and `clockFaceByMode` (64) on save
    and load; loading alone never writes.
  - `renderer-clock-studio.js`: the dialog (preview drawn by the idle clock's
    own code, starters, per-part colours, contrast note, Save as / Revert /
    Use, night dim, preview time, export/open/copy/paste, a face per Night
    Mode). Names render with `textContent` only.
  - `main.js`: `clock-face-parse`, `clock-face-open` (size from stat before
    reading, strict UTF-8), `clock-face-export` (validated, written to the
    path the user picked). None touches timers, power, lights or settings.
- **Second hand** (`347a964`): `.analog-hand.second` no longer carries a CSS
  `transform-origin` on top of the attribute `rotate(deg 50 50)`. Reproduced
  against the v11.3.5 markup: the tip was 140 px off at 90°. Shipped since
  `1164166`.
- **Layout scan fixes** (`d338a58`): onboarding custom-time row clear of the
  pinned nav at 900×640; 32 px targets for `.device-link` and the trend
  toggle; no duplicate "Idle clock" row title.

No change to which power actions exist, to the remote-control allow-list, to
networking ports or to the Android app.

## Gates run locally (Windows 10, Node 22.23.1)

- ESLint: 0 errors. `node --check` on the changed entry points.
- Unit tests: 1,855 passed, 0 failed (`npm test`), including
  `clock-faces`, `clock-face-settings`, `clock-studio`, `clock-second-hand`.
- Smoke: 367 passed, 0 failed (`npm run smoke`).
- The Clock Studio tests also pass against a CRLF-converted copy of the
  sources (51/51), matching the Windows CI checkout.
- Static browser preview (900×640 and 1280×800): every Studio control,
  starters, Use / Save as / Delete / Revert, night dim window, paste errors,
  Night Mode faces, second hand 0 px off centre on the idle clock and preview.

## Packaged candidate of this release

Built from a clean `--no-hardlinks` clone of the release commit `f75421d`
(`npm ci --ignore-scripts`, `electron:provision`, `package-native-windows.ps1`).
The next commit, `334c8f0`, changes two test files only (CRLF-safe reads); the
shipped app files are identical.

- `BUILD-MANIFEST.json`: version 11.4.0, `sourceCommit` `f75421d`,
  `trackedSourceDirty` false, Electron 43.8.4.
- `Lights-Out-Setup-v11.4.0.exe`
  `2e24659039f5d78f42a329d15993dbc9b7af8ea87015f2672aff7b6c0a9cb3d4`
- `Lights-Out-Portable-v11.4.0-win-x64.zip`
  `e5f419c0004584c866ddb2d8bc5b3683f0f7376ea6a3b5fdd65ff510d6ff3bdf`
- `sha256sum -c SHA256SUMS.txt`: both OK.
- `release-artifacts.js verify ../dist-native --release`: passed (2 artifacts,
  1,423 runtime files, source pin `f75421d`).
- `scripts/clock-studio-electron-proof.js` on that exe (isolated profile, QA
  power lock, Test Mode, no LAN, input ignored, no timer): an earlier settings
  file gets a face; idle second hand 0.00 px off centre; Use this face and Save
  as new reach `settings.json`; main refuses junk and oversized text and strips
  unknown fields; a Night Mode gets a saved face. One note: another component's
  startup save rewrote `settings.json` (106 keys, including the derived face),
  which is expected (any save writes the whole merged section).

## CI

- Run `46190701200` on `f75421d`: Lint & Smoke and Android passed; Package
  (Windows) failed on four Clock Studio tests that matched `\n` against the
  CRLF checkout. Fixed in `334c8f0`.
- Run `46191017231` on `334c8f0`: **success** (Lint & Smoke, Android debug
  qualification, Package (Windows) passed; publish skipped because no tag was
  pushed). Started 21:19:47Z, finished 21:28:57Z on 2026-11-28.
- Run `46191869949` on `98cf90e` (docs only, same app): Package (Windows)
  failed one check in `night-modes-electron-proof`: "Quick Sleep not armed".
  The proof clicked Use Tonight and read the state after a fixed 80 ms, but
  arming waits for an IPC round trip; the first one on a cold runner took
  longer. Every later mode armed, and the same app passed in run
  `46191017231` and 3/3 locally (first arm about 20 ms). The proof now waits
  for the arm (bounded at 3 s) and logs its latency.
- Run `46195330873` on `1abfd23`: the Night Modes proof passed (first arm
  21 ms), but `packaged-truth-smoke` failed its notification check: the badge
  read 2, not 1, because a notice the app raised on its own was already
  unread (same app code passed this check in runs `46191017231` and
  `46191869949`). The check now logs any unread notices first and asserts
  that two identical notices add exactly one; recorded below.

## Published

- Tag `v11.4.0` on `362e78c` (CI run `46196094639` green on that commit:
  packaged-truth-smoke and the Night Modes proof passed, first arm 22 ms).
- Release run `46196916162`: all four jobs passed, including Publish verified
  release. Published 2026-11-28T22:40:00Z, not a draft or pre-release, and
  marked latest.
- CI-built assets (`SHA256SUMS.txt` on the release):
  - `Lights-Out-Setup-v11.4.0.exe`
    `7c0d375a0d62af6f34a63e7ad2eb43e40d693a911cc1857b163c399126e2076a`
  - `Lights-Out-Portable-v11.4.0-win-x64.zip`
    `925d728890501bc61ccb3eedede458b381ef2c80361e4a0e98ff6218620e6a35`
- `WINDOWS-VERIFICATION.json`: passed; 1,423 installer files matched, 1,423
  portable entries, QA install uninstalled, production registration untouched,
  60 settings layout checks.
- The CI hashes differ from the local clean build above (different machine and
  commit); the local build is a pre-tag check, the CI assets are the release.

## Not covered

- The native Export file / Open file dialogs are not driven; the validation
  behind them is (`clock-face-parse` in the real app, `parseFaceText` units).
- No physical shutdown, sleep or network change was exercised; the QA power
  lock was on for every launch.
- Packages are unsigned (Authenticode signing is an open owner item).

## Publish-day steps (owner)

1. Push the tag on the green commit (`334c8f0` or a later docs-only commit):
   `git tag v11.4.0 334c8f0` then `git push origin v11.4.0`.
   CI builds, verifies and publishes the release.
2. Then switch the published-release lines to v11.4.0: README's badge and
   download lines, `docs/LANDING.md`, `docs/SALES_COPY.md`, and drop
   "(not yet published)" from the CHANGELOG heading and README.
