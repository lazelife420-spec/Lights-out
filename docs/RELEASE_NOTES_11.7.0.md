# Lights Out v11.7.0 (Windows + Android)

One tap puts the whole house to bed, and you can prove it happened.

v11.7.0 starts the timer, sets the lights and pauses chosen devices' Wi-Fi in one
tap, and keeps a signed receipt for every night that anyone can check
offline. The Android app moves to 11.7.0 as well.

## Whole house in one tap

- **Whole-house Modes.** A **Whole house** section at the top of Modes. One
  tap starts the timer and, for that run, sets a light scene and (if you
  choose) blocks your Wi-Fi Guard devices. Wi-Fi comes back when the timer
  ends or is cancelled, and the power action waits until Wi-Fi is confirmed
  back. Starts with three presets (Quiet Evening, Movie Night, All Off); edit
  them or keep up to 8. Test Mode never blocks Wi-Fi.
- **Sunset light rules.** A light rule can run at sunset or sunrise, up to
  3 hours before or after, so the lights warm as it gets dark all year.
  Sunset is worked out on your PC with no network.
- **Wi-Fi timers** (off by default, not yet tested on a real router). Block
  chosen devices for a window, through your router or a webhook, and give
  Wi-Fi back at the end. **By device** lists each device with its off-times;
  give it a name ("Sam's tablet") or add an off-time for just that device.

- **Quiet House and School Night Modes are ready.** Quiet House sets night
  lights, turns the house's Wi-Fi Guard devices off until 07:00, then sleeps
  the PC after 30 minutes. School Night adds the guided wind-down and blocks
  distracting websites for the run, then shuts down; its Wi-Fi block lives on
  the router and ends by itself at 07:00, even with the PC off.
- **Routers that confirm.** Wi-Fi Guard says "blocked" only when the router
  confirms it. New: **Hitron gateways** (Shaw, Rogers and other ISPs), using
  the gateway's own Device Filter without touching rules you made. Netgear
  and ASUS are rebuilt on their real local APIs and read back every change.
  **Check router** signs in and reads, changing nothing. TP-Link has no
  local API that can confirm a block, so use a webhook there.
- **Hue Bridge rules** (off by default). **Also on the Hue Bridge** keeps
  simple weekly and one-time light rules on the bridge itself, so Hue lights
  go out on time with the PC off.
- **Calendar sign-in.** **Sign in with Google** and **Sign in with
  Microsoft** read your own calendar and stay signed in. It switches on once
  the app IDs are registered (docs/CALENDAR_SIGN_IN_SETUP.md); iCal links
  work meanwhile.

## Proof you can check yourself

- **Nightly proof.** The Proof page keeps one signed receipt per night: timer
  runs, lights off, Wi-Fi blocked and restored, and schedule rules that ran or
  were missed. Nights are chained, so a removed night shows. **Export proof**
  saves a file anyone can check with `ssh-keygen -Y verify`, no Lights Out
  needed. Windows power outcomes are stated as unverified.
- **Checking a release.** `docs/VERIFYING_A_RELEASE.md` explains how to check
  the download's SHA-256, the owner's signature on `SHA256SUMS.txt`, the
  reproducible-build check and the Reality Gate receipt. The installer is not
  Authenticode-signed, by choice: SmartScreen will still warn.

## Timer

- **Live ring.** The big Timer ring shows the real plan at a glance, and you
  can drag the next Schedule start around the ring to move it (with a
  confirm).
- **Still here?** (Settings, off by default). If you are using the PC as a
  run enters its last minute, the run pauses instead of ending under you.
  Once per run, and written on the run's receipt.
- **Weekly recap.** Routine > This week counts missed runs, light schedule
  results, snoozes and pauses from your receipts. An opt-in Sunday
  notification sums up the week.

## Phone

- **Secure pairing.** The phone no longer carries the PC's master pairing
  secret. It gets its own derived key and answers a challenge to log in;
  short codes are single use and last 10 minutes. A paired phone moves to the
  new key the next time it opens the control page. An old pairing link or an
  older Android app still works, but it sends the old secret once more, so
  Phone Companion settings on the PC then ask you to update or re-pair that
  phone.
- **Android: Timer on the lock screen.** A running Timer shows in full on the
  lock screen with Pause/Resume, +5 min and Cancel, on a silent channel.
- **Android: Clock Studio.** Design the Timer clock on the phone, save up to
  24 faces, and share them with the PC both ways.

## Smaller changes

- Clock Studio on the PC is easier to find, keeps the preview in view, has
  **Save changes**, and asks before discarding edits.
- First-run setup, the Timer page and wording polished; sentence case
  throughout.
- Autopilot keeps its start on the wall clock across sleep and time zone
  changes. Electron 43.9.1 with security fixes; `npm audit` is clean.
- Update downloads no longer fail on a slow disk: only waiting on the
  network counts toward the stall limit.

## Known limits

- Hitron support was built against a real CGNM-2250 gateway. Netgear and ASUS are built on their documented local APIs but not yet
  tried on a real router. TP-Link: use a webhook.
- Sleep and Hibernate results depend on Windows and the PC's firmware.
- The Android app is a debug-signed build until production signing is done.

Full detail: [CHANGELOG.md](../CHANGELOG.md).
