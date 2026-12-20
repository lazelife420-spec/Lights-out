# Wi-Fi timers v1 — plan

Status: **built (steps 1 to 3), not released, off by default.** Written
2026-12-06 after the owner asked for Wi-Fi timers alongside light rules.
`docs/LIGHT_CONTROL_V1.md` left Wi-Fi rules out of v1 "because unattended
network changes need their own safety review". This is that review. On
2026-12-07 the owner gave full control to make the feature production ready
while away, which accepts the recommended answer to every question under
Decisions and the guesses under "As built". Built on the branch
`claude/project-thread-dsvopy`, for the owner to review and merge. No real
router or webhook has been driven by it: like Wi-Fi Guard, real router
behaviour stays unqualified, and **Run Wi-Fi timers** is off by default.

## As built

- `wifiTimers.js`: validation, windows across midnight, the engine and its own
  recovery record (`wifi-timer-recovery.json`: timer, provider, device MACs and
  end time, never a credential). `test/wifi-timers.test.js` covers it with fake
  providers, including a restart in the window, a late end, a failed block and
  a failed restore.
- `main.js`: the one-minute check, startup restore, the IPC calls
  `get-wifi-timers`, `save-wifi-timers` and `set-run-wifi-timers` (primary
  window only), and the run/timer meeting rules.
- `renderer-wifi-timers.js` and a **Wi-Fi timers** section on the Schedule
  page under Light rules, with **Run Wi-Fi timers** (off by default). Outcomes
  show in Recent routine outcomes as **Wi-Fi blocked**, **Wi-Fi given back**,
  Failed, Missed or Blocked (QA).
- Decisions 1 to 5 follow the recommended answers.

- Step 3: `scripts/wifi-timers-electron-proof.js` runs the real app with a
  throwaway profile and the QA power lock against a simulated webhook on
  loopback. A LAN webhook is refused in the QA launch; a timer made in the
  Schedule editor blocks only its chosen device at its minute; a restart
  inside the window keeps the block and sends nothing; the relaunched app
  gives Wi-Fi back at the end and clears the record. It is a required lane of
  `scripts/e2e-runner.js` (about 9 minutes). It passed 5 of 5 checks from
  source on Linux (xvfb, gnome-keyring) on 2026-12-08; the packaged Windows
  run is still to do.

Guesses made while building (accepted with the owner's full-control go-ahead
on 2026-12-07; listed so they can be changed):
- **Devices are owned one by one.** A device blocked by a run and a timer, or
  by two timers, comes back only when no owner holds it any more. A run's
  restore skips a timer's devices, and a timer's end skips a run's. A run whose
  devices are all held by a timer sends nothing. The run's receipt does not yet
  say "Wi-Fi: held by the … timer"; only the startup log does.
- **Each timer picks its devices** from the MACs already listed in Wi-Fi Guard
  (at least one, at most 32). A device must be listed there to be saved.
- **A window lasts 5 minutes to 16 hours.** Up to 16 Wi-Fi timers.
- **Ends run even while Run Wi-Fi timers is off**, and turning the switch off
  gives Wi-Fi back at once.
