# Lights Out — standalone Android app and PC companion

Open the app to a **phone timer that works offline**, with no PC, account or pairing
required. Start, pause, resume, add five minutes or cancel. Countdown ring is the
default; an optional analog clock appears while idle. Timers remain saved when you
leave the screen, close the app normally or reopen it. They finish with an Android
notification, rather than a phone power action. The bottom tabs are **Timer**
(the reminder timer), **Lights**, **Modes** and **Schedule**. Lights, Modes
and Schedule are also native phone features: their saved settings and alarms do
not need the PC or the PC companion server.

**Pair PC / Open PC controls** opens a separate screen for controlling a running
Lights Out desktop app. The phone and PC timers are independent: operating one
does not change the other. PC routines run on the PC; phone routines run on the
phone. Set up the phone's lights and schedules separately. This is phone-to-PC
control, as requested; the PC does not control the phone timer.

## Direct WiZ lighting and phone calendar

1. Open **Lights**, join the bulbs' Wi-Fi and enable **Local communication** in
   the WiZ app. Find lights or enter their local IPv4 addresses. Save up to eight
   lights. **Check** reads status without changing a bulb; On, Off and warm
   brightness controls require a WiZ acknowledgement before reporting success.
2. Open **Modes**. Save a name and timer duration, optionally select lights,
   warm starting brightness (10–100%, 2700K), and lights off at completion.
   A Mode can also be a phone reminder with no lighting action.
3. Open **Schedule**, choose a saved Mode and a local start time. Rules support
   ISO weekdays, selected months with days 1–31 or **last**, and individual dates.
   The month planner covers all months and can create a date rule by tapping a day.
4. Grant **Allow precise alerts** on the Timer tab (Android Alarms & reminders).
   Saved calendar rules remain paused without this access. Android displays
   scheduled routines as alarms. Notifications are separate permission for
   visible finish alerts.

## First Light morning wake (phone)

The **First Light** card on the **Schedule** tab sets a wake reminder for this
phone: a wake time in the phone's local time and the days it repeats. It is off
by default (**Enable First Light on this phone**) and works with the PC off.
It needs Alarms & reminders access; without it First Light stays unarmed. The
phone must be powered on: it cannot wake a powered-off phone.

An optional **Gradual local WiZ sunrise** ramps saved WiZ lights (from the
Lights tab, local IPv4 only) for 5-45 minutes before the wake time, over the
home Wi-Fi as best-effort LAN UDP. Turning a light off by hand releases it for
the rest of the sunrise, and **Stop sunrise** ends the ramp. First Light is
qualified on the emulator and in unit tests only; physical wake delivery, OEM
battery behaviour and real bulbs are field-QA unknowns.

Calendar rules use the phone's local time zone, with a fresh alarm after each
occurrence and on reboot, time/time-zone changes, app updates and permission
grant. Reboot restoration requires Android to unlock the app's ordinary storage.
A spring DST gap moves forward; the first fall overlap runs once. Month days that
do not exist are skipped. A persistent occurrence ledger prevents duplicate
starts. A routine delivered more than two minutes late is skipped; a running or
paused phone timer takes priority over another scheduled routine.

An active run captures its selected targets and finish action: editing/deleting
the saved routine affects future starts. Pause holds the timer, resume and +5 min
move its finish, and cancel leaves lights as they are and cancels the finish
action. Warm starting light is a single command, not a gradual fade.

WiZ commands go directly over UDP 38899 from Android, with bounded response
waits, address/port/method checks, per-target serialization and explicit negative
acknowledgement handling. WiZ local control has no application authentication;
use it only on a trusted local network. No cloud or PC relay is used. The phone
must stay powered on and connected to the bulbs' network for lighting actions.
Network failure does not stop the reminder timer; failed lighting commands are
reported and are not automatically replayed later. Android Force stop suspends
all alarms until Lights Out is reopened. OEM battery restrictions can also affect
delivery and still need physical-device testing.

Emulator QA uses a debug package and a local UDP stand-in. It does not establish
broadcast discovery or background Wi-Fi reliability on a physical phone/router.
Use the [field QA checklist](../docs/ANDROID_FIELD_QA.md) for owner-authorized
hardware testing. The broader platform roadmap is in [docs/ROADMAP.md](../docs/ROADMAP.md).

