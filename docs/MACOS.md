# Lights Out on a Mac

Status (2026-12-08): **preview build, not released.** The macOS build is
produced and launch-tested by CI on every pull request (job *Package (macOS,
ad-hoc signed)*). Nobody has yet run a real timer ending in Sleep or Shut Down
on a real Mac; that is the owner check at the end of this page. Nothing here
is tagged, published or offered by the in-app updater until a Mac disk image
is listed in the Proof Foundry release record.

## How trust works (no rented trust)

Lights Out does not buy an Apple Developer ID and is not notarized, in line
with "proof over rented trust" (see `docs/` trust notes and the Proof Foundry
proof standard). What you get instead:

- **Ad-hoc signature.** Apple silicon refuses to run unsigned code at all, so
  the bundle is signed with `codesign --sign -`. This says the files have not
  changed since the build; it does not say who built them.
- **Published SHA-256.** Each build writes `SHA256SUMS-mac.txt` (the disk
  image), `APP-TREE-SHA256-mac.txt` (every file in `Lights Out.app`) and
  `BUILD-MANIFEST-mac.json` (version, CPU, source commit, Electron version,
  signing kind). Check a download with:

  ```sh
  shasum -a 256 -c SHA256SUMS-mac.txt
  ```

  and an installed copy with (from a source checkout):

  ```sh
  node electron/scripts/mac-release-manifest.js --tree "/Applications/Lights Out.app"
  ```

- **Gatekeeper warning, stated plainly.** The first open says Apple could not
  check Lights Out for malicious software. That is true: Apple did not check
  it, the hashes above are the check. To open it once you have verified the
  hash: Control-click Lights Out in Applications, choose **Open**, then
  **Open** again (macOS 15 and later: try to open it, then go to System
  Settings > Privacy & Security and choose **Open Anyway**). You never need to
  turn Gatekeeper off.

## What works on a Mac

| Feature | On a Mac | How |
| --- | --- | --- |
| Timers, Schedules, Modes, Clock Studio, receipts, nightly proof | Same as Windows | Shared code |
| Smart lights (WiZ, Hue), light rules, scenes | Same as Windows | Network only |
| Wi-Fi Guard and Wi-Fi timers through a router or webhook | Same as Windows | Network only |
| Phone companion (same Wi-Fi) | Works; macOS asks once whether Lights Out may accept incoming connections. Choose Allow. Lights Out writes no firewall rule | macOS application firewall |
| **Sleep** | `pmset sleepnow` | No admin rights |
| **Shut Down, Restart, Log Out** | Asks System Events, the same as the Apple menu. macOS asks once to let Lights Out control System Events. Apps with unsaved work can still stop it, like on Windows without Force | `osascript` |
| Force Shut Down / Restart / Log Out | Skips the confirmation dialog (`loginwindow` "really" events), but an app with unsaved work can still stop it. True force needs admin rights, which Lights Out never asks for | `osascript` |
| **Lock** | Turns the display off with `pmset displaysleepnow`. This locks only if System Settings > Lock Screen asks for the password **immediately** after the display turns off | `pmset` |
| Idle detection (Still here? pause) | Same as Windows | Electron `powerMonitor` |
| Battery and power mode in the companion | Battery %, Low Power Mode | `pmset -g batt`, `pmset -g` |
| Pause media at wind-down | Music, Spotify, TV and Podcasts are paused if playing, and resumed on cancel. Browser video is not touched | AppleScript |
| Mute / volume | System output volume | AppleScript |
| Focus mode (close distracting apps) | Each listed app is asked to quit, like Cmd+Q; its own save prompt still shows. Use the app's name as it appears in the menu bar (Discord, Steam) | AppleScript |
| Unsaved-work check before shutdown | Not needed: a graceful Shut Down or Log Out lets every app show its own save prompt; Sleep and Lock close nothing | macOS |
| Run at login | Starts minimized and idle, like Windows | Login Items |
| Update check | Offers only `Lights-Out-v<version>-mac-<arm64|x64>.dmg` from the release record, verified by SHA-256 and size, saved to Downloads. Never the Windows ZIP or installer | `updaterPolicy.js` |

## Not on a Mac yet (hidden in the app)

These controls carry the `windows-only` class and are hidden on a Mac; main
also refuses them with a plain reason (`macSystem.js`, `MAC_UNSUPPORTED`).

- **Hibernate.** macOS hibernation is a `pmset hibernatemode` setting that
  needs admin rights. Use Sleep.
- **Windows Night Light at wind-down.** Night Shift has no public switch for apps.
- **First Light wake alarm.** Waking a sleeping Mac needs `pmset schedule wake`,
  which needs admin rights. A future version could ask once through a small
  helper; not built.
- **Website blocker (hosts file).** Editing `/etc/hosts` needs admin rights.
- **Screen time reading.** No public per-app usage API.
- **Turning this Mac's Wi-Fi off** (Wi-Fi Guard adapter mode). Router and
  webhook blocking work.
- **Autopilot reopening Lights Out while closed** (Windows Scheduled Task).
  A launchd agent could do this later.
- **Sending routines between computers** (routine handoff) uses Windows
  protected storage today.

Some help text still says "Windows" or "PC" in places that apply to both.
The power-action status lines, receipts and suspend warnings already name the
right OS.

## Building

On a Mac with Node 22:

```sh
cd electron
npm ci
npm run electron:provision && npm run electron:verify
bash scripts/package-native-macos.sh            # -> ../dist-mac
node scripts/mac-launch-smoke.js "../dist-mac/mac-arm64/Lights Out.app"
```

The build copies the provisioned `Electron.app`, adds the same app files as
the Windows build (`package.json` `build.files`), installs production
dependencies, sets the bundle name, id, version and icon, flips the same
Electron fuses as Windows (no RunAsNode, no inspector), ad-hoc signs, and
makes a compressed disk image with an Applications link. An Intel Mac builds
`mac-x64`; CI builds `mac-arm64` (macos-15 runner).

The launch smoke opens the packaged app in a throwaway profile with
`LIGHTS_OUT_QA_POWER_LOCK=1` and `--no-auto-start`, waits for it to quit by
itself, and fails if any power command was recorded.

## Known gaps before a Mac release

1. **Owner check on a real Mac** (needs the owner's hardware): open the disk
   image, check the hash, get past Gatekeeper, allow System Events, then run a
   Test Mode timer, a real 1-minute Sleep timer, Lock, and the phone
   companion over Wi-Fi. Nothing in CI sleeps or shuts down a Mac.
2. Keychain: settings encryption uses the macOS Keychain. Because the
   ad-hoc signature changes with every build, macOS may ask once after each
   update whether Lights Out may use its "Lights Out Safe Storage" key. Choose
   Always Allow.
3. Menu bar icon is the colored 16 px tray icon, not a template image, so it
   does not follow the menu bar's light and dark tint.
4. The window keeps Lights Out's own title bar; there are no macOS traffic
   light buttons.
5. No universal (arm64 + x64) build; Intel Macs need their own build.
6. The full unit suite does not pass on a macOS test host yet: about 30
   tests assume Linux or Windows test hosts (WiZ simulations bind 127.0.0.2,
   which macOS does not alias; routine handoff needs Windows protected
   storage; a family server, a TLS pinning and a child-process test behave
   differently). CI runs the full suite on Linux and Windows, and the
   platform-sensitive tests (power, suspend, receipts, updater, Mac layer) on
   macOS.
7. The release workflow still publishes Windows files only. Adding the Mac
   disk image to a release, and to the Proof Foundry record, is an owner
   decision.
