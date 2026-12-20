# Lights Out v11.9.0 (Windows)

Put your PC to bed on your schedule, and see what Windows says woke it. This
release rebuilds every screen around one big dial, adds a morning report, and
opens Lights Out Pro with a free 14-day trial.

It includes everything from the unreleased v11.7.0 and v11.8.0
(`docs/RELEASE_NOTES_11.7.0.md`, `docs/RELEASE_NOTES_11.8.0.md`). The full list
is in `CHANGELOG.md`.

## Download

- `Lights-Out-Setup-v11.9.0.exe`: the installer
- `Lights-Out-Portable-v11.9.0-win-x64.zip`: extract, then run `Lights Out.exe`
- `SHA256SUMS.txt`: check the file you downloaded before you run it

The builds are not code-signed, so Windows SmartScreen may warn on first run.

## The Timer is a dial you can turn

- A heavy knob with 5-minute clicks; hold Shift for single minutes, or click the
  glass and type a time. 15m, 30m, 1h and 2h sit under it.
- One Start button runs what is on screen. The last minute counts down on the
  dial itself, with Snooze and Cancel beside it.
- The ring is a clock too: it points at now, and a click on a time ends the timer
  then.
- Make it yours: eight clock faces (diver, pilot, railway and open gears among
  them), five pairs of hands, five glow colours, and scenes on the glass and
  around the dial, such as walnut, black marble, city lights or your own picture.
  Nine ready-made looks set it all in one press. Clock Studio also opens faces
  saved in Google's Watch Face Format.
- **When my download finishes** and **When an app closes** start a short timer by
  themselves and keep the PC awake until then. Both are free.
- The final warning comes to the front, even from the tray. Esc asks twice
  before it cancels a real run, and Quit asks first.

## The morning after

- **Free:** the shutdown or sleep checked against Windows' own log, the time your
  PC woke, and your last 30 nights at a glance.
- **Pro:** what woke it, such as the power button, a wake timer or a mouse, and
  one press to stop that device or task waking it again. If Windows did not
  record a cause, it says Unknown.

## Lights Out Pro: $19 once, free for 14 days

Lights Out stays free, and everything that was in 11.6.0 stays free. Pro adds
whole-house Modes for real (rehearsing them in Test Mode is free), what woke
the PC, Stay asleep tonight, the Windows Update restart guard, When my video
ends, Wi-Fi off-times by device with a coverage check, sunset light rules, and
the full signed history with export.

- The trial starts when you press the button, not when you install. No account,
  no card, and nothing is sent online. When it ends, nothing is deleted.
- Keys are checked offline and work on every Windows PC you personally use, with
  every 11.x update. A later major version may be a paid upgrade, at a discount
  for Pro owners.
- Used 11.6.0 or earlier before Pro opened, or joined the beta? Email
  support@theprooffoundry.com for a free founder key, sent privately.
- Pro is for the Windows app; the phone
  app is free and has no Pro.

## Every screen, rebuilt

- Wi-Fi has its own page: one button to turn the internet off for the devices you
  pick, and setup in three steps.
- Lights is a mixing desk, Schedule shows the week, Proof prints last night on a
  paper strip, and Settings is 8 plain sections that save by themselves.
- Six themes: Midnight (now warm graphite), Carbon, Aurora, Ember, Tide and Dawn.
- A new mark and app icon. The tray icon shows the night as it runs.
- First run asks how this PC should end, when, and what starts it.

## Fixed

- Every Copy button works again.
- A First Light alarm always still wakes the PC, also with Stay asleep tonight on.
- A Wi-Fi timer the PC slept through starts when it wakes, for the rest of that
  night only.
- Blocked websites no longer stay blocked after a quit, a crash or a restart.
- You can restore Wi-Fi while a timer runs, without cancelling it. [How to put
  anything back by hand](RECOVERY.md).
- Damaged settings start in Test Mode with a message, and the old file is kept.

## Good to know

- Wi-Fi Guard is still **Experimental**. The router types were tested on
  simulated routers, not proven on real ones.
- Lights Out reads Windows Update. It never installs, delays or changes updates.
- Ctrl+Shift+S, P and W are off until you turn them on in Settings, App & Pro.
  Ctrl+Shift+X still cancels a running timer from anywhere.
- The Electron runtime is 45.8.1.
