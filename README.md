# Lights Out

**Put your PC to bed on your schedule, and see what Windows says woke it.**

Lights Out runs your PC's night: a countdown you can pause, snooze or cancel to the last second, lights that dim with it, Wi-Fi that goes off for the night, then shutdown or sleep. The next morning it shows what really happened, from Windows' own logs. You can cancel right up until the power request is sent to Windows.

[![Release v11.9.0](https://img.shields.io/badge/Release-v11.9.0-blue?style=for-the-badge)](https://github.com/lazelife420-spec/Lights-out/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-green?style=for-the-badge)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?style=for-the-badge)](https://theprooffoundry.com/lights-out/)

**Website:** [theprooffoundry.com/lights-out](https://theprooffoundry.com/lights-out/)

- **Morning report.** Free: the shutdown confirmed against the System event log (1074, then 6006), and the time the PC woke after a Lights Out sleep. **Pro:** what woke it, in a plain sentence, plus wake-allowed devices by name and any Windows Update restart pending. Wake timers set for tonight are listed when Lights Out runs as administrator; otherwise it says it could not check them.
- **A night routine you can trust.** Every ending (shut down, sleep, restart, hibernate, log out), Ctrl+Shift+X cancels from anywhere, an unsaved-work guard, and a Test Mode that never touches power.
- **The rest of the house.** Philips Hue, WiZ and webhook lights dim with the countdown. Wi-Fi Guard (Experimental) can take chosen devices offline for the night.
- **Yours.** MIT, no account, no telemetry. Receipts can be signed and verified with stock `ssh-keygen`.

Free, with an optional one-time **Pro** ($19, 14-day trial): the wake cause and Windows Update report, Stay asleep tonight, whole-house Modes and full signed history. This repo is the full source, Pro included.

## Download

**[→ Lights Out releases — installer, portable ZIP, SHA256 checksums](https://github.com/lazelife420-spec/Lights-out/releases/latest)**

- `Lights-Out-Setup-v11.9.0.exe` — NSIS installer, standard Windows install
- `Lights-Out-Portable-v11.9.0-win-x64.zip` — extract, then run `Lights Out.exe`; no install needed
- `SHA256SUMS.txt` — checksums for both artifacts

New to it? The **[install guide](https://theprooffoundry.com/lights-out/install.html)** ([source](docs/install.html)) shows the 30-second checksum check and exactly what Windows SmartScreen will ask, step by step.

<img src="docs/assets/brand/lights-out-social-card.png" width="720" alt="Lights Out lamp wordmark with the line Your lights, Wi-Fi and PC, on your schedule, beside the Lights page">

### Why I built it

I got tired of shutting down my PC the hard way. `shutdown /s /t 3600` works
until you typo it and your screen goes black mid-project. Task Scheduler is fine
but feels like doing taxes at bedtime. I wanted something that felt like closing
a book, not launching a missile.

Lights Out opens idle. No auto-start countdown. You pick a time, press START,
and the app walks you through a wind-down. If you turned on Last Light, its
cinematic finale runs; then the machine shuts down. Emergency cancel is one keystroke
away: `Ctrl+Shift+X` from any program while a timer runs. `Esc`, pressed twice,
also cancels a running or paused countdown while the Lights Out window has focus
(once is enough in Test Mode and in the last minute), but it closes an open dialog
or panel first (or leaves a focused field): at the imminent-action warning, `Esc` only closes the warning
and the countdown keeps going, so use its **Cancel timer** button or
`Ctrl+Shift+X`.

### Free. Local. No account.

- **No account.** Nothing to sign up for.
- **No subscription.** The core stays free for everyone, for good, and
  everything that was in v11.6.0 stays free. Lights Out Pro is $19 once on
  Windows PCs, with a free 14-day trial: whole-house Modes for real, full proof
  history and export, Wi-Fi off-times by device, sunset light rules and the
  night guards. Used 11.6.0 or earlier before Pro opened, or joined the beta?
  [Request a free founder key](mailto:support@theprooffoundry.com?subject=Lights%20Out%20founder%20key).
  The phone app is free ([pricing](docs/PRICING.md)).
- **No ads. No telemetry.** Your data stays on your machine.
- **No cloud.** Receipts and settings live in `AppData`, never a server.

The one automatic outbound connection is the update check: an HTTPS request for
The Proof Foundry's public release record
(`https://theprooffoundry.com/truth/products/lights-out.json`) when the app starts
and every 4 hours while it runs. Turn it off in Settings › App & Pro
(**Check for updates automatically**); **Check for updates** still works when you
press it. There is no GitHub or other fallback source. If a newer version is listed, a
SHA-256-verified file is downloaded from `downloads.theprooffoundry.com` to your
Downloads folder, and only when you click **Download**. A copy installed with Setup
gets that version's installer: quit Lights Out and run it to upgrade the
installed copy in place, keeping its Start menu and desktop shortcuts, Run at
login and Add/Remove Programs entry. Any other copy gets the portable ZIP to
extract. If a release lists no installer, an installed copy is offered the ZIP
and told that the installed copy stays on its current version. Lights Out never
opens or runs what it downloads. No personal data. No usage analytics.
Smart-light, calendar, webhook and Wi-Fi Guard features only reach out when you
configure them.

Every connection the app can make and every power action it can take is listed
in [What Lights Out does to your network and power](docs/TRUST.md). If something
stayed blocked or changed, see [how to put it back](docs/RECOVERY.md).

### Standalone phone app

The [Android app](companion-android/README.md) is a standalone Lights Out for
the phone (in testing, not part of the Windows download). It needs no PC, account
or pairing:
- its own offline reminder timer, with the countdown ring, an optional analog
  clock and native background alerts;
- **Lights**: direct WiZ control on your Wi-Fi;
- **Routines** and **Schedule**: phone routines on weekdays, chosen months or
  dates, with a month planner and a First Light morning wake.

Its settings are the phone's own and are not synced with a PC. Pairing is
optional: **Pair PC** (then **Open PC controls**) controls a running Lights Out
desktop over the same Wi-Fi. Phone and PC timers stay independent, and the phone
works with the PC off. PC power actions and PC-connected lighting routines
require a running PC.

### Proof-backed releases

Release artifacts include an installer, portable ZIP, SHA256SUMS.txt and a
BUILD-MANIFEST.json with the source commit and runtime hashes. The release
pipeline requires desktop tests, isolated Android debug qualification, Windows
runtime checks and installer/portable verification before publication. Source on
main alone does not establish that a release is published.

- Latest release: https://github.com/lazelife420-spec/Lights-out/releases/latest
- v11.9.0: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.9.0
  ([release notes](docs/RELEASE_NOTES_11.9.0.md)). It includes the unreleased v11.8.0 ([release notes](docs/RELEASE_NOTES_11.8.0.md)) and v11.7.0 ([release notes](docs/RELEASE_NOTES_11.7.0.md)).
- v11.6.0 (published 2026-12-07): https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.6.0
  ([release notes](docs/RELEASE_NOTES_11.6.0.md), [qualification record](docs/RELEASE_QUALIFICATION_11.6.0.md)).
- v11.5.2 (published 2026-12-06): https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.5.2
  ([release notes](docs/RELEASE_NOTES_11.5.2.md), [qualification record](docs/RELEASE_QUALIFICATION_11.5.2.md)).
- v11.5.1 (published 2026-12-05): https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.5.1
  ([release notes](docs/RELEASE_NOTES_11.5.1.md), [qualification record](docs/RELEASE_QUALIFICATION_11.5.1.md)).
- v11.5.0 (published 2026-11-29): https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.5.0
  ([release notes](docs/RELEASE_NOTES_11.5.0.md), [qualification record](docs/RELEASE_QUALIFICATION_11.5.0.md)).
- v11.4.0 (published 2026-11-28): https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.4.0
  ([release notes](docs/RELEASE_NOTES_11.4.0.md), [qualification record](docs/RELEASE_QUALIFICATION_11.4.0.md)).
- v11.3.5: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.3.5
  ([release notes](docs/RELEASE_NOTES_11.3.5.md), [qualification record](docs/RELEASE_QUALIFICATION_11.3.5.md)).
- v11.3.4: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.3.4
  ([release notes](docs/RELEASE_NOTES_11.3.4.md), [qualification record](docs/RELEASE_QUALIFICATION_11.3.4.md)).
- v11.3.3: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.3.3
  ([release notes](docs/RELEASE_NOTES_11.3.3.md), [qualification record](docs/RELEASE_QUALIFICATION_11.3.3.md)).
- v11.3.2: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.3.2
  ([release notes](docs/RELEASE_NOTES_11.3.2.md), [qualification record](docs/RELEASE_QUALIFICATION_11.3.2.md)).
- v11.3.1: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.3.1
  ([release notes](docs/RELEASE_NOTES_11.3.1.md), [qualification record](docs/RELEASE_QUALIFICATION_11.3.1.md)).
- v11.3.0: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.3.0
  ([release notes](docs/RELEASE_NOTES_11.3.0.md), [qualification record](docs/RELEASE_QUALIFICATION_11.3.0.md)).
- v11.2.0 qualification: 1,046 unit tests and 299 smoke checks, recorded in
  [docs/RELEASE_QUALIFICATION_11.2.0.md](docs/RELEASE_QUALIFICATION_11.2.0.md).
  Suite sizes change between releases; `npm test` and `npm run smoke` print the
  current totals.

## Surface

Lights Out is a single Windows desktop app, built with Electron, under
**`electron/`**: a cockpit-style dashboard. (A legacy PowerShell / WinForms
"classic" app was removed on 2026-06-29; PowerShell is now invoked only as
system calls from the Electron main process, not as a separate app.) See
[`AGENTS.md`](AGENTS.md) for the full contributor handoff.

## Features

- Countdown to shutdown, restart, sleep, hibernate, lock, or log out, or to **No PC action**: the timer just ends and your lights still dim and switch off (the same ending is available for Schedule rules). Shutdown,
  restart and log out use Windows' `shutdown.exe`; lock uses
  `LockWorkStation`. Sleep and Hibernate go through
  a bundled helper (`native/WindowsSuspend.exe`) that asks Windows first: if this
  PC does not offer the state, nothing runs and the receipt says **blocked**.
  Hibernate needs hibernation turned on in Windows (a full hibernation file);
  Lights Out never switches a blocked Hibernate to Sleep or Shutdown.
- Start, pause, resume, snooze, cancel, mini mode, tray, and taskbar progress.
  While a run is active the taskbar button carries a badge (amber for Test
  Mode, rose for a real action) and its thumbnail offers Pause/Resume, Snooze
  and Cancel.
- **Keyboard shortcuts** - while a timer runs, `Ctrl+Shift+X` cancels from any
  program, including during
  Last Light and the final steps before the power request is sent to Windows
  (the tray menu offers the same cancel). `Ctrl+Shift+Space` pauses or resumes,
  `Ctrl+Shift+Z` snoozes 5 minutes. With no timer running, Lights Out holds no
  keys, so other programs can use them. Turn on **Settings › App & Pro › Window
  shortcuts in every program** for `Ctrl+Shift+S` (show or hide the window),
  `Ctrl+Shift+W` (desktop widget) and `Ctrl+Shift+P` (Last Light preview). The
  global quick-start hotkeys
  (`Ctrl+Shift+L` for 15 min, `Ctrl+Shift+1`-`4` for 30/45/60/90 min) are **off
  by default**, because they start a real timer from inside other apps and
  collide with shortcuts in Excel and elsewhere. To turn them on, quit Lights
  Out first (tray › **Quit**; the app rewrites `settings.json` while it runs,
  so an edit made while it is open is lost), then set
  `"globalQuickStartShortcuts": true` in the `app` section of
  `userData\settings.json` (installed: `%APPDATA%\lights-out-electron\settings.json`;
  portable: `<extracted folder>\user-data\settings.json`), then start Lights Out
  again.
- **Backups** - **Export all data** (Modes › My Modes › Manage) saves settings,
  streaks and modes to a JSON file. It leaves out router, webhook, calendar and
  Hue credentials, the phone pairing code and any running timer. **Import all
  data** keeps this PC's own credentials and pairing code, and never restores
  or starts a timer.
- **Modes library** — arm Quick Sleep, Lights Down, Movie Wind-Down, or
  Full Shutdown from declarative cards; selecting a mode never auto-starts.
- **Tray utility** - sit in the tray and show the current time while idle
  (Clock Mode), start common timers (28 min / 1 hour) and pause / resume / snooze /
  cancel straight from the tray, with the live countdown kept in the tray tooltip.
- **Digital, Analog or Hybrid idle clock** - Digital (the time in large numbers
  inside the ring) is the default. Analog shows clock hands only; Hybrid shows the
  hands with the time in numbers. Pick one beneath the idle dial, in Settings >
  Appearance, or under Show as in Clock Studio; your choice is remembered. Active timers always show time remaining, with a clear
  end time or paused label. Clock size, 12/24-hour format, analog styles, hand
  color, and an optional second hand remain customizable.
- **Clock Studio** - design your own analog clock face (Settings > Look & sound &
  Sound > **Open Clock Studio**). **Use this face** switches the Timer to the
  analog clock so the face shows, **Save changes** updates a saved face, and
  closing with unsaved edits asks first. *(New in v11.9.0.)*
- **Live Timer ring** - the ring shows the next Schedule or Autopilot start
  within 12 hours and offers quick actions on hover or Tab. Drag the next
  Schedule start around the ring to move it for **Tonight only** or **Every
  time** (up to 6 hours, never into the past). Reduced motion turns the
  animation off. *(New in v11.9.0.)*
- **Whole-house Modes** - one tap sets lights, Wi-Fi Guard and the timer
  together. **Quiet House** (night lights, the house's Wi-Fi Guard devices off
  until 07:00, then this PC sleeps) and **School Night** (guided wind-down,
  distracting sites blocked, the kids' Wi-Fi off until 07:00, then shut down)
  are built in. Test Mode never changes Wi-Fi or the hosts file.
  *(New in v11.9.0.)*
- **Wi-Fi timers** (off by default, not yet qualified on a real router) - block
  chosen devices for a window through your router or webhook and give Wi-Fi back
  at the end, even with this PC off. **By device** lists each device's off-times
  under a name you choose. Wi-Fi Guard says "blocked" only when the router
  confirms it (Netgear, ASUS, Hitron, or a webhook that answers
  `{"blocked": true}`). See [docs/WIFI_TIMERS_V1.md](docs/WIFI_TIMERS_V1.md) and
  [docs/WIFI_GUARD_ROUTERS.md](docs/WIFI_GUARD_ROUTERS.md). *(New in v11.9.0.)*
- **Nightly proof** - one signed, chained receipt per night (timer runs, lights
  off, Wi-Fi blocked and restored, rules run or missed) that anyone can check
  offline. It states its limits: Windows power outcomes stay unverified. See
  [docs/NIGHTLY_PROOF_V1.md](docs/NIGHTLY_PROOF_V1.md). *(New in v11.9.0.)*
- **Still here? and weekly recap** - an optional pause when you are still using
  the PC as a run enters its last minute, and a weekly recap of nights, missed
  runs and streak. On Android the running Timer shows on the lock screen.
  *(New in v11.9.0.)*
- **Hue Bridge rules and calendar sign-in** - **Also on the Hue Bridge** keeps
  weekly and one-time light rules on the bridge so Hue lights go out with the PC
  off. **Sign in with Google / Microsoft** reads your own calendar read-only once
  the owner registers the app IDs
  ([docs/CALENDAR_SIGN_IN_SETUP.md](docs/CALENDAR_SIGN_IN_SETUP.md)).
  *(New in v11.9.0.)*
- **Wind-down phase** - ambient visuals (fireplace, rain, starfield, aurora),
  warm color shift, and optional Night Light / media pause.
- **Stateful settings** - everything persists to `userData\settings.json` and is
  restored on launch.
- **Customization console** - accent color, theme (Midnight / Carbon / Aurora /
  Ember / Tide / Dawn), ring style, window opacity, and sound volume, applied
  live.
- **Smart Lights** - WiZ Wi-Fi lights, Philips Hue, or HTTP webhook (gradual dim,
  warm shift, off-at-end). WiZ discovery and connection verification read status;
  automatic lighting stays off until enabled. Select individual WiZ lights or
  locally named room groups, and choose brightness, white temperature, custom
  color, or a WiZ preset in Settings → Lighting. Discovery keeps your selection.
  A chosen look applies to already-on lights when dimming begins; Keep current
  uses their existing brightness. Warm Shift uses warm white. Send test action
  explicitly turns selected lights on using the chosen brightness and look.
  Switching a light off in WiZ releases it for the rest of the wind-down,
  including cancellation. Unreachable lights are skipped until they answer.
  Morning sunrise also yields to a manual off after its initial wake action.
  Cancelling restores the pre-dim state only for lights changed by the dimmer
  that are still under its control.
- **Saved profiles** - save the current timer as a profile in one click, schedule
  by duration or a specific date/time, and right-click a profile to Start, Edit, or
  Delete it. The calendar supports weekly rules, monthly dates (including the last
  day), individual dates, and selected months, with saved routines and timers.
  Imported calendars (.ics and connected providers) remain available. Each one
  chooses what its matching events do while Auto-start is on: a Test Mode
  countdown (the default), a real countdown, or only list them, and its own
  ending. A rule that was missed (the PC slept, or Lights Out was closed) is
  told once and noted on the Schedule page until dismissed; it never runs late.
- **Settings control room** - browse dedicated categories, use Ctrl+K or / to
  search, and use arrow keys to move between categories. Compact
  navigation fits the minimum window; Save and Cancel remain visible. Failed
  saves leave the form open with your edits intact. WiZ setup groups light
  selection and appearance into separate blocks.
  Unsaved changes stay visible. Subtle hidden star signatures follow the
  Lights Out style and respect reduced motion. Guided breathing has been removed.
- **Phone Companion Easy Connect** - control Lights Out from your phone on the same
  Wi-Fi via a simple QR scan + pairing code. Off by default, token-protected, and never
  exposes LAN access in "This PC only" mode. The phone can start, pause, snooze or
  cancel, but never force a shutdown, log out or hibernate; a mode started
  from the phone can only end with Shutdown, Sleep or Restart.
- **Last Light finale** - a cinematic timer-zero sequence with countdown ring,
  atmospheric panels, and UNPLUG visual (v10.3.0 northstar design). The power
  action follows automatically. `Ctrl+Shift+X` or the tray's cancel still stops
  it until the power request is sent to Windows; after that it cannot be
  recalled.
- **Morning Proof hero** - after a run, a full-width card shows what the receipt
  recorded: run length, action, snoozes, start and end times. It says plainly
  when the Windows outcome could not be verified. No fake data.
- **Streaks** - a night counts when a non-Test timer reaches zero or you log
  an emergency override (override nights are recorded as snoozed nights; the app
  calls it Stay up and log it). Test Mode runs, cancelled runs and countdowns the PC slept through before zero do not
  count. Streaks do not verify that Windows powered off and do not measure
  sleep.
- **Wi-Fi Guard (experimental, off by default)** - at wind-down it can block
  chosen devices through a supported router or your webhook, or turn off this
  PC's Wi-Fi adapter. A finished run always asks for the block to be undone,
  and so does a cancel unless you turned off **Restore on cancel**.
  Before any network change it saves a credential-free recovery record
  (provider and adapter ID) in `userData\wifi-guard-recovery.json`; if that
  record cannot be saved, nothing is blocked. Quitting Lights Out tries to undo
  a block first (up to 8 seconds). The next launch tries to undo a block that a
  crash or forced quit left behind and tells you if it cannot; a block you
  chose to keep stays, and the app says so. This
  recovery is covered by unit tests only; real router and adapter behaviour is
  not qualified, and a provider's acknowledgement does not prove the internet
  is back.
- **Imminent-action warning** - a grace-period dialog with Snooze / Cancel.
- **Crash recovery** - an interrupted countdown offers Resume / Dismiss on restart.
- **Report a problem without being tracked** - Settings > App & Pro > **Copy
  diagnostics** copies an allow-listed plain-text summary (versions, Test Mode,
  which features are on, how the last run ended; no addresses, keys, names or
  paths) and nothing is sent. **Open bug form on GitHub** opens the bug report
  form. *(New in v11.9.0.)*

<img src="docs/release/screenshots/v10.0.2/03_winddown_ambient.png" width="520" alt="Wind-down phase with fireplace ambient visuals">

## Why it is safe by default

- Opens idle, never as an instant countdown.
- Force shutdown is an explicit, opt-in action (Settings), never the default.
- "Run at login" means start minimized and idle, nothing more.
- **System actions are opt-in.** Night Light, media pause, and window lockout
  during wind-down are all OFF by default. The app never touches your OS unless
  you explicitly enable it.
- **Test Mode is a full rehearsal.** It runs the countdown and ritual but skips
  the power action and every automatic effect: smart lights, Night Light,
  closing apps, media pause, Wi-Fi Guard, the Content Blocker, window lockout
  and accountability-partner messages. Manual device controls stay live.
- **Media pause only pauses what is playing.** It asks Windows whether the
  current media session is playing before sending the play/pause key, so the
  pause never starts paused media, and it reports only a player that actually
  stopped. If you cancel, it resumes only the same app, and only while
  Windows still reports its current session paused: music you started again,
  or another app's paused video, gets no key. A browser counts as one app,
  whichever tab is current. A run that ends without a cancel never restarts
  it.
- **A deadline slept through by more than 5 minutes never fires.** If the PC
  sleeps or hibernates through a real countdown's end and wakes more than 5
  minutes late, the run ends as **missed** with a notification and no power
  action is requested.
- **Unclear checks block the power action.** Before a real power request,
  Lights Out looks for open "Save changes?" dialogs and waits 10 seconds if it
  finds one. If that check fails or takes longer than 15 seconds, or Wi-Fi
  Guard cannot confirm it undid its block, the action is blocked and recorded
  on the receipt instead of being sent.

<img src="docs/release/screenshots/v10.0.2/04_settings_winddown.png" width="520" alt="Settings showing Wind-down system actions all OFF by default">

## Run the Electron app

```powershell
cd electron
npm ci                     # first time only
npm run electron:provision # download locked Electron binary
npm start
```

## Build a Windows package

```powershell
cd electron
npm run build   # installer, portable ZIP and checksums in ../dist-native
```

## Develop & verify

```powershell
cd electron
npm run icons   # regenerate app icon/logo/tray PNGs from assets/brand/*.svg
npm run smoke   # syntax, settings round-trips, startup/tray guards, UI wiring, preview-safe defaults
```

CI (`.github/workflows/ci.yml`) runs lint + smoke on Linux and packages on Windows
for every push.

## License

[MIT](LICENSE) © 2026 The Proof Foundry. Free to use, modify, and distribute.

---

<sub>Lights Out™ — light control, schedules, Wi-Fi control and timers for Windows. Forged by [The Proof Foundry](https://theprooffoundry.com). Built for Windows 10/11.</sub>
