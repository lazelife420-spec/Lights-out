# Lights Out: light control, schedules, Wi-Fi control and timers for Windows

I built one Windows app for my lights, my schedules, my Wi-Fi and my timers,
and I actually use it every day.

Windows commands work, but they are annoying.
Old shutdown timer apps work, but most feel clunky and only turn the PC off.
Lights Out puts your lights, Wi-Fi and PC on one schedule, and starts nothing
until you say so.

Lights Out is free:
No account.
No subscription.
No ads.

The core (lights, schedules, timers, Wi-Fi Guard, Modes, receipts) stays free
for everyone, and everything that was in 11.6.0 stays free. Lights Out Pro is a
one-time $19 key for your Windows PCs, with a free 14-day trial: whole-house
Modes for real (one tap for the PC, the lights and the Wi-Fi), full proof
history and export, Wi-Fi off-times by device, sunset light rules and the night
guards. Used 11.6.0 or earlier before Pro opened, or joined the beta? Ask for a
free founder key. The phone app is free. Keys are checked offline with no account
([pricing](PRICING.md)).

Installer, portable build, SHA256 checksums, and proof-backed releases are all public.

**Download:** https://github.com/lazelife420-spec/Lights-out/releases/latest

![The Lights page: Sofa lamp and Desk lamp on, Bedside off, each with level and warmth, above the Night, Dim, Bright, Proof Foundry and Off scenes](assets/product/lights.png)

## What it does

### Lights

- **Every light on one page.** The Lights page lists each WiZ, Philips Hue or
  webhook light with on/off, level, and warmth or colour where the bulb takes
  it. **All on** and **All off** act on the room you show.
- **Scenes.** Night, Dim, Bright, Off and a cool-teal Proof Foundry are built
  in, and you can save up to 16 looks of your own. A change on the Lights page
  never starts, pauses or ends a timer, and never touches power or Wi-Fi.

### Schedules

- **Repeat rules** start a timer countdown at the time you choose: on chosen
  weekdays, on days of the month, or on one date.
- **Light rules** switch your lights on, adjust the ones that are on, apply a
  scene or switch everything off, on the same kinds of repeats. A light rule
  never starts a countdown or a power action, and **Run light rules** stays off
  until you turn it on.
- **Plan by date** shows every rule on a month planner. Imported calendars
  (iCal, Google, Outlook, Calendly) start a Test Mode countdown by default, and
  a real one only if you choose it for that calendar.
- **Autopilot** (opt-in) learns when your timers usually end and auto-starts a
  timer at that time, with a 5-minute warning.
- Rules run on this PC while Lights Out is open. A rule that comes due while
  the PC is asleep, or while Lights Out is closed, is listed as missed, with
  the reason, and never starts late.

### Wi-Fi control

- **Wi-Fi Guard** (experimental, off by default) can block the devices you pick
  through a supported TP-Link, ASUS or Netgear router (model-dependent) or your
  own webhook, or turn off this PC's Wi-Fi adapter, while a timer winds down.
  When the timer finishes, Lights Out asks for the block to be undone; a cancel
  undoes it too, unless you turn off **Restore on cancel**. Test Mode skips
  Wi-Fi Guard completely.

### Timers

- **Countdown to shutdown, restart, sleep, hibernate, lock, or log out - or
  None, where the timer just ends and Windows is left alone.** Sleep and
  Hibernate run only when Windows offers them on this PC (Hibernate needs
  hibernation turned on); otherwise the action is blocked and nothing runs.
- **Modes** - Quick Sleep, Lights Down, Movie Wind-Down and Full Shutdown
  cards arm the Timer page's plan; nothing starts until you press Start.
- **Tray utility.** It sits in your tray and shows the current time while
  idle (Clock Mode) - choose the countdown ring or an analog clock face and
  recolor the hands. Start common timers (28 min / 1 hour), or pause / resume /
  snooze / cancel straight from the tray. The live countdown stays in the tray
  tooltip. `Ctrl+Shift+X` cancels from any program while a
  timer runs.
- **Wind-down phase** with ambient visuals (fireplace, rain, starfield, aurora),
  a warm color shift, and optional Night Light / media pause.
- **Extras, all opt-in:** saved profiles, phone control on your own network, a
  First Light sunrise alarm and a cinematic Last Light finale.

## Safe by default

- Opens idle, never as an instant countdown.
- Force shutdown is an explicit, clearly named action - never the default, never
  hidden in the tray.
- "Run at login" means start minimized and idle, nothing more.
- System actions (Night Light, media pause, window lockout during wind-down) are
  all OFF by default. The app never touches your OS unless you turn them on.
- Test Mode rehearses a timer run without the power action or any automatic
  light, network or system change. It covers timer runs only: the Lights page
  and light rules still switch your real lights, and the app says so.
- Every cancel - the window, the tray, `Ctrl+Shift+X`, your phone - works until
  the power request is sent to Windows. A countdown whose end passed more than
  5 minutes before the PC woke never fires its power action; it is recorded as
  missed.
- Until you set up calendar feeds, smart lights, webhooks or Wi-Fi Guard, the
  only automatic connection is an update check of The Proof Foundry's public
  release record at launch and every 4 hours. A verified installer (for a copy
  installed with Setup) or ZIP downloads only when you click Download, and you
  run or extract it yourself.

![A Test Mode countdown on the Timer page: no PC power action will run, with Pause, Snooze and Cancel session](assets/product/running.png)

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

> Lights Out - free light control, schedules, Wi-Fi control and timers for Windows.
> Smart lights with scenes and light rules, repeat rules by day and time, Wi-Fi
> Guard for chosen devices, and timers that end in sleep or shutdown - Test Mode
> first, cancel until the power request is sent, never a force shutdown unless you ask.
> No account, no ads. Installer + portable + SHA256 checksums, all public.
> https://github.com/lazelife420-spec/Lights-out/releases/latest
