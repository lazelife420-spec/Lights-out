# Lights Out: the bedtime system for Windows

I built a bedtime system for Windows that I would actually use every night.

Windows commands work, but they are annoying.
Old shutdown timer apps work, but most feel clunky and only turn the PC off.
Lights Out is one routine to end the night.

Lights Out is free:
No account.
No subscription.
No ads.

Installer, portable build, SHA256 checksums, and proof-backed releases are all public.

**Download:** https://github.com/lazelife420-spec/Lights-out/releases/latest

![Lights Out v10.0.4 cockpit - the earlier hybrid clock face and the desk-lamp logo](release/screenshots/v10.0.4/01_clock_face_hybrid.png)

## What it does

- **Nightly tray utility.** It sits in your tray and shows the current time while
  idle (Clock Mode) - choose the countdown ring or an analog clock face and
  recolor the hands. Start common timers (28 min / 1 hour), or pause / resume /
  snooze / cancel straight from the tray. The live countdown stays in the tray
  tooltip. `Ctrl+Shift+X` cancels from anywhere; `Ctrl+Shift+S` only shows or
  hides the window.
- **Countdown to shutdown, restart, sleep, hibernate, lock, or log out.** Sleep and
  Hibernate run only when Windows offers them on this PC (Hibernate needs
  hibernation turned on); otherwise the action is blocked and nothing runs.
- **Night Modes** - Quick Sleep, Lights Down, Movie Wind-Down and Full Shutdown
  cards arm tonight's plan; nothing starts until you press Start.
- **Wind-down phase** with ambient visuals (fireplace, rain, starfield, aurora),
  a warm color shift, and optional Night Light / media pause.
- **Smart lights, saved profiles, calendar scheduling (.ics), and a Last Light
  finale** for the people who want the full ritual.

## Safe by default

- Opens idle, never as an instant countdown.
- Force shutdown is an explicit, clearly named action - never the default, never
  hidden in the tray.
- "Run at login" means start minimized and idle, nothing more.
- System actions (Night Light, media pause, window lockout during wind-down) are
  all OFF by default. The app never touches your OS unless you turn them on.
- Test Mode rehearses the night without the power action or any automatic
  light, network or system change.
- Until you set up calendar feeds, smart lights, webhooks or Wi-Fi Guard, the
  only automatic connection is an update check of The Proof Foundry's public
  release record at launch and every 4 hours. A verified installer (for a copy
  installed with Setup) or ZIP downloads only when you click Download, and you
  run or extract it yourself.

![Settings - wind-down system actions OFF by default](release/screenshots/v10.0.2/04_settings_winddown.png)

## Proof-backed releases

Every release ships an installer, a portable ZIP, and a `SHA256SUMS.txt` so you can
verify exactly what you downloaded. Builds are produced and published by CI, and
each release is gated on `node --check`, unit tests, a smoke suite, and a verified package
step.

**Latest: v11.6.0** - Lights Out now controls WiZ, Philips Hue and webhook lights directly from a new Lights page, with scenes and light rules on the Schedule page that never start a countdown or a power action; every schedule rule leaves a record, including missed and skipped ones; and the screens are named for lights, schedules, Wi-Fi control and timers ([RELEASE_QUALIFICATION_11.6.0.md](RELEASE_QUALIFICATION_11.6.0.md)).
Release notes: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.6.0

**v11.5.2** - A copy installed with Setup now updates in place with the release's verified installer, keeping its shortcuts, Run at login and install folder; update downloads finish on slower connections; and the update badge appears after the launch check ([RELEASE_QUALIFICATION_11.5.2.md](RELEASE_QUALIFICATION_11.5.2.md)).
Release notes: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.5.2

**v11.5.0** - a lights-only **None** ending (the room winds down and Windows is left alone), an optional snooze limit per night, and a safety fix: Lock no longer turns into Shutdown after a Settings save ([RELEASE_QUALIFICATION_11.5.0.md](RELEASE_QUALIFICATION_11.5.0.md)).
Release notes: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.5.0

**v11.4.0** - Clock Studio: design, save and share your own bedtime clock face, dim it at night, and give each Night Mode its own; plus the second hand is back on centre ([RELEASE_QUALIFICATION_11.4.0.md](RELEASE_QUALIFICATION_11.4.0.md)).
Release notes: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.4.0

**v11.3.5** - safety and reliability fixes: a "tomorrow" end time fits in every theme, Family remote no longer shares the phone pairing code, and the last seconds before a shutdown stay cancellable ([RELEASE_QUALIFICATION_11.3.5.md](RELEASE_QUALIFICATION_11.3.5.md)).

**v11.3.4** - the broken-O icon returns, a larger wordmark hero and a night-blue room ([RELEASE_QUALIFICATION_11.3.4.md](RELEASE_QUALIFICATION_11.3.4.md)).
Release notes: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.3.4

**v11.3.3** - the time format follows your Windows region, Settings never loses a quick edit, and full end-to-end qualification passes ([RELEASE_QUALIFICATION_11.3.3.md](RELEASE_QUALIFICATION_11.3.3.md)).
Release notes: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.3.3

**v11.3.2** - a design release: calmer Tonight, Schedule, Devices, Night Modes and Proof screens ([RELEASE_QUALIFICATION_11.3.2.md](RELEASE_QUALIFICATION_11.3.2.md)).
Release notes: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.3.2

**v11.3.1** - audit follow-ups: quitting during a run's ending stops it, and a blocked ending restores your dimmed lights ([RELEASE_QUALIFICATION_11.3.1.md](RELEASE_QUALIFICATION_11.3.1.md)).
Release notes: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.3.1

**v11.3.0** - a production-audit release: a slept-through bedtime never
fires on wake, cancel works until the power request is sent, Test Mode skips every
automatic effect, Wi-Fi Guard recovers after a crash, and backups never carry
credentials ([RELEASE_QUALIFICATION_11.3.0.md](RELEASE_QUALIFICATION_11.3.0.md)).
Release notes: https://github.com/lazelife420-spec/Lights-out/releases/tag/v11.3.0

Previously, v10.0.9 restored the Streaks tab panel and fixed a cancel-timer error where guided breathing cleanup could show a red error toast.

Previously, v10.0.7 fixed clock preference restoration on app launch and
prevented saved clock settings from being overwritten by startup defaults;
v10.0.6 added a smooth sweeping second hand, a new Classic (Roman)
watch face, Hybrid as the default clock, and a fix for a startup crash when a
companion port was already in use; v10.0.5 brought a crisp small-size app icon
and an About dialog with the brand wordmark; v10.0.4 added customizable clock
faces (digital / analog / hybrid), the desk-lamp logo, and right-click menus on
profiles and the clock.

---

### Short version (for social / forum posts)

> Lights Out - a free bedtime system for Windows that lives in your tray.
> Shows the clock while idle, starts a 28-min or 1-hour timer in one click, winds
> down with ambient visuals, and never force-shuts-down unless you ask it to.
> No account, no ads. Installer + portable + SHA256 checksums, all public.
> https://github.com/lazelife420-spec/Lights-out/releases/latest
