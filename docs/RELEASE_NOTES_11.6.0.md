# Lights Out v11.6.0 (Windows)

Lights Out now controls your lights directly, on their own or on a schedule,
without a countdown. Schedules also keep a record of every rule, including the
ones that could not run.

## Light control

- **Lights page.** Each WiZ, Philips Hue or webhook light is listed with
  on/off, level, and warmth or colour where the bulb takes it. **All on** and
  **All off** act on the lights of the room you show. All on switches lights
  on with their own look.
- **Scenes.** There are five built-in scenes:
  - Night and Dim lower lights that are already on;
  - Bright and Off switch every light;
  - **Proof Foundry** is a cool teal on every colour light.

  **Save current as scene** keeps your own looks, up to 16, and you can rename
  or delete them. A saved scene can be set to change only lights that are
  already on. Scenes are part of settings export and import.
- **Light rules.** The Schedule page has a new **Light rules** section. A rule
  switches lights on, adjusts lights that are on, applies a scene or switches
  lights off, at a time on the days you choose. Up to 32 rules are allowed.
  - **Run light rules** is off until you turn it on.
  - Light rules show on the Schedule page's month planner, marked as light
    rules.
  - A light rule never starts a countdown or a power action.

If you go back to v11.5.2, it leaves light rules and saved scenes alone and
never turns a light rule into a countdown.

## Schedules: every rule leaves a record

In **Recent routine outcomes**:
- A rule that came due while the PC was asleep, or while Lights Out was closed,
  is listed as **Missed**, with the reason. It is never started late. Up to a
  day is listed. Light rules do the same.
- When two rules are due in the same minute, the first starts and the second
  is listed as **Skipped** ("A timer was already running").
- A rule whose countdown the PC slept through shows as **Missed**, not "Timer
  running".
- The list updates while the Schedule page is open, and gives its reasons in
  plain words.
- If a rule's history cannot be written, the next check tries that rule again
  instead of losing it.

A missed rule is told once: in the bell (and as a pop-up if the window is
open), and as a note at the top of the Schedule page until you dismiss it. Only
misses from the last 7 days are told.

## Imported calendars: a choice per calendar (behaviour change)

Each imported calendar (iCal, Google, Outlook, Calendly) now chooses what its
events with a trigger word do while Auto-start is on:
- **Start a Test Mode countdown**, the default;
- **Start a real countdown**;
- **Only list them**.

It also chooses its own ending: Shutdown, Sleep, Hibernate or No PC action.
The choice is in that calendar's settings on the Schedule page.

**This changes what an imported calendar does.** Until now those events
started real countdowns. After this update they start Test Mode countdowns
until you choose **Start a real countdown** for that calendar. Global Test
Mode still makes every run a test, and a settings import never turns a real
countdown on.

The Schedule page says what each imported event will do: "Will auto-start ·
Test Mode", "Will auto-start · Real" or "Listed only".

## New names on the screens

The screens now describe light control, schedules, Wi-Fi control and timers,
not only bedtime. Nothing they do has changed.
- **Tonight** is now **Timer**, and **Night Modes** is now **Modes**.
- On the Schedule page, **Bedtime rules** are now **Repeat rules**, **One
  night only** is **One time only**, and the month planner is **Plan by
  date**. The words that let an imported event start a countdown (such as
  lights out, shutdown or bedtime) are called trigger words; the words
  themselves have not changed.
- The time you pick when you first start Lights Out is your **lights-out
  time**, and its reminder is the **Lights-out reminder** (15 minutes
  before).
- **Autopilot Bedtime** is now **Autopilot**.
- The Timer page's plan reads **TIMER PLAN** (on the phone too), the
  Schedule page's next-run card reads **Next scheduled end**, and the
  phone's **Stop tonight's run** is **Stop this run**.
- On Proof, the streak line is the **Run streak** and the count is **Nights
  logged**. A mode card's button is **Use this mode**.
- A new install's starting repeat rule is called **Lights out** (it was
  **Bedtime**). A rule you already have keeps its name; you can rename it
  in the rule's editor.
- **Snooze limit per night** is now **Snooze limit per run**. It always
  counted the snoozes of one run; only the label changed.
- Sleep, Hibernate and Shutdown keep their names, and every line about
  Test Mode, cancelling and missed runs means exactly what it did.

## Fixes

- **Start countdown now** on the Schedule page's next-run card keeps a rule's
  Test Mode and its saved routine. In v11.5.2, with Test Mode off, it started a
  real countdown for a rule set to "Always use Test Mode" (or whose saved
  routine is in Test Mode), and ignored the routine. Auto-start always kept
  them.
- A Schedule rule set to **No PC action (lights only)** can be saved. Since
  v11.5.0 the editor offered that ending, but saving failed with "The schedule
  could not be saved".
- A run that will be a test no longer names a real action on the Schedule
  page.
- The Auto-start line names rules and calendars set to Test Mode as the
  exception, instead of saying every run ends in a real power action.
- The Schedule page shows an imported event's ending as Auto-start would run
  it, also for an older settings file with a legacy single-schedule action.

## Updating from v11.5.2

An installed copy updates from About › **Download verified installer**, once
The Proof Foundry's release record lists v11.6.0. Quit Lights Out and run the
installer. A portable copy updates with the portable ZIP. After the update,
check each imported calendar's choice on the Schedule page if you want its
events to start real countdowns.