## Phone timer and Android alerts

- A native foreground service provides the active timer notification and pause,
  resume and cancel controls. AlarmManager delivers the finish alert with the
  screen asleep; the timer does not depend on a WebView or network connection.
- Allow notifications to receive the finish alert. On Android 12+, use **Allow
  precise alerts** to grant Alarms & reminders access. Without it, Android may
  delay background delivery; the app displays that limitation and uses an
  inexact alarm. The visible countdown still measures elapsed time.
- The saved deadline survives a process restart and is rescheduled after reboot.
  Changing the wall clock does not change a running countdown within the same
  boot. After reboot, restoration uses the saved wall-clock deadline.
- Android **Force stop**, app-data clearing and uninstall are distinct from
  closing the screen: force stop disables alerts until the app is opened again;
  clearing data/uninstall removes the saved timer and pairing.
- The native message bridge exists only on the bundled HTTPS asset origin. The
  remote PC WebView has no access to that bridge. App backup is disabled so PC
  pairing credentials are not copied into device backups. WebView debugging is
  enabled only for debug builds.

## Clock Studio (phone)

- **Clock Studio**, under the Timer page clock, designs the analog clock the
  Timer page shows while no reminder runs. It offers the desktop's starters,
  styles, numbers, colours, second hand, date, size and night dimming
  (dimming ends at 6 AM, as on the desktop).
- Faces use the desktop face format. `assets/phone/clock-faces.js` is
  `electron/clockFaces.js` byte-for-byte (checked by
  `electron/test/phone-clock-studio.test.js` and `ClockFaceFilesTest`), and it
  validates every face the page saves, reads back, opens or pastes.
- The face in use and **My faces** live in the WebView's local storage on this
  phone. They are not synchronized with the PC; share a face to move it.
  Clearing app data removes them.
- Native code only moves face text: the share sheet, the clipboard and
  Android's open/save file pickers (8 KB limit, strict UTF-8,
  `ClockFaceFiles.kt`). A face never reaches the timer, lights or routines.
- Back closes Clock Studio, asking first if there are unsaved edits.

## PC connection

The desktop app serves the companion over **plain HTTP on your LAN**
(`http://PC-IP:58732/?host=…#k=PHONE_KEY`; the key is in the fragment, so it is never sent over the network). Browsers refuse to install that as a standalone
PWA — and a Trusted Web Activity (TWA) refuses to wrap it — because installability
requires a **secure context (HTTPS)**, which a rotating LAN IP can't provide. A
native WebView is not subject to that rule: it just loads the URL. The companion
page persists its pairing token in `localStorage`, which the WebView keeps
(DOM storage is enabled), so after the first connect you don't need the token again.

### The PC timer in your notifications

When you leave the PC page while a PC timer is running (or paused), the app
keeps that timer in the notification shade and on the lock screen: what the PC
will do and when, a countdown, and **Snooze +5 min** and **Cancel**. It is on by
default and can be turned off from the menu (**PC timer in notifications**).

- `PcTimerService` holds its own connection to the paired PC and answers the
  same one-time challenge as the page (`PcTimerLink.authFrame`). The phone key
  never leaves the phone. Commands are protocol 3 with a fresh request id.
- It starts only from the foreground (the page's last state said a run is
  active) and stops by itself when the run ends or is cancelled, when the
  pairing is gone (close 1008), or after 10 minutes without the PC. It never
  starts a timer or asks for a stronger action.
- A refused snooze says so and keeps the real end time. A Test run says
  nothing will really happen.
- `PcTimerLinkTest` covers the words and the proof (the proof is checked
  against `electron/remoteControl.js`). `PcTimerLiveTest` runs the protocol
  against the real desktop companion server when
  `node electron/scripts/fake-pc-for-phone-shade.js <port> <secret>` is
  listening (`LO_PC_SHADE_PORT`, `LO_PC_SHADE_KEY`); it is skipped otherwise.
- Not yet checked on a real phone: Doze, a locked phone overnight, and Wi-Fi
  dropping in the middle of a run.

