# v11.8.0 owner hardware check

This is the only step before tagging v11.8.0, which ships free. It replaces the never-run 11.7.0 check.

**Time:** about an hour one evening, plus your normal night.

**What it does to your PC:**
- It really sleeps and shuts the PC down, so save your work first.
- It blocks one spare device on your router for a few minutes.
- It turns your lights on and off.
- It uses your normal Lights Out data. The upgrade only adds files: older receipts move to `run-receipts-archive`, and nothing is deleted. A copy taken 2026-12-17 is in `Projects\Qualification\Lights-Out\user-data-backup-20261217`.

**To go back:** quit 11.8.0 and start your installed 11.6.0 as usual.

## Setup (5 minutes)

1. Quit Lights Out 11.6.0: tray icon > Quit. If it's still running, 11.8.0 will just bring the old window forward.
2. Unzip `Lights-Out-Portable-v11.8.0-win-x64.zip` (built locally, SHA-256 `3c2b1db1…6ff5`) from `Projects\Worktrees\Lights-Out\lo-11.8.0\dist-native\` to any folder.
3. Run `Lights Out.exe`. The footer should say v11.8.0.

## Checks

Tick each box, or write what went wrong.

1. [ ] **Receipts.** Proof says last night was "Verified by Windows". Full ledger shows the archive line and the reconstructed nights from June.
2. [ ] **Sleep.** Set a 2-minute Timer ending in Sleep. The PC sleeps. After wake, the receipt shows "Verified by Windows" within a few minutes.
3. [ ] **Hibernate.** Same, ending in Hibernate. Your PC has hibernate off, so the app must say it is blocked and not pretend.
4. [ ] **Lights (WiZ).** Lights page: All on, All off, level, warmth. Then make a light rule 2 minutes out and check that it fires.
5. [ ] **Router.** Wi-Fi Guard > Hitron > **Check router**. It only reads. Then block one spare device (not this PC). The app should say "blocked" only after the router confirms, and the device should really lose internet. Restore it and check it's back.
6. [ ] **Quiet House Mode.** Start it at a time the PC may sleep. The lights should dim, the device should be blocked, and the PC should sleep after 30 minutes. The device should come back at 07:00 (or restore it by hand).
7. [ ] **Phone already paired (blocker).** Open your paired phone. It must still start, pause and cancel the timer, or clearly ask you to re-pair. "Connecting…" forever is a fail.
8. [ ] **Fresh pairing (blocker).** Pair by QR, or by short code. A short code must fail if it's reused.
9. [ ] **Overnight.** Use Lights Out normally tonight. In the morning, Proof should be green, and the night should be sealed after noon.

## Send back

- The list with ticks or notes.
- A screenshot of anything that failed.
- Your router make and model, if step 5 failed.

Then say "hardware check passed". After that, these steps are yours only:
1. Make and pin your release key (about 2 minutes).
2. Push the branch and tag `v11.8.0`.
3. Sign the checksums.
