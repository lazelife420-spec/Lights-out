# Lights Out v11.5.0 (Windows)

A new ending that leaves your PC alone, a limit on snoozing, and a safety fix
for Lock. This is a Windows release. The Android app is unchanged since
v11.4.0.

**Safety fix: Lock no longer turns into Shutdown.** In earlier versions,
choosing **Lock** on Tonight and then saving Settings stored an empty ending,
and an empty ending ran as **Shutdown**. The Settings list now includes Lock,
and saving never writes an ending the list does not hold. If you use Lock,
please update.

**New ending: None (No PC action).** The timer just ends. Lights you set up
still dim and switch off, and Windows is never asked to do anything: no
shutdown, sleep, lock or log-out. There is no last-minute warning, no
unsaved-work check, and it adds nothing to your streak or bedtime estimate.
Pick it from the **None** chip on Tonight, in Settings, or for a Schedule rule.

**Snooze limit per night.** Settings → Accountability → **Snooze limit per
night**: after 1, 2, 3 or 5 snoozes, Snooze is refused for the rest of that
night's run on this PC, the phone, the tray and family control. It is off by
default, Cancel always works, and it applies in Test Mode too. The count comes
from the night's receipt, so restarting the app does not reset it. A refused
snooze now says why instead of showing "Snoozed".

**Small windows.** With six endings, the Ending row stays on one line at the
900×640 minimum window, so the readiness strip is never pushed under the footer.

Assets: `Lights-Out-Setup-v11.5.0.exe`, `Lights-Out-Portable-v11.5.0-win-x64.zip`,
`SHA256SUMS.txt`, `BUILD-MANIFEST.json` and `WINDOWS-VERIFICATION.json`. Both
packages are unsigned.