The app has no cloud relay or account. It stores its phone timer, WiZ targets,
routines, calendar rules, occurrence ledger and companion URL/token locally.

## Prerequisites

- **Android Studio** (Koala/2024.1+) — or a standalone JDK 17 + Android SDK with
  `cmdline-tools`.
- For PC control only: the desktop app running with the phone companion in **Same Wi-Fi** mode
  (Settings › Phone Companion › Same Wi-Fi). That's what starts the companion
  server and mints the pairing token.

## Build

### Option A — Android Studio (simplest)
1. **Open** the `companion-android/` folder as a project. Let Gradle sync (it
   downloads the matching Gradle/AGP automatically).
2. **Run** (▶) onto your device, or **Build → Build APK(s)**.

### Option B — command line
The Gradle 8.14.6 wrapper is included, with a pinned distribution checksum
(AGP 8.13.2, Kotlin 2.3.21, `compileSdk`/`targetSdk` 36, CameraX 1.6.2). Build a
debug APK with:

```bash
cd companion-android
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
# On Windows, use gradlew.bat.
```

Point Gradle at your SDK if it isn't auto-detected — create `local.properties`:

```
sdk.dir=C:\\Users\\YOU\\AppData\\Local\\Android\\Sdk
```

The debug APK lands at:

```
app/build/outputs/apk/debug/app-debug.apk
```

Agents use `electron/scripts/android-debug-qa.ps1` from the repository root. It
copies only source and wrapper files into a new temporary project, supplies
explicit QA properties, isolates Gradle/Android user homes, and clears signing
variables. Never build QA in the owner's checkout or load signing properties.
The v11.2.0 Windows release reconciles this Android source and qualifies its
debug build; it does not publish a new production-signed Android APK. Physical
phone/router and broadcast-discovery reliability remain unqualified.

### Reproducible standalone lifecycle QA

`electron/scripts/android-standalone-lifecycle-proof.js` accepts only an emulator
serial and an exact `LightsOut_QA_*` AVD identity. It checks the APK's actual
`.debug` package, SHA-256 and every source input against the isolated build
inventory before installing. It resets QA debug data; preserve the production
package. Use an owned API 35/36 AVD, SDK build-tools 35.0.0 (or 36.0.0) and the supported Node
runtime. Generate the inventory/APK with `android-debug-qa.ps1` first.

```powershell
$qaRoot = 'C:\path\to\LightsOut-QA'
$sdkRoot = 'C:\path\to\Android\Sdk'
node electron/scripts/android-standalone-lifecycle-proof.js `
  --adb "$sdkRoot\platform-tools\adb.exe" `
  --serial emulator-5582 --avd LightsOut_QA_API35 `
  --apk "$qaRoot\Lights-Out-Android-v11.2.0-debug.apk" `
  --source-inventory "$qaRoot\android-qualification.json" `
  --proof-root "$qaRoot\lifecycle" --allow-debug-reset
```

The lifecycle lane covers notification/exact-access denial and grant, offline
controls, monotonic countdown across a timezone change, stale service commands,
app-process restart/reopen and screen-off completion with a posted notification.
It toggles only the owned emulator's virtual network and restores those settings.

For the calendar lane, use a separate proof directory and add
`--calendar-only --allow-emulator-clock-change`. This explicitly allows reversible
clock changes on that owned emulator, checks permission restoration, timezone
rescheduling, early/duplicate/late delivery and monotonic timer ownership, then
restores its clock/settings. No PC server, physical bulb command or production
signing is involved. Results are written as `android-lifecycle-report.json`.
These are emulator observations; human-visible physical alerts and OEM delivery
reliability remain field QA holds.

## Install over wireless ADB

On the phone: **Developer options → Wireless debugging → on**. Then, from the PC:

```bash
# Android 11+ pairing (one time): use the "Pair device with pairing code" screen
adb pair PHONE-IP:PAIR-PORT          # enter the 6-digit code it shows
adb connect PHONE-IP:DEBUG-PORT      # the port under "Wireless debugging"

