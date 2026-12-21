# v11.9.0 owner field tests: one night asleep, and the router

Two tests that no simulator can do. Both were left out of every earlier
check (`HARDWARE_CHECK_RESULTS_11.7.0.md`: sleep, overnight and Wi-Fi were
never run or were blocked). The Show HN post (`SHOW_HN_2027-01-03.md`) leads
with "see what woke your PC", so test A has to pass before it goes up.

Nothing here is run by Claude or by a script on its own. You start each step.

## Before you start (5 minutes)

1. Save your work. Test A really puts the PC to sleep.
2. Use the 11.9.0 build you will publish. Write its version and SHA-256 here:
   `__________`
3. Copy `electron\scripts\collect-wake-evidence.ps1` to your Desktop. It only
   reads: Windows' own sleep and wake records, `powercfg`, and the newest
   Lights Out receipts. It changes nothing.

## A. One night asleep (start before bed, read in the morning)

What it proves: the PC sleeps at the time you set, Morning Proof says when
it woke and why, in the same words Windows used, and Stay asleep tonight keeps
a wake timer from waking it.

1. [ ] **Plant a known wake.** In an admin PowerShell, make a wake timer for
   3:00 AM that does nothing but wake the PC:

   ```powershell
   $a = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '/c exit'
   $t = New-ScheduledTaskTrigger -Once -At ((Get-Date).Date.AddDays(1).AddHours(3))
   $s = New-ScheduledTaskSettingsSet -WakeToRun
   Register-ScheduledTask -TaskName 'LO-WakeTest' -Action $a -Trigger $t -Settings $s
   ```

   Windows must also allow wake timers: Power Options > Advanced > Sleep >
   Allow wake timers = Enable (on battery and plugged in). Write what it was so
   you can put it back: `__________`
2. [ ] **Night 1, Stay asleep tonight OFF.** Start a Timer ending in **Sleep**
   (not Test Mode) for 10 minutes from now. Leave the mouse alone.
3. [ ] **Morning 1.** Open Lights Out before anything else.
   - Proof shows the sleep as checked against Windows' log.
   - Free: the time the PC woke (about 3:00 AM).
   - Pro or trial: "what woke it" names **LO-WakeTest** (a wake timer), not
     Unknown. If Windows recorded no cause, it must say Unknown, never guess.
   - Run `collect-wake-evidence.ps1`. `wakes.txt` should show the same wake
     time and `WakeTimerOwner` naming the task. Write any difference here:
     `__________`
4. [ ] **Night 2, Stay asleep tonight ON** (Pro or trial). Re-arm the task for
   3:00 AM (run step 1's `$t` line with tomorrow's date and
   `Set-ScheduledTask -TaskName 'LO-WakeTest' -Trigger $t`). Turn off any
   **First Light** alarm for this night: while one is set, Windows can't spare
   it alone, so Lights Out leaves wake timers on and holds only devices. Turn on
   **Stay asleep tonight**, then start the same Sleep timer.
5. [ ] **Morning 2.** The PC should not have woken at 3:00 AM. Proof says so,
   and the run's receipt says what Stay asleep tonight held back. Run the
   collector again. Power Options > Allow wake timers must be back to what you
   wrote in step 1 (Lights Out puts it back when the PC wakes).
6. [ ] **Stop it waking this PC** (Pro, optional). After morning 1, press it on
   the named task. Windows asks first. The task's "Wake the computer to run
   this task" box must be off afterwards, and **Undo** must turn it back on.
7. [ ] **Clean up.** `Unregister-ScheduledTask -TaskName 'LO-WakeTest' -Confirm:$false`
   and put the wake-timer setting back.

**Pass:** mornings 1 and 2 match the collector's files, nothing says "none"
or a cause Windows did not record, and the PC slept through night 2.

## B. Router: Wi-Fi off-times on the real gateway (15 minutes, evening)

What it proves: Wi-Fi Guard and Wi-Fi timers turn one device's internet off
and back on through your **Hitron CGNM-2250** (the driver has never touched a
real gateway; `docs/WIFI_GUARD_ROUTERS.md`). Use a spare phone or tablet, never
this PC.

1. [ ] **Read only first.** Wi-Fi page > router **Hitron** > **Check router**.
   It signs in, reads Device Filter and changes nothing. Write what it said:
   `__________`. If it says Lights Out can't block here (for example Device
   Filter is already in use or set to Allow Listed), stop: that is the result.
   Note it and use the webhook route instead.
2. [ ] **Turn off now.** Pick the spare device. Press the big button. The page
   says **off** only after the router confirms. On the device, a web page must
   fail to load within a minute. In the router's own admin page, Device Filter
   shows a rule named **LightsOut** plus four MAC digits, and nothing else of
   yours changed.
3. [ ] **Back on.** Press it again. The device loads pages again. The
   LightsOut rule is gone and Device Filter is back to **Allow All** (if no
   other LightsOut rules are left).
4. [ ] **Off-time.** Turn on **Run Wi-Fi timers** and add an off-time for the
   device starting 3 minutes from now, 5 minutes long. It goes off at the
   start and comes back at the end without you touching anything.
5. [ ] **Restart inside the window.** Repeat step 4 and quit Lights Out in the
   middle. The device stays off (a quit keeps a timer's block). Start Lights
   Out again before the end; the device comes back at the end.
6. [ ] **Private address.** If the device uses a private (random) Wi-Fi
   address, the page should warn you that the block follows that address.
   Note whether it did: `__________`
7. [ ] **Signed out.** If you were signed in to the router in a browser,
   Lights Out signed you out (Hitron allows one admin at a time). That is
   expected.

**Pass:** steps 2 to 5 behave as written, and the router shows only Lights
Out's own rule while a block is on. **If anything stays blocked**, restore it in
the router's Device Filter page by hand and write down what the app said.

## Send back

- The ticks, and the notes in the blanks.
- The two evidence folders from your Desktop (or just their `SHA256SUMS.txt`).
- A screenshot of Morning Proof on morning 1 and of the Wi-Fi page in step 2.

After A passes, the Show HN post can say "see what woke your PC" without a
hedge. After B passes, Wi-Fi off-times can drop the "never tried on a real
gateway" line in `WIFI_GUARD_ROUTERS.md` for Hitron.
