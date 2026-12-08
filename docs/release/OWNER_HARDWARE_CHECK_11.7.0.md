# v11.7.0 owner hardware check

The only step left before tagging v11.7.0. Everything else (tests, lint,
packaging, docs) is done in CI. About 1 evening plus one overnight run.

Use the CI build of `main` (Actions > Lights Out CI > latest run on `main` >
artifact `lights-out-windows`; the portable ZIP is easiest. Tick a box,
or write what went wrong next to it. A failure is fine to report; it just
means a fix before the tag.

## PC power (real, so save your work first)

- [ ] **Sleep.** Timer, 2 min, ending Sleep. PC sleeps. On wake, the receipt
      says Sleep was requested.
- [ ] **Hibernate.** Same with Hibernate. If Windows has hibernate off, the
      app should say it is blocked, not pretend.
- [ ] **Overnight.** Leave a real schedule rule for a time you are asleep.
      Next morning: Proof page shows last night sealed, and **Export proof**
      file checks with `node scripts/verify-night-proof.js <file>`.

## Lights

- [ ] **WiZ bulbs.** Lights page: All on, All off, level, warmth. A light
      rule 2 minutes from now fires.
- [ ] **Sunset rule.** Set your place on Schedule > Light rules; the shown
      sunset time matches your weather app within a few minutes.
- [ ] **Hue** (only if you have a bridge): one bulb on/off from Lights. Then
      turn on **Also on the Hue Bridge**, make a weekly off rule 3 minutes
      out, quit Lights Out: the lights still go off.

## Wi-Fi (your router)

- [ ] **Check router.** Wi-Fi Guard > your router (Hitron, Netgear or ASUS)
      > **Check router**. It signs in and reads, and changes nothing.
- [ ] **Wi-Fi Guard.** Add one spare device (not this PC). Block it: the app
      says "blocked" only after the router confirms. Check it really loses
      internet, then restore it and check it is back. Any rules you made in
      the router's own settings are still there afterwards.
- [ ] **Wi-Fi timer.** Turn on **Run Wi-Fi timers**, make a 5-minute window
      for that device. Blocks at the start, back at the end.
- [ ] **Whole-house Mode.** Modes > Whole house > a preset with lights and
      that device, ending Lock, with Test Mode on (Modes have no "no PC
      action" ending; Test Mode keeps the Lock from happening but also keeps
      Wi-Fi on, so for the Wi-Fi part turn Test Mode off and cancel well
      before the end). Lights change, device blocked; cancel the timer and
      the device comes back. The lights stay as the Mode set them.
- [ ] **Quiet House** (real, the PC sleeps): start it at a time the PC can
      sleep. Night lights, the device is blocked, the PC sleeps after 30
      minutes, and the device comes back at 07:00 (or restore it by hand).

If your router is not supported, write its make and model here: ________

Claude's run on 2026-12-08 found the home router is a Hitron gateway
(web server GoAhead-Webs). At that time v11.7.0 had no Hitron support; PR 66
(merged before the tag) adds it, so re-run the Wi-Fi checks above on the
Hitron with the current `main` build. The lights half of Whole-house Mode
passed on the real WiZ bulb. Full results:
`docs/release/HARDWARE_CHECK_RESULTS_11.7.0.md`.

## Phone

**Release blockers: do not tag v11.7.0 until both pass.** Secure pairing
changes how every phone logs in and has not met a real phone yet.

- [ ] **Upgrade an already-paired phone (blocker).** Before installing the
      11.7.0 build, check the phone still controls the PC on 11.6.0. Install
      11.7.0 over it (same profile, do not re-pair). Open the phone: it must
      keep working (start, pause, cancel the timer) or clearly ask to
      re-pair. Silent failure or "Connecting..." forever is a fail.
- [ ] **Pair a fresh phone (blocker).** On the 11.7.0 build, Phone Companion
      > pair a phone that was never paired, by QR. Control the timer from it.
      Then pair by short code: it works once, and the same code fails if
      reused or after 10 minutes.
- [ ] **Lock screen** (APK in the same run's `lights-out-android-debug-qa` artifact). Start a phone
      Timer, lock the phone: countdown, Pause, +5 min, Cancel all work, no
      sound.
- [ ] **Clock Studio on the phone.** Change a colour with the picker, save a
      face, share it to yourself, open it on the PC.

## When it all passes

Tell Claude "hardware check passed" (with any notes). Then, yours only:

1. One time: make your release key and pin it
   (`electron/release-signing/README.md`, about 2 minutes).
2. Tag `v11.7.0` on `main` and push the tag; CI builds and publishes the
   release.
3. Sign the checksums: `node scripts/release-signature.js sign <folder>
   --key <your key>` and upload `SHA256SUMS.txt.sig` to the release.