adb install -r app/build/outputs/apk/debug/app-debug.apk
```

(If you built in Android Studio with the device already connected via wireless
ADB, just hit Run and skip the manual install.)

## First run

1. Open **Lights Out** on the phone.
2. Use **Start reminder** on the Timer tab independently, or tap **Pair PC**
   (it reads **Open PC controls** once paired). For PC control,
   enable **Same Wi-Fi** in the desktop Phone Companion settings (it shows a QR).
3. Tap **Scan QR code** and point the camera at it — the app pairs and connects
   automatically. (Or paste/type the `http://PC-IP:58732/…#k=PHONE_KEY` link and tap
   **Connect**.)
4. To repoint at a different PC later: **⋮ menu → Change PC / URL**.
5. Use the **PC controls** screen's back arrow to return to your phone timer.

QR scanning uses CameraX + on-device ML Kit barcode scanning (no network, no
Play Services dependency). Camera permission is requested on first scan.

> Note: CameraX 1.6.2 and ML Kit barcode-scanning 17.3.0 ship 16 KB-aligned
> 64-bit native libraries in source; strict 16 KB ELF inspection and
> device/emulator validation remain separate from source qualification.

## Debugging

WebView contents debugging is enabled in debug builds, so with the phone on wireless ADB you can
open desktop Chrome → `chrome://inspect` → **inspect** the WebView to see the
companion page's console, network, and WebSocket frames.

## Release signing

A release keystore exists for this app (alias `lightsout-companion`), stored
**outside any git checkout** at a stable per-machine path so it survives
worktree pruning:

```
~/.android/lightsout-companion-release.jks   (Windows: C:\Users\<you>\.android\...)
```

To build a release APK on a machine that has this file, create
`companion-android/keystore.properties` (gitignored, never commit it):

```properties
storeFile=C:/Users/<you>/.android/lightsout-companion-release.jks
storePassword=<the store password>
keyAlias=lightsout-companion
keyPassword=<same as storePassword — PKCS12 keystores require it>
```

Release builds **fail closed** without authorized signing configuration. Debug
builds use the separate `com.lightsout.companion.debug` package, so emulator QA
does not replace the production app or erase its pairing. Never uninstall the
production app to work around a debug signing mismatch.

> **Back up `lightsout-companion-release.jks` and its password.** There is no
> recovery path if it's lost — a new keystore cannot resign updates for an
> existing install, so every user would need to uninstall and reinstall from
> scratch.

## Notes / limits

- PC control requires phone and PC on the **same Wi-Fi** (no cloud relay).
  The standalone phone timer works without Wi-Fi or cellular data.
- Cleartext HTTP is allowed via `res/xml/network_security_config.xml` because the
  companion is LAN-only. If you later put the companion behind HTTPS, tighten that.
- `applicationId` is `com.lightsout.companion`; bump `versionCode`/`versionName` in
  `app/build.gradle` for updates.
- **The "auto-detect" card may never appear, and that's likely not a bug.**
  It relies on the desktop broadcasting a UDP beacon on port 58733
  (`family.js`'s `LIGHTSOUT_FAMILY_V1` beacon) that the app listens for in
  `MainActivity.startUdpDiscovery()`. Confirmed 2026-07-10 on a real network:
  even a raw OS-level broadcast probe, sent from the same PC with the same
  Windows Firewall/network profile as the real app, never reached the phone
  — while a normal unicast WebSocket connection to that same PC's specific IP
  worked fine. This points to the router/AP silently dropping broadcast
  traffic between Wi-Fi clients ("client/AP isolation," a common default on
  mesh systems and many consumer routers), not a code defect on either end.
  There is no app-level fix for this: it's why "Scan QR code" is the primary,
  most-prominent button on the setup screen and auto-detect is a bonus, not
  the main path. Don't spend time re-debugging `startUdpDiscovery()` or
  `family.js`'s beacon unless you have concrete evidence the specific network
  in question actually permits Wi-Fi client-to-client broadcast.


## Local light experiences

The Lights tab now includes Room Hourglass, Orbit and Ember timer animations, a
screen-only preview, and separate timer/selected-app notification beacons.
Choose saved WiZ lights separately for timer modes and alerts. All effects start
off; app beacons also need Android notification access and selected apps. The
listener does not read notification text. Manual off releases a light; no
animation or restoration powers it on. See
[light experiences v1](../docs/LIGHT_EXPERIENCES_V1.md) for qualification limits.
