# Lights Out v11.8.0 (Windows)

Your receipts now say what Windows actually did, and none of them are thrown away.

v11.8.0 includes everything listed under "Unreleased (after v11.7.0)" in the
CHANGELOG (Clock Studio, Light looks, Studio Store, the screen map), plus the
changes below. The Android app is unchanged.

## Proof you can believe

- **Verified by Windows.** On every start, and every few hours while the PC
  stays on, Lights Out reads the Windows System event log for each real run
  still marked unverified. It reads the log only; it never runs a power action
  and never uses the network.
  - Shutdown and restart: Windows' own "shutdown.exe has initiated the
    shutdown" record (event 1074), the event log stopping cleanly (6006), and
    the next start (6005).
  - Sleep and hibernate: "The system is entering sleep" (Kernel-Power 42).
  - Log out: the user logoff notification (Winlogon 7002).
  The receipt then reads **Verified by Windows**, and keeps the Windows event
  record numbers so anyone can look them up in Event Viewer. Last night's card
  on Proof turns green.
- **Honest when it did not go to plan.** **Off · not a clean shutdown** when
  the PC went off but Windows logged no clean shutdown (it reports an
  unexpected shutdown at the next start). **Did not happen** when Windows
  logged no shutdown or sleep and kept running. **Too old to check** when the
  Windows log no longer reaches back that far (it keeps a few weeks). Lock is
  never checked: Windows does not log it there.
- Existing receipts are checked too, as far back as the Windows log reaches.
  The original command evidence is never changed.

## Nothing is deleted any more

- Earlier versions kept only the newest 100 receipts and deleted the oldest
  one with each new run. Now the newest 100 stay in `run-receipts.json` and
  older ones move into monthly archive files
  (`run-receipts-archive/YYYY-MM.json`) before they leave it, written and
  checked the same careful way. If an archive cannot be written, nothing is
  moved. Run Receipts, Copy proof, the full ledger export and the weekly recap
  include the archives. **Erase history** in Settings still erases everything,
  archives included.
- **Earlier nights, reconstructed.** Receipts deleted by earlier versions are
  gone, but the streak record kept every night's date, time and ending. Once,
  on the first start of 11.8.0, those nights come back in Run Receipts as
  **Reconstructed · summary only**. They are clearly labelled, are not counted
  as runs, are never "verified" and are never sealed into nightly proof.

## Fixes

- **Rehearse now** no longer leaves the Custom timer set to 1 minute. The
  rehearsal puts your plan back when it ends or is cancelled.
- **Schedule** no longer shows "starts in 22h 31m" when Auto-start is off. It
  says **Won't start: Auto-start is off**, and the note under it tells you when
  a rule is switched on but Auto-start is not.