- **Restore internet** (Settings) ends every timer window early, too.
- **Quitting Lights Out keeps a timer's block**, on purpose (decisions 1 and
  4): the record stays, and the next launch or wake gives Wi-Fi back once the
  window has ended. A first version restored on quit; the step 3 proof showed
  that a restart inside the window then undid the block, so it was changed.
  (A run's own block is still restored on quit, as before.)
- A timer needs Wi-Fi Guard **set up** (a router or webhook), not switched on:
  Wi-Fi Guard's own switch still only controls blocking during a run.
- **QA, proof and installer launches reach only a webhook on loopback**
  (127.x, ::1, localhost), the same rule light rules follow, so the proof can
  drive a simulated webhook. Any router or LAN webhook makes the occurrence
  **blocked**, and such a launch never restores through one either.
- Settings saves and the generic settings call never change timers or their
  switch; only the timer calls do. An import keeps valid timers and turns
  Run Wi-Fi timers off.

## What a Wi-Fi timer is

A Schedule entry that blocks Wi-Fi for a window and then gives it back:

- a name, a start time and an end time (the end may be the next morning),
  weekly, monthly or on one date, like timer and light rules;
- it uses the provider and devices already set up in Wi-Fi Guard (TP-Link,
  ASUS, Netgear, or your webhook), and blocks only the chosen devices;
- it never starts a countdown and never touches PC power or lights.

Example: "School nights: block the kids' tablets 21:00 to 07:00, Sun to Thu."

A **Run Wi-Fi timers** switch, off by default and separate from Auto-start and
Run light rules, decides whether they run. They live in their own settings key
(`wifiGuard.timers`), never in `calendar.builtin.rules`, which v11.5.2 reads as
Shutdown timers.

## Why it is not just "light rules for Wi-Fi"

Wi-Fi Guard today has one owner for a block: the run. Its lifecycle
(`wifiGuardLifecycle.js`) keeps every block it made in one pending set, and:

1. a run's completion waits until **every** pending block is restored, and
   blocks the power action if one is not (`main.js`, "Power action blocked:
   Wi-Fi Guard restoration is unconfirmed");
2. a new block is refused while any other block is pending.

A scheduled block put in the same set would therefore stop every bedtime
shutdown during its window, and a run's restore could undo the schedule's
block in the middle of the night. So Wi-Fi timers need a second owner with its
own record, and clear rules for when the two meet.

## Proposed design

- **Its own lifecycle and recovery record.** A second `createLifecycle` with
  its own journal (`wifi-timer-recovery.json`, credential-free like today's).
  A run's completion and power gate look only at the run's own blocks.
- **A run inside a window does not block or restore Wi-Fi.** The timer already
  blocks the same devices and owns the restore. Its receipt says
  "Wi-Fi: held by the School nights timer".
- **A window that starts during a run** blocks as usual. When the run ends,
  its restore does not undo devices the timer is blocking (the same rule the
  Content Blocker uses for its schedules).
- **Start: on time, or late on wake (changed in 11.9).** The same one-minute
  check as timer and light rules. If the PC was asleep or Lights Out was
  closed at the start, the next check (wake or launch) blocks the chosen
  devices for the rest of that window only, recorded as **started late on
  wake**. Never after the window has ended, and never with less than 5
  minutes of it left: that is still recorded as missed. Only the chosen
  devices lose internet, never this PC (decision 2).
- **End: always, even late.** Restoring is the safe direction. If the PC was
  off or asleep at the end time, the next launch or wake restores at once,
  through the existing startup recovery. A failed restore is retried every
  minute and shown on the Devices page and Schedule page until it works or
  the user presses Restore internet.
- **Every window has an end**, at most 16 hours after its start. No
  open-ended block.
- **Claimed in the routine ledger** before any network request, with outcomes
  in Recent routine outcomes: blocked, restored, partly restored, failed,
  missed, skipped.
- **QA, proof and installer-verification launches never change the network.**
  The occurrence is recorded as blocked.
- **Imports bring Wi-Fi timers in with Run Wi-Fi timers off.**
- Real router and webhook behaviour stays unqualified, as for Wi-Fi Guard
  today. The UI says so; tests are unit tests with fake providers, plus an
  Electron proof against a loopback webhook.

## Decisions for the owner

| # | Question | Recommended answer |
| --- | --- | --- |
| 1 | While a Wi-Fi timer is blocking, may a bedtime run still shut the PC down? | **Yes.** The timer's block is kept on purpose and restored at its end (or the next launch). Only a run's own unconfirmed restore blocks its power action. |
| 2 | May a Wi-Fi timer use the **Wi-Fi adapter** provider (turn this PC's Wi-Fi off)? | **No, not in v1.** For hours it would cut this PC's internet, the WiZ and Hue lights it drives and the phone link, and a shutdown in the window leaves the adapter off until the next launch. Routers and the webhook only. |
| 3 | PC asleep or Lights Out closed at the start time: block when it wakes inside the window? | **Yes, since 11.9** (owner decision 2026-12-17, replacing "No"). Block for the rest of that window only, logged "started late on wake". Never after the window ends; under 5 minutes left is missed. |
| 4 | PC off at the end time? | **Restore at the next launch or wake**, at once. |
| 5 | Where does it live? | A **Wi-Fi timers** section on the Schedule page, under Light rules, with the same card grammar. Set-up (provider, devices) stays in Settings › Blocking › Wi-Fi Guard. **Since 2026-12-19** both are on the **Wi-Fi** page in the main menu, where Wi-Fi timers are called off-times. |

## Build order

| Step | What | Size |
| --- | --- | --- |
| 1 | Model and engine: `wifiTimers.js` (validation, windows across midnight, start and end occurrences), the second lifecycle and journal, the run/timer meeting rules, the QA gate. Unit tests with fake providers, crash and restart cases. | M |
| 2 | Schedule page section, IPC, Run Wi-Fi timers switch, outcomes, import rule, smoke checks. | M |
| 3 | Electron proof against a loopback webhook: a window blocks and restores, a run inside a window leaves it alone, a restart in the window restores at the end, a QA launch changes nothing. | S |
