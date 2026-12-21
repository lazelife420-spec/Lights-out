# Changelog

## v11.9.0

### Phone: the PC timer in your notifications

- Leave the Lights Out phone app while a PC timer runs and the timer stays in
  your notification shade and on the lock screen, with **Snooze +5 min** and
  **Cancel**. A refused snooze says so and keeps the real end time. It stops by
  itself when the run ends. Turn it off from the phone's menu.

### Wi-Fi has its own page

- **Wi-Fi is in the main menu.** One page says whether the internet is on or
  off for your devices, with one big button to turn it off now and back on.
- **Setup is three steps**: pick your router, sign in, choose the devices.
  Lights Out fills in the router's address, and **Find devices** now also finds
  phones and tablets that were quiet, shows the names your router knows, and
  leaves the router itself out of the list.
- **One switch turns them off every night**, and the off-times (Wi-Fi timers)
  are on the same page. Settings and Schedule link to it.
- Nothing changed about what counts as off: Lights Out says so only when the
  router confirms it. Wi-Fi control is still **Experimental**.

### Free does more, and Pro fixes the wake-ups

- **When my download finishes** and **When an app closes**, both free, on the
  Timer page. Lights Out keeps the PC awake until then, starts a short timer
  you can still cancel, and ends the way you chose. A download counts as
  finished after two quiet minutes; streaming counts as downloading. It reads
  only how much arrives and which programs have a window, never what it is.
- **Stop it waking this PC** (Pro). When Morning Proof names a device or a
  scheduled task, one press turns off its permission to wake the PC. Windows
  asks first, and Lights Out says "stopped" only when Windows reads back that
  way. Settings › Automatic lists what can wake the PC and what you stopped.
  Putting it back is one press and never needs Pro. Windows Update and your
  First Light alarm are left alone.

### A timer knob you can turn

- **The Timer dial is now a heavy machined knob.** Turn it in 5-minute clicks,
  or hold Shift for single minutes; flick it and it spins on to a click. It
  stops dead at 1 minute and 8 hours. The mark points at the time the timer
  would end, and the amber light drains and dims as a run gets close.
- **The ring is a clock, and now it shows it.** A small NOW pointer marks the
  present time; the amber arc runs from there to the end.
- **Click a time on the ring to end then.** Point at the ring to see the time,
  click, and the knob turns to it and holds that time until you press Start.
  While a timer runs, two dots show when wind-down and the last warning come;
  point at one to read its time.
- **Scenes behind the clock and around the dial.** Put the moon, dunes, an
  aurora, enamel, copper or embers on the timer's glass, and walnut, black
  marble, city lights, a night sky and more around the dial. Or use your own
  picture in either place; it is shrunk and kept on this PC. The picture button
  at the ring's lower left opens all of it.
- **Real watch faces.** Eight dials for Analog and Hybrid: bars, minutes,
  Arabic, Roman, diver, pilot, railway and open gears, with five pairs of hands
  and five glow colours. The hands catch the light as they turn. Nine
  ready-made looks set face, hands, glow and scene in one press. Faces with
  your own dial or marker colour stay as you made them.
- **Open a watch face file.** Clock Studio opens faces saved in Google's Watch
  Face Format (watchface.xml, or the .zip, .apk or .aab it was saved in): hands,
  pictures, shapes, text, date and moon carry over, and the spots for watch apps
  show tonight's timer. It tells you what was left out. Nothing in the file runs.
- **WebP pictures** now open wherever a picture can be picked.
- **Set the time without dragging.** Click the glass, or just type, to enter
  hours and minutes. Scroll and arrow keys move 5 minutes (Shift for 1), Page
  Up and Page Down an hour. Keys for 15m, 30m, 1h and 2h sit under the knob,
  with your next scheduled end when it is within 8 hours.
- The old hidden halves of the ring (left for minutes, right for hours) are
  gone. On the focused dial, number keys now type a time instead of starting a
  preset.
- Midnight, the default look, is now warm graphite with a champagne accent. An
  accent you picked yourself is kept.
- **Every page is built around one big thing:** the dial on Timer, lit windows on
  Modes, the week's nights on Schedule, a paper receipt on Proof, a mixing desk
  on Lights, and plain topics on Settings.
- **The last minute happens on the dial.** On the Timer page the warning no
  longer covers the countdown with a box, and Last Light is the same dial going
  out.
- **Preset Modes are drawn as half dials** that show their length at a glance, in
  place of small line drawings. Opening one lists the others beside it.
- **Forms open where you pressed.** New house mode and Add rule appear at the top
  of their list, and Schedule's tabs no longer float over the rules.
- **The smallest window keeps things together:** six lights and three house Modes
  stay side by side. The mini window no longer covers +15m with a message.
- **The dial's ring and the Schedule week follow the theme's colour** too.
- **The light theme's running timer and mini window** now match the dark one: every key looks like a key,
  and the dial is no longer crowded.
- **The first screen after setup** shows the whole dial, and Your first night sits right under the start button.
  The dial stays in view while you scroll.
- **All six themes get the new look.** Carbon, Aurora, Ember and Tide each light
  it with their own lamp colour, and Dawn puts the same dial on a pale panel.

### Plainer about what happened

- **A paid key is much harder to lose.** It still saves and still works when the
  trial's own files are damaged, or came from another Windows. The Pro file has a
  second copy on this PC.
- **The trial is fairer.** A blocked Windows tool no longer reads as "trial
  already used", and a clock set ahead by mistake no longer ends it for good.
- **A timer that was missed is reported** also when the PC restarted before
  Lights Out opened. If the PC was off at that time, nothing is said.
- **The morning note says it when Windows recorded no sleep**, and a sleep hours
  later is no longer taken for the timer's.
- **Checking what can wake the PC no longer holds up the window.** "No wake
  timers" is said only when Windows says so.
- **Restore Wi-Fi without cancelling.** While Wi-Fi Guard holds a block, the
  running timer shows a Restore Wi-Fi button. The timer keeps going and Wi-Fi
  stays on for the rest of that run. The button is still there after the window
  reloads.
- **Mode cards name what they touch:** the lights and the devices, not just
  "Lights" and "Wi-Fi".
- **The tray and Nightly proof no longer keep saying Wi-Fi is blocked** after
  you restore a block kept from an earlier run.
- **Arrow keys in the look panel** move through the choices; they used to change
  the timer behind it as well.
- **A recovery guide** ([docs/RECOVERY.md](docs/RECOVERY.md)) says how to get
  Wi-Fi, websites and wake settings back by hand, and what each part needs.
- **A night in Nightly proof says what Windows says about it:** Windows
  confirmed, Ended, unconfirmed, Did not happen, or Cancelled. It used to say
  "Ran" beside a grid that had not confirmed it.
- **A cancelled run's receipt shows how long it really ran.** Every cancel was
  saved as if no time was left, so a run stopped after seconds said it ran in
  full. Older cancelled receipts now show the planned length instead.
- In Test Mode the Start button reads "Start test run" and says it only
  pretends. Pro extras on the Timer page are marked Pro until you have it, and
  Stay asleep tonight says what it does. Whole-house Modes say when Wi-Fi comes
  back.

### The Timer page is one plan

- **One Start button.** Pick what to run at the top (a whole-house Mode or just
  this PC), turn the dial, pick how it ends, press Start. The page had two Start
  buttons with two separate plans: with the dial at 1 hour, Put the house to bed
  still ran the Mode's own 30 minutes. It now runs what is on screen, and the
  saved Mode keeps its own time.
- **One set of time presets**, the keys under the dial. They set the time; only
  Start starts. The six Quick start buttons that started a run at once are gone.
- **One video button.** When my video ends used to be there twice. How long to
  wait after it is under More ways to set it, with the exact length, a set time
  and the guided countdown.
- The first-night guide shows the next step only, and last night is one line.
- **Fixed:** a set time more than 24 hours away ran for 24 hours instead of
  ending at the date shown. Start now refuses it and says why.
- **Fixed:** Schedule said Auto-start is off in two places at once.
- **Fixed:** every Copy button works again (receipt, ledger, weekly report, phone
  link, clock face, closing scene). They had failed since 11.1.3, when the app
  turned off all web permissions for its own pages.
- **Fixed:** the Test Mode or Real sign faded to about half strength during a
  run. It now stays at full strength.
- **Fixed:** the extra-snooze warning said a partner would be told even when none
  was set up, and said tomorrow starts earlier. It now names the friend only if
  one gets the message, and says how much shorter tomorrow's timer will be.
- Emergency Override is now **Stay up and log it**, in plain words. It asked for a
  reason that was never saved; that box is gone.
- **Fixed:** pop-up messages covered the page. They now sit on the bottom bar.
- The mini window and the full screen clock have the same machined knob, and the
  words on the glass no longer overlap when the timer is paused.

### 22 problems found and fixed

**A run you can see and trust**

- **The final warning comes to the front.** It opened in the window even when that
  was in the tray or behind a full screen film, where nobody saw it. It now rises
  above other windows without taking the keyboard, then goes back.
- **Settings said the warning came after zero.** It opens before the end, and at
  zero the action runs. The sentence now says so.
- **"Snoozed" is only said when it is true.** With a snooze limit reached, the
  shortcut, tray, taskbar and phone still reported a snooze. They now say it was
  refused, and when the action runs.
- **A long warning no longer skips the wind-down.** If the warning was a quarter of
  the run or more, Wi-Fi, websites, volume and Night Light never started.
- **After a crash or restart** Lights Out says the run was cut off, or did not
  happen, even when it starts in the tray. Resume leaves at least a minute.
- A window that crashes is opened again, and the timer keeps running.
- Setting the PC clock back no longer makes a run longer. A paused run reminds you
  after 15 minutes, then every hour.

**Harder to lose a run by accident**

- **Esc cancels a real run only on the second press** (once in Test Mode and in the
  last minute). **Quit asks first** while a real run is on.

**Fair and honest**

- **"Tomorrow's timer is shorter" means tomorrow.** It could hit a second run the
  same night, or a resumed one, without a word. The window now says when it does.
- **Websites:** if Windows refuses to block or unblock them, you are told. Sites no
  longer stay blocked after a quit, a crash or a restart.
- **Damaged settings** start in Test Mode with a message, and the old file is kept.
- **A withdrawn version** is never offered as an update, and a PC already on one is
  told, with the reason. It used to say it was on the latest version.
- **Trial:** one started while the PC clock was years ahead never ended. It now
  counts from the real date instead, once, keeping the days already used. A
  clock that is wrong for a while costs an honest trial nothing, and putting an
  old file back earns nothing. The trial does not start while the PC's date is
  clearly wrong. A damaged trial file carries on from its copy.
  One started a few days ahead now ends after its real 14 days too, not up to 28.

**A better neighbour**

- **Shortcuts are held only while a timer runs.** Ctrl+Shift+S, P and W are now off
  until you turn them on in Settings, App & Pro.
- **Other PCs** is gone from Devices and Settings. It could not control another PC
  yet, but it kept two network ports open.
- The desktop widget opens where you left it, the guided ritual leaves the volume
  to the countdown, the bedtime reminder stays quiet while a timer is on, Export
  says night receipts are not in it, and the installer tells you where Quit is.

### Settings, rebuilt

- **8 plain sections instead of 11.** At a glance, When time's up, Automatic,
  Lights, Phone & people, Blocking, Look & sound, App & Pro. One line per
  setting: its name, a short explanation, and the control on the right. The long
  print folds away.
- **No Save button.** Every change saves by itself. Before, some settings saved
  at once and others were lost unless you pressed Save.
- **Lights reads in the order you set it up:** choose yours, connect, check, then
  switch on. Check connection used to be at the very bottom of the page.
- **Switches that need setup first say what is missing**, right under the switch,
  and turn on by themselves once it is filled in. They used to flip back off.
- **Search finds everyday words** such as wifi, dark, startup, delete and QR.
- Removed: a second copy of the clock designer, router options that could never
  be picked, and the status strip under the Timer. Devices is now At a glance in
  Settings, and the Focus timer moved to Modes.
- Schedule is five tabs instead of one very long page.
- The light theme's Pro section is readable again.

### Every page is its own instrument

- **Lights** is a mixing desk: a channel per bulb, a lens that glows in the
  bulb's real colour and level, and vertical faders. **Modes** are cartridges
  with a lamp for what each would switch. **Schedule** has a week drum with
  your rules at their real times. **Proof** prints last night on a paper strip,
  above thirty lamps for thirty nights. Settings and About match.

### The night, on the Timer page

- **Stay asleep tonight** and **When my video ends** are on the Timer page,
  and a line appears when Windows Update has a restart waiting or is set to
  wake this PC. Proof offers Stay asleep tonight beside what woke the PC.
- **A First Light alarm always still wakes the PC.** Stay asleep tonight and the
  Windows Update guard used to turn off every wake timer, First Light included.
  While an alarm is set, or can't be checked, wake timers now stay on and the
  app says so. A sleep that is cancelled or fails puts the settings back at once.

### Wi-Fi Guard: more routers, and phones that change address

- New router types: **UniFi** and **MikroTik** (RouterOS 7). Built to their
  local APIs and tested on simulated routers, not yet on real ones.
- While a block is on, Lights Out says so quietly if a device with a new
  private Wi-Fi address joins. It could be a blocked phone coming back.

### Says what it knows, and puts things back

- **Free shows when your PC woke.** After a night asleep, Proof gives the time it
  woke. Pro names what woke it; the line says so only when Windows recorded a
  cause.
- **What woke my PC** now says **Unknown** when Windows did not record a cause,
  only named a hub or a port, or its log could not be read.
- Stay asleep tonight writes down your wake settings before touching them, puts
  a half-finished change back at once, and calls it restored only when Windows
  reads the earlier values back. A crash at any point is put back at next start.
- Phone: if the connection drops after you tap Stop or Snooze, it says the PC
  has not confirmed, then shows what the PC is really doing. It never sends the
  command again by itself.
- A Cancel that arrives after Windows has been asked to sleep or shut down now
  says it came too late, in the window, tray, taskbar, shortcut and phone.
- If some lights do not confirm they are back after a Cancel, Lights Out says so
  separately from "stopped", and Proof shows it.

### A first night in about 30 seconds

- First run now asks when this PC should end, how, and what starts it: you, or
  **by itself, every night**. It finishes on "Tonight at 11:30 PM, here's what
  happens", a timeline of exactly that plan.
- Setup asks before anything starts by itself: you pick the nightly start, and
  Test Mode or Real. With a nightly start, **open when I sign in** is a separate
  switch, on by default, because a schedule only runs while Lights Out is open.
  Opening the app never starts a countdown. Skip turns on neither, and existing
  installs are not changed.
- Setup no longer offers router controls. They stay in Settings, marked
  Experimental, until they are proven on real routers.
- Schedule says so when Auto-start is on but Lights Out won't open with Windows.

### Lights Out Pro and a free 14-day trial

- **Lights Out Pro, $19 once for your Windows PCs.** Pro adds: whole-house
  Modes for real (rehearsing them in Test Mode stays free), the full nightly
  proof history and export (the last 7 nights stay free), Wi-Fi off-times by device, sunset-aware light rules, and the night
  guards below. Everything that was in 11.6.0 stays free, with no nags and no
  time limit. Used 11.6.0 or earlier before Pro opened, or joined the beta? Email
  support@theprooffoundry.com for a free founder key; it is sent privately. The
  link in Settings, App & Pro opens your mail app with the request and your
  history line already written; you read it and press Send.
- **Your trial starts when you start it.** The 14 days, and the early price in
  the first 7, count from your own click, never from the install or a calendar
  date. Reinstalling carries on with the days that were left. For that, the
  start date is also kept in `%LOCALAPPDATA%\Lights Out` and in the registry
  under `HKCU\Software\Lights Out`.
- **What woke my PC (Pro).** Morning Proof names what ended the night: the
  power button, a named wake timer such as Windows Update, or a device such
  as a mouse, read from Windows' own records. Windows lists the wake timers
  set for tonight only to an administrator. When it refuses, Lights Out says
  it could not check them, never that there are none.
- **Stay asleep tonight (Pro).** Before a real Sleep or Hibernate, wake timers
  (and wake devices, where Windows allows) are held until you wake the PC,
  then put back exactly as they were, even after a crash.
- **Windows Update restart guard (Pro).** Says when Windows is waiting to
  restart for updates and which update timers would wake the PC, and holds
  them overnight. It never installs, delays or changes update policy.
- **Sleep when your video ends (Pro).** "After this video" is now part of Pro.
- **Wi-Fi Guard coverage check (Pro).** Checks that the router Lights Out
  blocks on is the one this PC uses, lists devices seen lately, and warns
  about private (random) Wi-Fi addresses.
- **30-night grid (free).** Back in Nightly proof, rebuilt from receipts with
  true states only: confirmed by Windows, ended but not confirmed, Windows
  says it did not happen, cancelled, Test Mode, or no run. It never says
  "missed".
- **Countdown steps.** Change lights at set minutes left: gaming lights off
  at 30, the ceiling dim at 20, the lamp warm at 10. Once each per run; Test
  Mode never changes a light. (Schedule page, free.)
- **Quick controls.** A footer panel with tonight's switches: Run light
  rules, Stay asleep tonight, the Update guard, After this video and
  Countdown steps. It shows the mode and never switches it.
- **Free 14-day trial.** One click in Settings, App & Pro starts 14 days of
  every Pro feature, once per PC. No account, nothing goes online, and the
  header shows the days left. Setting the clock back gives no days back.
- **When the trial ends, nothing is deleted.** Receipts, nightly proof,
  rules, timers and Modes all stay. Only the Pro actions lock again,
  each with a Buy button. Wi-Fi blocked by an off-time is still given back
  on time, sunset rules run at their clock time, and proof checks stay free.
  A short summary of what the trial was used for is shown once, made on
  this PC only.
- **Pro keys are checked offline.** Paste a key under Settings, App & Pro,
  Have a key?. It works on every Windows PC you own, with the network off,
  for life, with every 11.x update. A later major version may be a paid upgrade,
  at a discount for Pro owners. Pro is for the Windows app; the phone app is free
  and has no Pro. Pro adds a faint aurora line along the horizon and an engraved
  Pro plate in Settings and About.
- **Installer.** Upgrading from 11.6.0 or uninstalling clears its leftover
  DLLs, and the uninstaller says where your schedules, receipts and settings
  stay and how to remove them too.

### New look: Signal Set

- The Lights Out mark is now Signal Set: a sun on the horizon drawn as Wi-Fi arcs. The app icon is drawn by hand at every Windows size from 16 px, the phone app icon matches, and the header, About and wordmark use the new lockup.
- The tray icon tells the night: white arcs and the teal sun at rest; during a run the arcs set from east to west (amber in Test Mode, rose for a REAL action), pause shows pause bars, and when a run ends the arcs go out one by one before it rests on the horizon.

### Tonight

- **Tonight's sky.** New `nightSky.js`: the real moon phase, the season, a
  time-of-day greeting and streak milestones (3, 7, 14, 21, 30, 50, 75, 100,
  150, 200 and 365 nights).
- **Morning card.** After a verified night the Tonight page says good
  morning, shows the streak ("49 nights in a row.") and any milestone, and
  glows teal when Windows verified the ending.
- **Clock Studio faces Moonrise and Seasons**, a new **Moon** layer and the
  tokens `{moon}`, `{moonlit}`, `{season}` and `{greeting}`.
- The Last Light finale shows tonight's moon and ends on "Time reclaimed.
  Goodnight."
- **Wi-Fi timers start late on wake.** A start the PC slept through (or
  Lights Out was closed for) now blocks at the next wake or launch for the
  rest of that window only, recorded as "started late on wake". Never after
  the window ends; under 5 minutes left is still missed. Decision 3 in
  `docs/WIFI_TIMERS_V1.md` changed from No to Yes.
- **Wi-Fi timers.** When Wi-Fi Guard is not set up, Schedule says so with a
  **Set up Wi-Fi Guard** button, and no longer invites you to add a timer you
  cannot add. "WiFi Guard" is spelled "Wi-Fi Guard"
  everywhere.
- Schedule's jump bar marks the part you jumped to (it used to mark the one
  above it) and stops each part just under the bar.
- Dependencies, pinned exactly: Electron 45.8.1 (was 43.9.1), eslint
  10.17.0, koffi 3.5.0, sharp 0.35.6, ws 8.23.3. `@peculiar/x509` stays at
  2.2.0 until 3.x is reviewed against the pairing certificate.

## v11.8.0

- Receipts are checked against the Windows System event log (read-only):
  **Verified by Windows**, **Off · not a clean shutdown**, **Did not happen**
  or **Too old to check**, with the Windows event record numbers kept.
- Receipts are never deleted: past 100 they move to monthly archive files.
- Nights whose receipts earlier versions deleted come back once from the
  streak record, labelled **Reconstructed · summary only**, never counted.
- Fixed: **Rehearse now** left the Custom timer at 1 minute.
- Schedule says **Won't start: Auto-start is off** instead of a countdown.
- Everything under "Unreleased (after v11.7.0)" below ships in 11.8.0.
  See `docs/RELEASE_NOTES_11.8.0.md`.

## Unreleased (after v11.7.0)

- Clock Studio is now a place to make your own things. It opens on **My
  faces**, with **New face** tiles that rebuild the app's Digital, Analog,
  Hybrid and Timer ring looks from layers (plus Blank), so every kind of face
  can be changed piece by piece. Presets open fully editable.
  - Click any part of the preview to select it; drag to move (snaps to the
    centre lines), drag the corner handle or use the mouse wheel to resize,
    drag the round handle to turn (Shift snaps to 15°). Arrow keys nudge,
    +/- resize, Delete removes, Ctrl+D duplicates a layer.
  - **Undo and redo** (buttons, Ctrl+Z, Ctrl+Y), one step per gesture.
  - Rename in place above the preview, **Duplicate**, two-press Delete, and
    a clear Saved / Unsaved state. **Save and use as my clock** in one press.
  - Unsaved changes ask inside Studio (Keep editing, Save then continue,
    Discard) instead of a system dialog, also when you close Studio.
  - Fixed: after the first, opening a preset did nothing, because an
    "unsaved changes" system dialog fired even when nothing had changed.
  - Night dim gets an **Until** time; faces made before keep 06:00.
  - Timer page: **My face** sits beside Digital, Analog and Hybrid; picking
    one of those stops using your face.
- **Light looks** (new Studio tab): make light colour designs with one to six
  colours or warm whites, a brightness each, spread across your lights or the
  same on all, with a live room preview and a night-friendly check (bright,
  cool or blue-heavy light). Save them in My looks, share them signed, put
  one in a set with faces and a timer, and **Make it a light scene** for the
  lights set up here. Making a scene reads your light list only and never
  sends a command to a light; a look never holds a light address.
- Store: every item shows a plain **Will do / Will not do** label worked out
  from the item itself, and **Remix in editor** opens a copy that keeps a
  signed "Remix of …" credit to the original maker.
- Studio tabs are now My faces, Light looks, Timer setups, Store and Quick
  style (the classic analog form).
- Light faces stay light: on battery, your own clock face redraws once a
  minute (on the minute) instead of every second, and a running timer face
  once a second with no smooth sweep. Studio marks faces that move every
  second as **Animated**. Plugged in, nothing changes. (Classic Digital,
  Analog and Hybrid clocks are unchanged. Detecting another app in full
  screen needs a Windows call Electron does not offer, so it is not done.)
- Last screen map items: **One time only** moved from Schedule into the
  Timer's Custom timer ("Shutdown at a set time", same behaviour, not saved);
  the Timer status rail drops the Network cell (it repeated Phone; its words
  are in the Phone tooltip) and hides Lights while the one-tap card already
  lists them; Proof's **Estimated Bedtime Deficit** is now **Estimated Sleep
  Debt** (still "not measured sleep"). Schedule's sticky bar no longer hides
  a day or field scrolled into view.

- Screen map follow-ups: new installs no longer get four starter My Modes
  (Movie Night repeated a whole-house Mode; upgraders keep theirs, and
  deleting every My Mode no longer brings them back). The starter Schedule
  rule follows the first-run ending: Sleep becomes a Sleep rule, Lock clears
  the untouched starter, so no leftover Shutdown rule. The one-tap button line
  says Test Mode once (its TEST chip). Phone: the Routines tab is now
  **Modes**, matching the desktop (copy only).

- Screens, one job each (`docs/SCREEN_MAP.md`). **Modes** now reads Whole
  house, then My Modes, then Presets for this PC, under the title "Pick a
  Mode, tap once". **Schedule** gains a sticky jump bar (Timers, Lights,
  Wi-Fi, One time, By date, Calendars) that scrolls to each part and marks the
  one in view. **Check feed / Check calendar** with nothing filled in now says
  what to paste instead of blinking "Checking…". **Check for updates** says
  "Couldn't reach the update server" instead of `RELEASE_DISCOVERY_FAILED`.
  New `scripts/click-sweep-electron-proof.js` presses every visible control on
  every page in the real app (QA power lock, Test Mode) and fails on a page
  error or a control that does nothing.

- Schedule › Plan by date: tap any day to open a **day sheet** that lists
  everything planned that day in time order (timers, light changes and Wi-Fi
  timers, each with its time and what it does, and an Edit button) and adds a
  new **timer**, **light change** or **Wi-Fi timer** on that date. A new item
  starts as a one-date rule; switch Repeat to make it weekly or monthly. Wi-Fi
  timers now show on the calendar too (green outline chips). A past day can't
  get new items, and Add Wi-Fi timer waits until Wi-Fi Guard is set up.
- Android phone app: redesigned to look like the desktop app, ported from
  its own styles. The top bar carries the desktop wordmark (the lamp,
  LIGHTS and the broken O) with the lamp's teal beam across the page, over
  the desktop's night background. The Timer tab is one screen, sized for a
  360×780 dp phone with gesture navigation, led by the desktop Timer hero:
  the knurled bezel, inner ring, scale ticks, the logo's broken O, the aura
  and a badge, with the teal arc while a reminder runs. Under it: the
  lengths as the desktop's chip row, a round − / + stepper, then one big
  violet **Put the house to bed** button (the desktop Start button's look);
  **Start reminder** sits under it as a quiet text button. Cards use the
  desktop's glass with the teal edge and teal-dash labels, and the bottom bar
  marks the current tab with the desktop sidebar's active tile. Quick lights
  and the Lights tab hide light controls until a light is saved instead of
  showing disabled buttons. Motion turns off with Android's Remove
  animations setting. No change to what any button does.
- The Android launcher icon is now the same mark as the Windows app icon
  (the lamp over the teal broken O on the night badge), rendered from the
  same master by electron/scripts/make-android-icons.js, with a one-colour
  layer for Android 13+ themed icons.
- Lights: **second try at lights off.** When the final light-off of a real
  run does not confirm every light (a lost Wi-Fi or Zigbee command), Lights
  Out sends the same off once more before the power request. A timeout is
  never tried again, and there is never a third try, so the power request
  waits at most one more bounded light-off. The run receipt and the nightly
  proof say "confirmed on the second try" or "not confirmed after a second
  try". Other smart-home apps' users often report a routine that "leaves one
  lamp on"; see /mnt/project-files/research/COMPETITORS_2026-12.md.
- Live logo. The tray icon is now the Lights Out ring drawn live: the full
  teal ring when idle, and while a timer runs a bright arc for the time left,
  amber in Test Mode and rose for a REAL action. Pause splits the notch into
  pause bars, a finishing run shows the whole ring until Cancel no longer
  applies, and a blue dot appears while Wi-Fi Guard reports the internet
  blocked (the tooltip says "Wi-Fi blocked" too). It redraws at most 36 times
  a run, with no extra timers, and falls back to the old icons if drawing
  fails. The tray menu gains **Put the house to bed**, which runs your first
  whole-house Mode on the same path as the home button and says in a
  notification what happened (Test Mode included).
- Wi-Fi Guard: a device with a **private Wi-Fi address** (a made-up MAC that
  the phone or PC may change) is marked in Settings › Wi-Fi Guard and under
  Wi-Fi timers › By device. Nothing is installed on the device: the block runs
  on the router, from the PC. A private address that stays the same blocks
  fine; only a changing one lets the device rejoin as new. The mark says how to
  add the new entry or set the address to stay the same (iPhone, Android,
  Windows). Warning only; nothing is blocked because of it. See
  docs/WIFI_GUARD_ROUTERS.md.
- The header wordmark is a button. It opens a quick menu: **Put the house to
  bed** (or Set up a whole-house Mode), Custom timer and Proof when idle;
  Pause or Resume and Cancel session while a timer runs; and a status line
  ("Running · 23:10 left · Test Mode"). Each item presses the app's own
  control, so no new path reaches the timer, lights or Wi-Fi. Arrow keys,
  Home/End and Esc work. While a timer runs, a soft glow breathes behind the
  O (opacity only; still under reduced motion and when the window is not in
  front). Works in Midnight and Dawn.
- Wind-down: **Turn the PC volume down slowly** (Settings › Wind-down, off
  by default). Through the dim phase the master volume steps down to 30% of
  where it was, at most once every 30 seconds, and only ever down. Turning
  it up by hand stops the fade. Cancel (or a missed or blocked run) puts the
  starting volume back, only while it is still the one Lights Out set. Sleep,
  Hibernate, Shut down and Restart put it back just before the power request
  so the PC does not wake up quiet; Lock and No PC action keep it low. Test
  Mode and QA launches never touch the volume. Windows Core Audio through
  PowerShell (volumeFade.js); not yet tried on real speakers.
- Android: the live Timer notification's status-bar icon is the Lights Out
  ring, emptying in eight steps as the run passes, with pause bars when
  paused.
- Wind-down: **Wait while this PC is busy** (Settings › Wind-down, off by
  default). When a real timer ends and a download, upload, full-screen game,
  presentation or heavy job is still running (network above about 500 KB/s,
  or CPU above 60%), the PC action waits, checking every 5 minutes, up to a
  limit you choose (15 min to 2 h; 1 h by default), then goes ahead. It only
  delays an ending you set; it never starts or cancels a run, and Cancel
  works throughout the wait. A reading Lights Out cannot make counts as not
  busy. The run's deadline moves by the wait, so a PC that sleeps during it
  still ends as missed. The run receipt and the nightly proof say how long it
  waited and why. Test Mode, No PC action and QA launches skip it. Read-only
  (busyGuard.js); not yet tried on a real download.
- Clock face: pick **Digital**, **Analog** or **Hybrid** under the idle dial
  and in Settings › Appearance. Digital is the time in large numbers (the old
  "Countdown ring" choice), Analog is clock hands only, Hybrid is the hands
  with the time in numbers in the lower dial. Clock Studio gains **Show as
  Analog / Hybrid**, and Use this face keeps that choice instead of forcing
  Analog. A leftover "hybrid" from the old default still opens as Digital;
  only a Hybrid picked in this version counts (`clockHybrid`). The phone's
  Timer page offers Countdown, Analog and Hybrid too (stored on the phone).
- Site: **How it compares** (docs/COMPARE.md, built to docs/compare.html
  with `node electron/scripts/build-trust-page.js --page compare`). Says first
  where other tools are better (voice, device range, schedules with the PC
  off, whole-network router controls, monitoring, Mac/iPhone), then what
  Lights Out does differently (including that nothing goes on the kids'
  devices), then other tools' prices with the date they
  were checked. Linked from the site footer and the sitemap. Not deployed.
- Timer dial: drag up or down on the **left half** of the idle ring to set
  minutes, on the **right half** to set whole hours (scroll works the same
  way). Hovering shows MIN and HR beside the ring, and the readout names the
  side while you drag, with the live length and end time. Arrow keys and Page
  Up/Down are unchanged. The duration box now fits three digits.
- Android Timer page: **plan from your next alarm.** When another app (usually
  the Clock app) has an alarm set within 24 hours, the Timer page shows
  "Your alarm is at 07:00. For 8 h of sleep, lights out at 23:00, in 2 h"
  with a sleep goal (7, 7.5, 8 or 9 h, kept on the phone) and **Use** to set
  that duration. Too late for the goal, it says how much sleep going now
  gives. It only suggests; nothing starts until Start. Lights Out's own
  alarms (First Light, calendar starts) are ignored. Not yet tried on a
  phone.
- Goodnight pre-check: when you tap **Put the house to bed** on a real run,
  Lights Out first refreshes the Mode's plan and asks your WiZ or Hue lights
  whether they answer (a read only; nothing changes). If any are offline, you
  hear a low two-note heads-up and the notice says so ("Heads up: 2 of 3
  lights did not answer just now."). Otherwise you hear the usual start notes.
  Sounds follow the Sound setting. Test Mode reads nothing from the lights. The
  check never holds the tap for more than 2.5 seconds; a slow read says
  nothing. Steps the card already shows as not set up are not repeated.
- One tap: the Timer screen now leads with one big **Put the house to bed**
  button. It runs your first whole-house Mode through the same path as Modes ›
  Whole house › Start, and the card says line by line what will happen (this
  PC, lights, Wi-Fi), what Test Mode holds back, and what is not set up yet,
  with a Set up link. With two or more Modes a picker chooses which one the
  button runs. The last finished run shows under it with a link to its
  receipt. The detailed timer (duration, ending, Start, quick starts, ritual)
  moved behind **Custom timer**; it starts folded for new users and stays open
  for people upgrading until they fold it. The ring's ending badge and Start
  follow the button while the timer is folded.
- First run is two short screens: how the PC ends (Sleeps / Shuts down /
  Locks) and after how long, then an explicit Test Mode or Real choice
  (neither preselected; Finish waits for it). The reminder time, app closing,
  Last Light finale and rain sound questions are gone from first run; they
  stay in Settings. First run writes its choice to the first whole-house Mode.
- Your first night: a guide on the Timer screen after first run. A 1-minute
  rehearsal (offered in Test Mode only), connecting lights and Wi-Fi
  (optional), tapping Put the house to bed, and checking the receipt in the
  morning. Each step ticks itself from real state (receipts, light and Wi-Fi
  Guard setup); Hide guide puts it away.
- Test Mode now keeps the lights as they are for whole-house Modes too, as
  first run and Settings promise (it already kept Wi-Fi on).
- Install guide: `docs/install.html` walks download, a 30-second hash check,
  the browser "not commonly downloaded" note and the SmartScreen "Windows
  protected your PC" window (More info › check App and Unknown publisher ›
  Run anyway), with a stop list, why there is no paid certificate, the
  portable ZIP Unblock route and troubleshooting. Linked from the download
  section, the trust page and the sitemap. The installer welcome page now
  says what Lights Out does instead of "the bedtime system".
- Phone: the Timer page leads with a **Put the house to bed** card that warms
  this phone's lights to 30% (if it has any) and starts the reminder, and says
  it never switches off the phone or a PC.
- Proof: `scripts/one-tap-electron-proof.js` runs the real app on a fresh
  profile with the QA power lock: first run, the one-tap card, the rehearsal,
  one tap in Test Mode and the receipts. `scripts/demo-capture.js` follows the
  new first run.
- Phone: the finished-timer notification now reads "Timer finished" and the
  finished screen says "Timer finished." instead of "Lights out. Stars up.";
  the foreground-service description says "phone timers", not "bedtime timers".
- Timer ring: when the next start is a Schedule rule, **Skip next** and
  **30 min later** sit under the ring (on hover or focus). One tap each; an
  **Undo** shows for 10 seconds. Skip puts that date in the rule's skip list
  (a one-time rule is switched off instead); 30 min later is the same
  "just this one" move as dragging the marker. Both save through the
  Schedule page's own path.
- Settings › About & updates: **Check for updates automatically** (on by
  default). Off, Lights Out never goes online by itself to look for a new
  version; **Check for updates** still works when pressed. Applies at once
  (stops or starts the 4-hour check).
- Settings › Your data: **Erase history…** removes run receipts, streaks and
  stats, snooze history and Schedule history older than two days (newer
  entries stay so nothing runs twice). Tick **Also erase the signed nightly
  proof** to clear it too; its chain starts again and the signing key stays.
  Asks first (Keep is focused) and is refused while a timer runs.
- Schedule, imported calendars: **Countdown starts** picks when a matching
  event's countdown begins: 1 hour, 30 or 15 min before the event, when it
  starts (default), or 15 or 30 min after. It still runs to the event's end.
  The Schedule list and the Timer ring show the countdown start.
- Light rules: **Fade** (5 to 60 minutes). A brightness-and-warmth rule
  moves each light from its own level to the rule's look a little every 15
  seconds; Turn off dims to 10% and then switches off. A light you change by
  hand is left alone, and a timer run taking the lights ends the fade.
  Scenes still change at once. Not yet tried on a real bulb.
- Timer: **After this video**. Press it while something plays; when Windows
  reports the media stopped for about 30 seconds, a short timer (1, 2, 5 or
  10 min) starts with the ending and Test Mode above, so there is still a
  countdown to cancel. It refuses when nothing is playing or Windows will not
  say, never presses a media key, gives up after 4 hours, and starts nothing
  if a run is already active. QA launches never read real media. Not yet
  tried on a real PC.
- Lights: **LIFX and Govee** over your local network, no account or cloud
  key. Settings › Lighting › Wi-Fi lights now finds WiZ, LIFX and Govee
  lights together, and each light has a brand. LIFX writes count only when
  the bulb acknowledges them; Govee writes are read back. The Lights page,
  light rules, fades and a run's dim and off work the same for every brand.
  WiZ presets stay WiZ only. Govee needs LAN Control on in the Govee Home
  app. Tested against simulated lights only, not real LIFX or Govee bulbs.
- The v11.7.0 release commit is pinned:
  [docs/release/RELEASE_COMMIT_11.7.0.md](docs/release/RELEASE_COMMIT_11.7.0.md)
  (`1abb054`). Tag that commit, not the tip of `main`.

- **Studio Store: make, share and install clock faces and timers.** Clock
  Studio now has four tabs:
  - **Custom faces** is a layer editor for two separate faces. A clock face
    shows while no timer runs. A timer face replaces the countdown ring while
    a timer runs. Layers are shapes, rings and progress arcs, tick marks,
    numbers, hands, text with live data (time, date, time left, ends at, what
    happens at the end, next schedule, timer name) and your own pictures. You
    get 14 fonts, gradients, and free position, size, turn and opacity.
    Drag layers on the preview, or nudge them with the arrow keys.
  - **Timer presets**: name, icon, colour, length or end time, ending,
    warning, ring look and sound. **Save as Mode** adds it to My Modes. A
    **set** bundles a preset with a matching clock face and timer face.
  - **Store**: 40 original built-in faces, timer faces, presets and sets.
    **Check for new items** loads the community catalog (`store/catalog.json`
    in this repository); the app goes online only when you press it. You can
    also open or paste a share someone sent you.
  - **Publish** signs what you made with a maker key created on your PC
    (wrapped by Windows when it can be). The store shows the maker's key
    fingerprint. A share changed after signing is refused, and
    `node electron/scripts/verify-share.js` checks one without the app.
  - Safety: shares hold no links, scripts or SVG. Pictures are embedded PNG,
    JPEG or WebP (64 KB each, 4 per face, at most 4096 x 4096 pixels, read
    from the picture's header before anything decodes it) that Electron
    re-encodes before saving. A picture that fails a check is dropped, never
    saved as it came. An installed preset becomes a Mode that never starts on its own
    and never uses Force or Mute. Its ending is shown before you install.
    Plan: [docs/STORE_V1.md](docs/STORE_V1.md).

## v11.7.0 — prepared 2026-12-08 (not tagged; waits on the owner hardware check)

- Wi-Fi Guard: **Hitron gateways** (Shaw, Rogers and other ISPs: CGNM,
  CGN3, CGNV4, CODA). Uses the gateway's Device Filter in Block Listed mode
  with Lights Out's own rules only, reads it back before saying blocked, and
  writes back the previous settings if a change does not take. It never
  touches a Device Filter the owner already uses. Finds the web admin's
  Device Filter pages after sign-in (they vary by ISP build), or uses the CODA
  app API where it is on. New **Check router** button signs in and reads,
  changes nothing. Wi-Fi timers and Modes accept Hitron. See
  docs/WIFI_GUARD_ROUTERS.md.
- Hitron: reads the gateway's GoAhead replies (bare-LF header lines, no
  kept-alive), found on the owner's CGNM-2250. Only Hitron requests parse
  leniently.
- Hitron: signs in the way the CGNM-2250's own login page does (user, pwd,
  rememberMe, pwdCookieFlag; success is a reply naming index.htm), with the
  older usr/preSession form only when the router says the fields were empty,
  so a password is never tried twice. A refused sign-in now shows what the
  router said (for example "Wrong Password").
- Hitron: an empty router user name or password is refused in the app
  ("Enter the router password") instead of being sent to the gateway.
- Fix: the calendar sign-in box no longer stops the app window from
  loading (the import choices looked for the panel's Check button and found
  the sign-in button inside the new box). Night Modes proof now expects
  Quiet House among the ready Modes.
- Trust page: names the Google and Microsoft sign-in hosts, the Hue Bridge
  rule copy, and that Netgear and ASUS blocks are read back before they show
  as blocked.
- Modes: **Quiet House** is ready: night lights, Wi-Fi off for the house's
  Wi-Fi Guard devices until 07:00, then this PC sleeps after 30 minutes.
  **School Night** is ready once Wi-Fi timers are set up (Netgear or ASUS
  router or a webhook, devices added, Run Wi-Fi timers on): the guided
  wind-down, distracting websites blocked for the run, the kids' Wi-Fi off
  until 07:00, then shut down. The Wi-Fi block is a one-time Wi-Fi timer, so
  it stays on the router with the PC off and ends by itself; the run's own
  end never gives it back early. Test Mode and QA launches never change
  Wi-Fi or the hosts file, and a start from the phone never asks for
  administrator rights on the PC. Each start reports what it really did.
- Wi-Fi Guard says "blocked" only when the router confirms it. The Netgear
  and ASUS drivers were rebuilt on the routers' real local APIs (Netgear's
  SOAP service with Access Control; ASUSWRT/Merlin Parental Controls) and
  read the router back after every change. A device that is not online is
  "accepted, not confirmed", never "blocked". ASUS rules the owner made in
  the ASUS app are never overwritten. TP-Link has no single local API that
  can confirm a block, so Lights Out no longer signs in to TP-Link routers
  and points to the webhook instead. A webhook counts as confirmed only when
  it answers `{"blocked": true}`. See
  [docs/WIFI_GUARD_ROUTERS.md](docs/WIFI_GUARD_ROUTERS.md). Not yet tried on
  a real router.
- Hue Bridge rules: **Also on the Hue Bridge** (Schedule › Light rules, off by
  default) keeps light rules on the bridge as its own schedules, so Hue
  lights go out on time even with the PC off. Weekly and one-time rules for
  all lights or a Hue room (off, a level and warmth, or Night / Dim / Bright)
  go to the bridge; sunset, monthly, single-light and saved-scene rules stay
  on the PC and say why. Lights Out only touches its own marked schedules,
  reads the bridge back, and warns when the bridge's time zone is not this
  PC's. QA launches reach only a loopback bridge.
- Calendar sign-in: **Sign in with Google** and **Sign in with Microsoft** on
  the Schedule page read a person's own calendar, private events included,
  and stay signed in (OAuth with PKCE in their own browser, a loopback
  redirect, read-only scopes, the refresh token kept only in Windows
  protected storage). It switches on once the owner registers the two free
  app IDs: [docs/CALENDAR_SIGN_IN_SETUP.md](docs/CALENDAR_SIGN_IN_SETUP.md).
  The API-key and pasted-token fields still work meanwhile.

- Update download: only time spent waiting on the network counts toward the
  60-second stall limit. Creating the file and writing to disk (slow on
  Windows with antivirus scanning) no longer counts, so a slow disk can't
  end a healthy download as "No data arrived". Found by a failing Windows CI
  run on main.

- **README** lists whole-house Modes (Quiet House, School Night), Wi-Fi timers
  and confirmed router blocks, the nightly proof, Still here? and the weekly
  recap, Hue Bridge rules and calendar sign-in. Docs only.

- Pricing copy no longer says "nothing free becomes paid" next to Pro
  features that are free in v11.7.0. The site, README, landing, sales copy,
  beta welcome and PRICING.md now say: free in v11.7.0, kept by everyone who
  uses v11.7.0 through a free founder key, Pro for new users after that.

- Release prep: version 11.7.0 (desktop) and 11.7.0 / versionCode 6
  (Android, installs over 11.6.0). Release notes in
  [docs/RELEASE_NOTES_11.7.0.md](docs/RELEASE_NOTES_11.7.0.md); the one
  owner step before the tag is
  [docs/release/OWNER_HARDWARE_CHECK_11.7.0.md](docs/release/OWNER_HARDWARE_CHECK_11.7.0.md).
  `docs/ROADMAP.md` and `docs/ANDROID_STANDALONE_ROADMAP.md` are refreshed.

- Whole-house Modes now count in the nightly proof: a Mode whose light scene
  turns the lights off (the built-in Off scene, or a saved scene with every
  light off) records `lights.off` (source `house-mode`) in tonight's proof,
  confirmed only when the lights confirmed. Before this, a Mode turned the
  real lights off but the proof still said no lights went off. Found on the
  owner's real WiZ bulb during the v11.7.0 hardware check.

- Production pass audit of the release candidate
  ([docs/audit/PRODUCTION_PASS_AUDIT_11.7.0.md](docs/audit/PRODUCTION_PASS_AUDIT_11.7.0.md)):
  no Critical or High findings. `npm test` now runs only `test/**/*.test.js`,
  so fixtures and helpers are no longer run as tests (an old fixture could
  fail the run while Electron was still downloading). The release notes say
  where the "update or re-pair" notice appears.

- Wi-Fi timers, By device: under the Wi-Fi timers list, each Wi-Fi Guard
  device and the times its Wi-Fi is off, on one line. Give a device a name
  ("Sam's tablet"; display only, stored in `wifiGuard.deviceNames`, never
  used to block) or press **Add off-time** to open a new Wi-Fi timer for just
  that device. Blocking still goes by MAC through the same Wi-Fi timer engine.

- Wi-Fi timers (not yet qualified on a real router): a **Wi-Fi timers** section on
  the Schedule page blocks chosen Wi-Fi Guard devices for a window, through
  your router or webhook, and gives Wi-Fi back at the end. **Run Wi-Fi timers**
  is off by default. A start the PC sleeps through is missed, never started
  late; an end always happens, at the next launch or wake if it has to (a
  block is kept if Lights Out quits or the PC shuts down in the window). A
  timer never starts a countdown, never touches power or lights, and never
  uses this PC's Wi-Fi adapter. A bedtime run in the window can still shut
  the PC down, and never undoes a timer's block. See
  [docs/WIFI_TIMERS_V1.md](docs/WIFI_TIMERS_V1.md).
- Nightly proof (Proof page): one signed receipt per night, noon to noon,
  covering timer runs, lights off, Wi-Fi blocked and restored, and Schedule
  rules that ran or were missed. Each night is chained to the one before and
  signed with an Ed25519 key made on this PC (wrapped by Windows when
  available). Quiet nights are sealed too, so a removed night shows. Export
  proof saves a file anyone can check offline with
  `electron/scripts/verify-night-proof.js` or plain `ssh-keygen -Y verify`.
  The receipt states its limits: Windows power outcomes stay unverified. See
  [docs/NIGHTLY_PROOF_V1.md](docs/NIGHTLY_PROOF_V1.md).
- Timer on the lock screen, Still here? pause, weekly recap:
  - Android: the running phone Timer is a live notification shown in full on
    the lock screen, with a countdown, a progress bar and Pause/Resume,
    +5 min and Cancel. It uses a new "Live Timer" channel that never makes a
    sound or vibrates. +5 min uses the timer's own snooze rule (24 h limit).
  - Desktop: Settings > "Still here?" (off by default). If you are using the
    PC (OS idle time under 30 s) as a run enters its last minute, the run
    pauses instead of ending under you. Once per run, never for the No PC
    action ending, and the pause is written on the run's receipt.
  - Desktop: Routine > This week adds a recap: missed runs and schedules,
    light schedule results, snoozes and Still here? pauses, all counted from
    receipts and the routine ledger. An opt-in Sunday notification
    (from 10:00) gives the week's nights, streak and missed count.

- **README** catches up with `main`: Clock Studio, the live Timer ring and
  dragging the next Schedule start, Copy diagnostics, a link to the trust page
  ([docs/TRUST.md](docs/TRUST.md)), and the free-core / Pro plan from
  [docs/PRICING.md](docs/PRICING.md). Docs only.
- **Launch prep for the first 10 users.**
  - **What Lights Out does to your network and power**
    ([docs/TRUST.md](docs/TRUST.md), site page `docs/trust.html`, linked from
    the site footer): every connection the app can make and every power
    action it can take. Unit tests check its hosts, ports, user agent, update
    interval and power commands against the code, and fail when a new
    outbound host appears that the page does not name.
    `electron/scripts/build-trust-page.js` builds the HTML from the Markdown.
  - **Report a problem without being tracked.** Settings › Advanced gains
    **Copy diagnostics** (an allow-listed, plain-text summary: versions,
    Test Mode, which features are on, how the last run ended; no addresses,
    keys, logins, names or paths; nothing is sent) and **Open bug form on
    GitHub**. New GitHub issue forms: bug report (with a privacy check) and
    beta signup.
  - **First run for new users.** The first screen says what Lights Out is
    for; the wizard shows "Step N of 3"; **Skip, start in Test Mode** leaves
    setup safely (Skip never picks Real); Test Mode is marked "Recommended
    for a first run"; finishing names the next step for the mode chosen.
  - **Beta welcome guide** ([docs/BETA_WELCOME.md](docs/BETA_WELCOME.md)) and
    `electron/scripts/demo-capture.js`, which records the 60-second demo from
    the real app in Test Mode (throwaway profile, QA power lock) and cuts it
    with ffmpeg.
- **Pricing and launch story** ([docs/PRICING.md](docs/PRICING.md)). Lights Out
  stays free. v11.7.0 ships every feature free; after it, whole-house Modes,
  the signed nightly proof timeline, Wi-Fi off-times by device and
  sunset-aware light rules become Lights Out Pro, a one-time $19 key, for new
  users. Everyone who uses v11.7.0 before Pro opens keeps them with a free
  founder key. The product page leads with "Put the whole house to bed. Prove it
  happened." and gains a Pricing section and a "Will it stay free?" answer;
  the landing and sales copy carry the same story.
- **Offline license keys** (`electron/license.js`, not yet wired into the app).
  A Pro key is a purchase receipt signed with the owner's Ed25519 key and
  checked offline against `electron/license/public-keys.json`; leaked keys are
  revoked by id in `electron/license/revoked.json`. No account, activation
  server or phone-home. `electron/scripts/issue-license.js` makes the owner's
  key pair (refusing any folder inside the repository) and signs keys.
- **Clock Studio** is easier to find and safer to use. **Open Clock Studio**
  now shows in Settings → Appearance & Sound even when the Timer page uses
  the countdown ring, and **Use this face** switches it to the analog clock
  so the face actually shows. The clock preview stays in view while you
  scroll through the controls. A saved face you open can be updated or
  renamed with **Save changes** instead of making a copy each time. Closing
  Studio with edits you have not saved or put in use asks first (**Keep
  editing** or **Close without saving**). The colour reset buttons all read
  **Reset** and say what they reset to.
- Android (standalone app, separate release train): **Clock Studio** comes to
  the phone. Tap **Clock Studio** under the Timer clock to design the analog
  clock: start from the six desktop starter faces (shown as small clock
  previews), pick a style, numbers, size, the date, five colours, the second
  hand's shape and motion, and night dimming, with a live preview that stays
  in view and a preview time to check how it looks at night. Save faces to
  **My faces** (up to 24), open one to edit and **Save changes** or rename
  it, delete with a second tap, and **Use this face** to put it on the Timer
  page (it switches the Timer clock to Analog if the countdown ring was
  showing). Share a face with Android's share sheet, copy it, save or open a
  `.lightsout-face.json` file, or paste one: it is the desktop's face format,
  checked by the same code (`clockFaces.js` is bundled byte-for-byte), so
  faces move between the PC and the phone both ways. Closing or pressing Back
  with unsaved edits asks first. Faces are appearance only and stay on this
  phone; they never touch the reminder, lights or routines.
- Sunset-aware light rules: a light rule can run **at sunset or sunrise**,
  up to 3 hours before or after, so lights warm as it gets dark all year.
  Sunset is worked out on this PC with no network, for a place you enter
  (latitude and longitude) or, until then, a guess from the PC's time zone
  (shown on the Schedule page with today's times). A day the sun does not set
  has no occurrence. The timing is stored beside the rules
  (`calendar.lightRuleSun`), so an older build keeps the rule and runs it at
  its set time. All other light-rule rules (Run light rules off by default,
  5-minute lateness bound, ledger claim, QA loopback only) are unchanged.
- Whole-house Modes: a **Whole house** section at the top of Modes. One tap
  starts the timer and, for that run, sets a light scene and (if you choose)
  blocks the Wi-Fi Guard devices. Wi-Fi comes back when the timer ends or is
  cancelled, through the run's own Wi-Fi Guard session, so the power action
  still waits for a confirmed restore. Three starting presets (Quiet Evening,
  Movie Night, All Off), editable, up to 8. The timer starts first: a refused
  start changes nothing. Test Mode and QA launches never block Wi-Fi; QA
  launches reach only loopback lights. Wi-Fi blocking needs a router or
  webhook provider (not this PC's own Wi-Fi adapter). The Quiet House preset
  on the "Not available yet" shelf now points to Whole house.

- Engineering audit follow-up (see
  [docs/audit/ENGINEERING_AUDIT_2026-12-08.md](docs/audit/ENGINEERING_AUDIT_2026-12-08.md)):
  - Autopilot keeps its start on the wall clock. It used to set one timer
    up to a day ahead, so sleep, a clock correction or a time zone change
    could move the start. A one-minute check now re-arms it, re-plans it
    for the new local time after a time zone change, and fires a start that
    is due (more than 5 minutes late is still recorded as missed).
  - Electron 43.9.1 (security fixes after 43.8.4). Build and lint tools no
    longer pull in advisory versions of cross-spawn, ws or minimatch;
    `npm audit` is clean, and the lockfile floors enforce the new versions.
  - The daylight-saving clock test uses Los Angeles: tz data 2026e keeps
    British Columbia on UTC-7 all year, so the Vancouver test failed on any
    machine with current time zone data.
  - Android (standalone app): version 11.6.0 (versionCode 5), so a new APK
    installs as an update over 11.2.0.
  - A proposal for separate phone, short-code and family pairing secrets:
    [docs/audit/PAIRING_TOKEN_PROPOSAL_2026-12-08.md](docs/audit/PAIRING_TOKEN_PROPOSAL_2026-12-08.md).

- Schedule, calendar import: the Google and Outlook setup now says what each
  connection can really do. A Google API key reads only a publicly shared
  calendar, so a private one should use iCal Feed with its secret iCal
  address. A Microsoft Graph access token stops working after about an hour,
  so the help text points to Outlook's published ICS link instead of "Get
  from Azure AD app registration".
- Electron proofs (`clock-studio`, `suspend-probe`, `light-control`,
  `calendar`): `--out` now creates its folder before the final JSON write, so
  a failing step reports its own error instead of a masking `ENOENT`.
- Release proof without rented trust (tooling only; nothing is signed or
  published yet):
  - Owner-held checksum signature: `electron/scripts/release-signature.js`
    signs `SHA256SUMS.txt` with the owner's own Ed25519 SSH key through
    `ssh-keygen -Y sign` (the script never reads the key) and verifies
    `SHA256SUMS.txt.sig` against the public key pinned in
    `electron/release-signing/allowed_signers`. The verifier accepts real
    OpenSSH signatures and refuses tampered sums, unpinned keys and other
    namespaces. No key is pinned yet. `release-artifacts.js verify` checks a
    signature when one is present (`--require-signature` to insist), and the
    Proof Foundry kit carries the signature and public key into the record.
    This is not Authenticode: SmartScreen still sees an unsigned installer.
  - Reproducible Windows builds: the suspend helper is compiled with
    `/debug-` and its build time and random module id are derived from its
    content (`pe-deterministic.js`), the one known per-build difference.
    `compare-builds.js` compares two build manifests file by file, and the
    new "Reproducible build check" workflow builds a commit twice on separate
    Windows runners and compares them.
  - Reality Gate receipts: `build-proof-foundry-kit.js --receipt <file>`
    publishes an exported receipt that names the release's source commit and
    both artifact hashes, and links it from the truth record (`receiptId`,
    `receiptUrl`, `REALITY_GATE`). A receipt that does not bind the release is
    refused.
  - `docs/VERIFYING_A_RELEASE.md` explains all four checks for users.

- Desktop UI polish:
  - Timer: the plan's end time ("11:58 PM · today") stays on one line at every
    width, and the plan card is trimmed in 800-920px-tall windows so the
    Phone / Lights / Network / Safety strip no longer sits under the footer
    (checked from 900x640 to 1920x1080). The six Ending choices stay on one
    row in narrow windows instead of leaving "None" alone on a second row.
  - First run: a glass card over the app's own lit background, line icons in
    place of colour emoji, and neutral copy ("When should Lights Out check
    in?", app names under each distraction choice). Step 3 fits 900x640.
  - Wording: the Timer tab has a stopwatch icon instead of a moon, **Begin
    Ritual** is **Start ritual**, the **Wind-Down** settings section is
    **Ambience** (room, media and focus), and sentence case is used for
    **Open lights** and **Time format**.
  - Lights with no bulbs shows a centred empty state with an icon. Proof's
    routine strip uses two-letter days (Tu/Th, Sa/Su). Page subtitles read
    on one line so Refresh lines up. Modes hides its header **Save current
    plan** button while the create card below already offers it.
  - Second pass: Proof's routine strip uses the language's own short day
    names (Tue/Thu, Di/Do, mar./mer.), which never repeat. Settings labels
    use sentence case throughout (Grace period, Accent color, Clock face and
    more), and the Ambience section speaks of "while a timer runs" instead
    of wind-down. The Schedule rule form shows months as compact pills like
    Active days.
  - Accessibility: Start timer, the quick-start chips and Refresh have
    spoken names that begin with their visible text, so voice control can
    say them. Settings search is announced as a combobox. The ambient
    canvas is hidden from screen readers.
- Android (standalone app): the Timer tab icon is a stopwatch, matching the
  desktop. In New routine, a long option label wraps beside its radio button
  instead of dropping under it. Days outside the month in the calendar are
  readable (4.6:1 contrast).

- Secure phone pairing (audit M2 and L1). The pairing secret no longer
  travels over the network:
  - The saved pairing token is now a master secret that never leaves the PC.
    The phone gets its own key derived from it, and family PC-to-PC commands
    use a second derived key. Regenerate still replaces everything at once.
  - The phone proves it holds its key by answering a one-time challenge from
    the PC. The key is not in the page address, the connection request or
    the browser history, and a recorded login cannot be replayed.
  - The QR code and link carry the phone key after `#`, which a browser and
    the Android app never send over the network. The master token is in no
    link.
  - The 6-character code is its own random code. It works for one phone,
    for 10 minutes, and is replaced after 10 wrong guesses. Wrong guesses
    make only that device wait (30 seconds, doubling up to 5 minutes), so one
    device on the network can no longer block pairing for everyone until a
    restart.
  - Family commands must be signed, less than a minute old and never seen
    before; failures make the sending address wait.
  - Already-paired phones keep working: the page turns the old saved token
    into the new key on the phone the next time it opens. If a phone keeps
    opening an old `?t=` link (an older Android app or an old QR photo),
    Phone Companion says so and suggests updating the app or pressing
    Regenerate.
  - Android: the app reads the key from the `#k=` part of a scanned link,
    keeps the derived key instead of the raw token, and hides both forms in
    debug logs.

- Android (standalone app, separate release train): the phone uses the same
  names as the desktop. The **Tonight** tab is now **Timer**, its heading is
  **Phone reminder**, and the lights strip on it is **Quick lights**. The
  Lights and Schedule headings match the desktop pages (**Your lights, right
  now.** and **Lights out, on schedule.**), and the remaining "bedtime"
  wording is gone from the timer, PC card and permission lines. Nothing the
  phone does has changed.

- Timer: the big ring is now live and useful at a glance.
  - A glow behind it takes the colour of how the timer ends (Sleep and
    Hibernate indigo, Shutdown and Restart ember, Lock teal), breathes when
    idle, holds still when paused, beats in the last minute and dims with the
    lights as a run winds down.
  - A badge at the top names the ending, the phase (Winding down, Last light,
    Paused) and Test Mode. Idle, it jumps to the Ending choice.
  - A marker on the rim sits at the clock position of the next Schedule or
    Autopilot start within 12 hours; it opens where that start is set.
  - Hover or Tab to the ring for quick actions: Start and Lights when idle,
    Pause or Resume and +5 min during a run. Each one presses the existing
    button, so Test Mode and every start check still apply.
  - Reduced motion turns the animation off.
- Timer: drag the next Schedule start around the ring (or focus it and use
  the arrow keys, Enter to confirm) to move it. Nothing changes until you
  choose **Tonight only** (that date is skipped and a one-time rule is added
  at the new time, with the same ending, length, routine and Test Mode) or
  **Every time** (the rule's time changes; not offered across midnight).
  Moves are limited to 6 hours and never into the past. Autopilot and
  imported calendar starts still open where they are set. A rule card lists
  the dates it skips. Note: an older version ignores skipped dates, so after
  a downgrade both the original and the moved start would run.

## v11.6.0 — 2026-12-07

See [docs/RELEASE_NOTES_11.6.0.md](docs/RELEASE_NOTES_11.6.0.md).

- Lights Out now describes itself as light control, schedules, Wi-Fi control
  and timers for Windows, in About, the README and the site page, instead of
  "the bedtime system for Windows".
- The screens use the same words. **Tonight** is now **Timer** and **Night
  Modes** is now **Modes**. On the Schedule page, **Bedtime rules** are now
  **Repeat rules**, **One night only** is **One time only** and the month
  planner is **Plan by date**. Imported calendars start countdowns from
  events with a trigger word (the words have not changed). The first-start
  time and its reminder are your **lights-out time** and the **Lights-out
  reminder**, and **Autopilot Bedtime** is now **Autopilot**. The snooze
  limit is labelled **per run** (it always counted one run's snoozes), the
  Proof streak is the **Run streak**, a new install's starting repeat rule
  is **Lights out** (an existing rule keeps its name), and the phone's
  stop button is **Stop this run**. Nothing they do has changed. Sleep,
  Hibernate and Shutdown keep their names, and every line about Test Mode,
  cancelling and missed runs means exactly what it did.
- Light control: a Lights page, scenes and light rules. See
  [docs/LIGHT_CONTROL_V1.md](docs/LIGHT_CONTROL_V1.md).
- A Schedule rule set to **No PC action (lights only)** can now be saved.
  Since v11.5.0 the editor offered that ending, but saving any such rule
  failed with "The schedule could not be saved". Saved routines and routine
  files can use it too.
- The Schedule page now shows an imported event's ending as Auto-start would
  run it, also for an older settings file that still has a legacy
  single-schedule action.
- No Schedule rule disappears without a trace any more. In Recent routine
  outcomes:
  - A rule that came due while the PC was asleep, or while Lights Out was
    closed, is listed as **Missed**, with the reason. It is never started
    late. Up to a day is listed. Until now these left nothing. Light rules do
    the same.
  - When two rules are due in the same minute, the first starts and the
    second is listed as **Skipped** ("A timer was already running"). Until
    now the second left nothing.
- A rule whose countdown the PC slept through now shows as **Missed**. Until
  now it kept saying "Timer running".
- Recent routine outcomes now updates while the Schedule page is open, and
  gives its reasons in plain words.
- If a rule's history cannot be written, the next check tries that rule
  again. Nothing starts until it is written; until now the rule was lost.
- Light rules now show on the **Plan by date** month planner, marked as
  light rules and listed in time order with timer rules.
- Each imported calendar (iCal, Google, Outlook, Calendly) now chooses what
  events with a trigger word do while Auto-start is on: **Start a Test Mode
  countdown** (the default), **Start a real countdown** or **Only list
  them**, and its own ending (Shutdown, Sleep, Hibernate or No PC action).
  The choice is in that calendar's settings on the Schedule page.
  **This changes what an imported calendar does:** until now those
  events started real countdowns. They now start Test Mode countdowns until
  you choose a real one for that calendar. Global Test Mode still makes every
  run a test, and a settings import never turns a real countdown on.
- The Schedule page says what each imported event will do: "Will auto-start
  · Test Mode", "Will auto-start · Real" or "Listed only". A run that will be
  a test no longer names a real action. Until now the next-run card said, for
  example, "Hibernate at 11:12 PM" for a rule set to Test Mode, and a listed
  event showed an ending it would never run.
- A missed rule is now told once: a notification in the bell (and a pop-up
  if the window is open), and a note at the top of the Schedule page until
  you dismiss it. Only misses from the last 7 days are told.
- **Start countdown now** on the Schedule page's next-run card now keeps a
  rule's Test Mode and its saved routine. Until now, with Test Mode off, it
  started a real countdown for a rule set to "Always use Test Mode" (or whose
  saved routine is in Test Mode), and ignored the routine. Auto-start itself
  always kept them.
- The Auto-start line no longer says every run ends in a real power action
  when some rules or calendars are set to Test Mode. It names them as the
  exception, and says so when every run there is a test.

## v11.5.2 — 2026-12-06

See [docs/RELEASE_NOTES_11.5.2.md](docs/RELEASE_NOTES_11.5.2.md).

- Update downloads no longer fail on slower connections. The verified ZIP
  download had a fixed two-minute limit for the whole transfer, so the
  ~150 MB update could not finish on a connection under about 10 Mbit/s. It
  now stops only if no data arrives for 60 seconds, with a 2-hour backstop.
- The footer's update badge now appears when the check at launch finds an
  update. That check could finish before the window was listening, and the
  badge stayed hidden until the next check four hours later.
- The in-app update now upgrades a copy installed with Setup in place. Until
  now it always offered the portable ZIP, so the Start menu and desktop
  shortcuts, Run at login and Add/Remove Programs stayed on the old install,
  and the extracted copy reported Run at login as off. An installed copy is
  now offered the release's installer (**Download verified installer**). It
  goes through the same checks as the ZIP: trusted host, exact size, SHA-256
  and time limits. It is saved to Downloads under a name that never
  overwrites a file. Quit Lights Out and run it to upgrade. Lights Out never
  runs it for you.
  A copy counts as installed only when its folder holds `Uninstall.exe` and
  is the folder Setup registered; every other copy keeps the ZIP. If a
  release lists no installer, an installed copy is offered the ZIP and told
  that the installed copy stays on its current version.
- Setup now defaults to the folder of the existing install, so an upgrade
  over a copy installed in a custom folder replaces it instead of adding a
  second install. A first install still defaults to
  `%LOCALAPPDATA%\Programs\Lights Out`.

## v11.5.1 — 2026-12-05

See [docs/RELEASE_NOTES_11.5.1.md](docs/RELEASE_NOTES_11.5.1.md).

- Tonight now says what will start by itself. When Autopilot or an armed
  Schedule rule is next, the plan card shows it, for example "Autopilot
  1:40 AM · Shutdown" (or "· Test" in Test Mode), with the full countdown and
  ending on hover. Clicking it opens Autopilot settings or Schedule. Autopilot's
  ending, length and Test Mode are read from the same saved settings its run
  will use. Before this, Tonight showed only the manual plan, even when
  Autopilot was about to start a real Shutdown.
- Refined the idle analog clock on Tonight: the watch dial now sits centred in
  the ring with the session name in the upper dial and the time and date below,
  any custom dial fill paints behind the text with automatic light or dark ink
  contrast, clicks pass through the hands to rename the session, and the
  duplicate date inside the dial face is removed.
- Tonight now checks whether this PC can Sleep or Hibernate before you press
  Start and shows an informational note when the selected Sleep or Hibernate
  ending is unavailable on this machine, while still allowing Start (including
  in Test Mode).

- Backups now open with an import preview. It flags Night Modes with matching
  IDs that would replace existing entries. If saving fails, Lights Out restores
  the settings from before import.
- The Phone Companion web page can pair using the six-character code shown on
  the PC. Repeated incorrect attempts are limited.
- Wind-down tracks confirmed Windows Night Light changes and restores the prior
  setting. This release also hardens timer inputs, recovery from damaged
  settings files, and First Light cleanup.

## v11.5.0 — 2026-11-29

A new lights-only ending, a snooze limit, and a safety fix for Lock. See
[docs/RELEASE_NOTES_11.5.0.md](docs/RELEASE_NOTES_11.5.0.md).

- Optional snooze limit per night (Settings → Accountability): after 1, 2, 3
  or 5 snoozes, Snooze is refused for the rest of that night's run on this
  PC, the phone, the tray and family control. Off by default; Cancel always
  works; it applies in Test Mode too. The count comes from the night's receipt,
  so a crash-resume keeps it.
- A refused snooze now says why in the window instead of showing "Snoozed".
- New ending: **None** (No PC action). The timer just ends: lights you set up
  still dim and switch off, and Windows is never asked to do anything. It has
  no imminent-action warning, no unsaved-work scan, and adds no streak or
  bedtime estimate. Available on Tonight, in Settings and for Schedule rules.
- Fixed: choosing **Lock** on Tonight and then saving Settings stored an empty
  ending, which then ran as **Shutdown**. The Settings list now has Lock (and
  No PC action), and saving never writes an ending the list does not hold.

## v11.4.0 — 2026-11-28

Clock Studio, a centred second hand, and safety fixes. See
[docs/RELEASE_NOTES_11.4.0.md](docs/RELEASE_NOTES_11.4.0.md).

- Autopilot never forces a shutdown: a Force box ticked once for a manual
  run no longer carries into unattended bedtime starts (calendar starts
  already worked this way).
- Timer lengths are capped at 24 hours and a snooze at one hour, in every
  path. An out-of-range value used to leave the timer stuck as "running".
- Pressing Cancel when no run is active no longer sends your accountability
  partner a "cancelled" message.
- First Light (wake alarm) is never created, replaced or removed by an
  automated QA or installer-verification launch.
- Phone Companion firewall rules no longer pile up. Each copy of the app now
  owns one fixed pair of rules (named from its install path), and every Same
  Wi-Fi start replaces that pair in place. Before, a pair was left behind every
  night the real shutdown closed the app, so a PC could collect dozens. Rules
  left by older versions are still cleared on the next Same Wi-Fi start, and a
  test or dev copy in another folder still never touches the installed app's
  rules.
- The analog clock's second hand is easier to see. It is thicker, has a
  counterweight tail and a round tip, and has its own colour: by default the
  theme's teal, so it no longer blends into the violet minute hand. Pick any
  colour under Settings → Appearance & Sound → Second Hand Color, and use
  Match theme to go back.
- During a run, a small seconds tick goes once round the countdown ring each
  minute. It reaches the top as the minute changes. It follows the Show second
  hand setting.
- On the default Midnight theme, the analog face is larger at small window
  sizes (140 px instead of 119 px at the 900×640 minimum). It now follows the
  Clock Size setting, which it used to ignore.
- More analog clock choices in Settings → Appearance & Sound: an hour hand
  colour, a dial fill colour, a colour for the ticks, numerals and rim, and
  a second-hand shape (round tip and tail, tail only, or a plain needle).
  Each colour has a button that goes back to the theme's or style's own.
- Behind the scenes, the whole clock look is now also saved as one face, the
  groundwork for Clock Studio (custom faces you can save and share).
- **Clock Studio**: Settings → Appearance & Sound → Open Clock Studio. Design
  the analog clock beside a live preview, start from one of six starter faces,
  save faces with a name (up to 24), and switch or delete them. A note warns
  when a hand or the markers are hard to see on the dial. Nothing changes on
  Tonight until you press Use this face.
- Clock Studio can dim a face at night, from a time you choose until
  6:00 AM, to a brightness you choose. Only the clock face dims; screen
  brightness and Windows settings are not touched. A preview-time slider
  shows the face at any hour.
- Share faces from Clock Studio: export a `.lightsout-face.json` file, open
  one, copy a face as text, or paste one. An opened face is checked first,
  anything Lights Out does not know is skipped and listed, and it only
  becomes your clock when you press Use this face. A face file can hold
  colours and styles only: no images, links or scripts.
- Give a Night Mode its own clock face in Clock Studio. While that mode is
  chosen for tonight, the Tonight clock shows its face and night dim.
- Small fixes from a layout scan at the 900×640 minimum window: the first-run
  "Or pick your own time" row is no longer half hidden behind Back/Continue;
  the Devices "Power & Safety" links and the Proof Weekly/Monthly toggle are
  easier to hit (32 px); Settings → General no longer shows "Idle clock"
  twice in a row.
- Fixed: the analog clock's second hand was drawn off-centre, by up to the
  clock's own radius, because its rotation was applied around the centre
  twice. This was in released versions since the smooth-sweep change.

## v11.3.5 — 2026-11-27

Safety and reliability fixes from the November engineering audit, plus the
v11.3.4 narrow-window layout fix.

- Narrow windows: an end time after midnight ("12:30 AM · tomorrow") no
  longer runs into "Ends with"; its column widens to fit the one-line time.
- The same fix now covers the Carbon, Aurora, Ember, Tide and Dawn themes,
  where a "tomorrow" end time wrapped and pushed the readiness strip under the
  footer in a 900×640 window.
- Security: Family remote no longer sends this PC's phone pairing token to
  other PCs. A "peer" was only an unauthenticated network announcement, so any
  device on the LAN could collect the token and control this PC like a paired
  phone. Each PC has its own token, so Family commands could never succeed;
  they are now refused on this PC ("needs PC-to-PC pairing") and nothing is
  sent. Discovery still lists other PCs.
- After a real countdown reaches zero, its remaining steps (Last Light,
  lights off, Sleep/Hibernate preparation) can no longer be silently replaced
  by a new start from the window, phone, a ritual, a routine or autopilot.
  The window now keeps "Cancel session" (and Esc) during those steps and says
  what is next. Emergency Override also cancels during the Sleep/Hibernate
  preparation, and the "PC slept through it" check runs again right before
  the power request.
- Background PowerShell is bounded: every call has a hidden window, a time
  limit that stops it, and an output cap. The battery/power-plan check for the
  phone now runs only while a phone is connected, never stacks, and backs off
  for 15 s after a failure. Before, it started two PowerShell processes every
  15 s all day, even with Companion off, and a stalled one was never stopped.
- Quitting now waits (up to 8 s) for this PC's Companion firewall rules to be
  removed. Before, Lights Out exited first and left a rule pair behind on
  every quit.
- Importing a backup can no longer switch on forced shutdowns, Autopilot,
  the system-wide quick-start shortcuts or calendar auto-start, or switch
  Test Mode off. A backup may still turn those off; turning them on stays a
  choice made on this PC.

## v11.3.4 — 2026-11-27

A look-and-feel release; no behaviour change.

- App icon: the broken-O mark returns (night badge, teal O, flicker particle;
  the lamp leaning in at large sizes), drawn per size for a sharp taskbar.
- The header wordmark is larger with a brighter beam on taller windows.
- Night-blue background with lamp spill, a moonlit wash and a floor glow.
- Narrow windows keep the plan's end time on one line.

## v11.3.3 — 2026-11-27

- Automatic time format follows the Windows regional format, not the app
  language.
- Reopening Settings right after Back/Cancel can no longer lose edits to a
  late reload.
- Ritual dialog: Cancel is a quiet red text button with room under Skip/Next.
- QA: the desktop gate walks a standard ritual before expecting a run, and
  its native input worker survives control characters in window titles. Full
  e2e passes.

## v11.3.2 — 2026-11-27

A design release; no behaviour change.

- Tonight: the idle dial leads with the time (Local time above, session name
  below); the plan card leads with the end time; Duration and Ending share one
  label column; the running dial drops the repeated end line and the Test Mode
  chip; Cancel lines up with Pause and Snooze.
- Schedule: Bedtime rules and One night only follow Next bedtime; the month
  planner, Calendars and import/export follow; an empty schedule says so in
  words; compact calendar days.
- Devices: each card's state sits top right of its header.
- Night Modes: unavailable modes read as a footnote.
- Proof: before the first receipt the page says "No runs yet" once.

## v11.3.1 — 2026-11-27

Follow-up fixes from the v11.3.0 engineering audit.

- Quitting during the last moments of a real run (while the unsaved-work check
  runs) now stops the ending: no light-off, no power request.
- A blocked ending (Wi-Fi Guard restore unconfirmed, unsaved-work check
  unavailable) restores the room it dimmed instead of leaving it dim.
- A new run started over an earlier run's dimmed room restores the room first.
- Only Lights Out's own Hue pairing can set the bridge certificate pin.
- Tonight: the dial no longer repeats Test Mode or the end time; Cancel lines
  up with Pause and Snooze, and the running heading fits on one line.

## v11.3.0 — 2026-11-26

A production audit release. Every change below came out of an adversarially
verified audit of the Windows app, its packaging and the Android source: no
surprise power actions, nothing left behind on the PC, no credentials in files
that leave it.

### New in this release
- Drag the Tonight dial up or down (or use the mouse wheel or arrow keys) to
  set tonight's length while idle; it does nothing while a run is active.
- Taskbar: a sharper app icon, a badge while a run is active (amber in Test
  Mode, rose for a real action) and Pause / Snooze / Cancel taskbar buttons.
- Light cues (Settings › Lighting, all off by default): a warm "wind-down
  heads-up" when the bedtime reminder fires, a violet "Autopilot starts soon"
  and a soft pulse when your phone or a family PC pauses, snoozes or cancels.
  Cues use only lights that are already on, put them back exactly and never
  switch a light on. Preview buttons show each cue.

### Smart lights
- Dimming now follows the countdown: pausing or snoozing no longer turns the
  lights off early.
- Hue: cancel restores only the lights Lights Out dimmed and never switches a
  light back on that you turned off; each light dims from its own level; the
  bridge certificate is pinned on pairing; "Load groups" works; slow bridges
  can no longer delay the power action.
- WiZ: lost packets are re-sent; a bulb that never answered is reported.
- Webhooks: one request at a time, only 2xx counts as success, and the full
  URL is no longer shown in messages.
- Lights are restored if you quit during a real run.
- First Light now plays when the wake task starts Lights Out (it previously
  played only if the app was already running).

### Phone Companion firewall
- Leftover "Lights Out Companion" firewall rules from earlier sessions are
  removed automatically; rules of a copy that is still running are never
  touched.

### Safety: power actions
- A real shutdown, restart, sleep or log-off timer whose deadline passed while
  the PC was asleep or hibernated (lid closed, idle sleep, Modern Standby) now
  ends as **missed** instead of firing seconds after the PC wakes. The bound is
  the 5 minutes autopilot already uses, checked on the first tick after wake and
  again right before the power request. Nothing powers off, Wi-Fi Guard and
  lights are restored, the receipt reads "Missed · nothing ran", and partners
  are not told the run was cancelled. Test Mode rehearsals still complete.
- Cancel works until the power request is sent. During Last Light, the
  unsaved-work save delay and the Sleep/Hibernate pre-commit, the tray (new
  "Cancel pending power action"), Ctrl+Shift+X, the phone and family controls
  now cancel, as the notifications promised. A quick start can no longer
  replace a power action that is still being prepared.
- Emergency Override stops the timer before contacting accountability partners;
  slow partner webhooks could previously delay the cancel past the deadline.
- Sleep and Hibernate go through a small bundled native helper
  (`WindowsSuspend.exe`, documented `SetSuspendState`) instead of `rundll32`.
  It reads the PC's power capabilities before and right before the request;
  Hibernate needs S4 and a full hibernation file. An unavailable state is
  recorded as blocked with a notification — never a fallback to Sleep or
  Shutdown. Settings and onboarding say Sleep/Hibernate run only if Windows
  offers them. Windows accepting the request is reported as just that:
  physical power state unverified.
- Fail-closed blocks: if the unsaved-work scan fails or times out, or Wi-Fi
  Guard cannot confirm its restore, the real power action is blocked and
  recorded. The scan now allows 15 s (was 5 s) so slower PCs do not silently
  skip bedtime; a found "Save changes?" dialog still gets a 10 s delay.
- A phone-started Night Mode can only shut down, sleep or restart — never
  hibernate, lock or log off — whatever the catalogue says.
- The global quick-start shortcuts Ctrl+Shift+L and Ctrl+Shift+1–4 are **off by
  default**: they started real timers from inside any app and swallowed those
  keys from Excel and others. Cancel, pause, snooze, show/hide and Last Light
  preview shortcuts are unchanged (advanced: `app.globalQuickStartShortcuts`).
- Jump-list "Start 5/15/30 min timer" now works while the app is running
  (idle only, Test Mode from settings, never forced).
- The grace warning fires when the countdown crosses the threshold, so a
  skipped tick or fractional grace value can no longer drop it.

### Test Mode and receipts
- Test Mode now skips every automatic effect, not just the power action:
  lights dim/off/restore, Night Light, closing apps, media pause, Wi-Fi Guard,
  the Content Blocker, window lockout and partner messages. Rehearsals neither
  create nor consume snooze debt. Manual device controls stay live, and the
  Devices cards say "Skipped in Test Mode". (This supersedes the v11.2.0 note
  that Test Mode held back only the power action.)
- Receipts record what was actually observed — timer elapsed, action requested,
  command started, Windows' return — and never claim the PC really powered off
  ("Windows outcome unverified"). New `blocked` and `missed` results; older
  receipts are labelled unverified. Receipts are written through a pending file,
  atomic rename and backup.
- Media auto-pause sends the play/pause key only when Windows reports a session
  that is actually playing, and a cancel resumes only the app that wind-down
  paused, if its current session is still paused (a browser counts as one
  app, whichever tab is current). Completion never restarts music
  before Sleep or Lock.

### Wi-Fi Guard (opt-in, experimental)
- A durable, credential-free recovery record (provider and the Wi-Fi adapter's
  GUID only) is written before any network change and cleared only after a
  confirmed restore. If the app crashes, is force-quit or loses power while
  blocking, the next launch restores internet — or, if you chose to keep
  blocking, says so. Quitting restores first (up to 8 s). If the record cannot
  be written, no network change is made. Adapter restore targets only the GUID
  captured before disabling. Unit-tested only; real router/adapter behaviour is
  not qualified.
- Block and restore are serialized per run, completion always restores, and the
  Restore internet button retries the captured transaction.

### Security and privacy
- "Export all data" no longer writes credentials to the backup file: router,
  webhook, calendar and Hue secrets, the phone pairing token, the smart-lights
  verification and any in-flight timer are left out. Importing a backup —
  including an older plaintext one — never overwrites or redirects this PC's
  credentials or their router/bridge destinations, never imports a pairing
  token, never turns the phone Companion on, and never restores a timer.
- More fields are encrypted at rest with Windows safeStorage: router
  credentials, webhook URLs/headers/bodies, private calendar URLs and partner
  webhooks. Saving fails rather than writing plaintext if encryption is
  unavailable, and credentials this PC cannot decrypt (for example after a
  profile move) are no longer erased by an ordinary save or import.
- The smart-lights verification no longer contains the Hue key, webhook URL or
  body template; existing verifications carry over, and the old plaintext form
  is removed from settings.json and its backup.
- The main window and desktop widget only ever load their own bundled page.
  Dropping a file onto the window is ignored; a dropped HTML page could
  previously replace the app with the full app bridge.
- `startup.log` rotates at 1 MiB; refused phone connections can no longer grow
  it without bound.
- The updater contacts only `theprooffoundry.com` (at launch and every 4 hours)
  and downloads from `downloads.theprooffoundry.com` only when you choose
  Download, verifying size and SHA-256; redirects are validated by hand.

### Reliability
- Calendar auto-start looks back to its last completed check (1–5 minutes), so a
  slow provider fetch or skipped poll no longer drops an event; a slept-through
  event stays missed. Provider fetches always finish (mid-download resets and
  stalls end with an error), oversize feeds say "too large", and iCal events
  with a time zone start at the right instant (IANA and common Windows names,
  across DST). An event whose time zone cannot be recognised — including bare
  abbreviations like "BST" — is listed but never auto-starts.
- Upgrading from a pre-v11 single bedtime schedule keeps that schedule (time,
  days, action) instead of replacing it with the default nightly 22:30 shutdown.
- A custom smart-light webhook body that is valid JSON, or a password that looks
  like JSON, survives a restart unchanged.
- Settings are flushed to disk before replacing the previous file, an antivirus
  lock is retried, and a failed Test Mode / Force write is reported and the
  toggle shows what is really in force.
- Autopilot uses the learned bedtime, re-arms nightly, persists its armed time
  (a stale arm becomes an honest `missed` receipt), and a Windows Scheduled Task
  (`LightsOut-AutopilotWatchdog`, bedtime − 15 min) relaunches the app minimized
  in time. The task never performs a power action. QA and proof launches never
  touch it, and a disarm only deletes the task when it launches this same
  executable.
- Profiles with ids an older build accepted keep a stable id, and schedule rules
  that use them keep working. Custom Last Light finales are capped at 32 with a
  clear message. The first night after upgrading no longer overwrites the
  previous bedtime-deficit entry.
- Router-provider Wi-Fi Guard calls re-validate `routerIp` at request time and
  refuse anything that is not a private/local IP literal.
- A clean quit is recorded in `startup.log`.

### Windows packaging and release
- Pinned official NSIS 3.11 (SHA-256 verified; a preconfigured NSIS root is
  trusted only if it matches the pinned archive) with build-generated exact-file
  uninstall manifests, safe install-directory validation and active-process
  checks. Upgrading over an earlier install first removes that build's
  app-owned runtime folders (only after a lock check confirms the app is not
  running), so a later uninstall leaves nothing behind.
- Uninstall removes the real Run-at-login entry and the watchdog / First Light
  scheduled tasks only when they launch the copy being uninstalled; another
  Lights Out copy keeps its own. QA launches never change the owner's login
  item or scheduled tasks.
- Release provenance marks a build as not clean when any packaged app file or
  packaging input (including scripts they load) is untracked, ignored, staged
  only or edited; strict release verification refuses it.
- Electron ^43.8.4 (provisioned at 43.8.4); eslint 10.15.0 (0 npm audit
  vulnerabilities); ws 8.22.0; png-to-ico 3.0.2. Pre-rendered tray icons moved
  `sharp` to devDependencies. CI actions are pinned to commit SHAs, runtime
  dependencies are audited and the release-notes file is required.
- The root launchers "Windows Force Shutdown in 1 Hour.bat" and "Cancel Windows
  Force Shutdown.bat" were removed: force shutdown is only ever an explicit
  in-app choice.

### Desktop UI
- The idle clock always shows local time ("Ready · not started"; "If started now
  … today/tomorrow"), with a live "Now" line during a run.
- Calendar Routine v1: per-rule "Always use Test Mode", "Actions on this PC",
  and a recent routine outcomes list. Routine files (`lights-out.routines` v1)
  import and export; imported rules stay disabled and in Test Mode.
- WiZ timer experiences (Room Hourglass, Orbit, Ember) with a screen-only preview
  and a soft finish beacon.
- Phone Companion protocol v3: request IDs, acknowledgements and idempotent
  retries, including starting a Night Mode from the phone.

### Android (standalone app; debug-qualified only)
- Phone First Light (off by default): a wake reminder plus optional WiZ
  sunrise. The reminder has its own exact alarm and alerts once per morning,
  the ramp holds one bounded wake lock so it keeps stepping with the screen
  off, Stop sunrise keeps the reminder, and a kill or app update mid-sunrise
  never loses the morning (after a reboot, First Light is re-armed once the
  phone is first unlocked). Without Alarms & reminders access the reminder
  arrives "around" the wake time.
- Light experiences and beacons, routine import/export and outcome history, a
  redesigned Tonight / Lights / Routines / Schedule layout with 48 dp targets.
- Android 15+ edge-to-edge insets on the PC controls and scanner screens;
  large screens rotate without reloading the paired PC page.
- Toolchain: Gradle 8.14.6 (pinned SHA-256), AGP 8.13.2, Kotlin 2.3.21,
  compileSdk/targetSdk 36, CameraX 1.6.2.

### Not in this release / not qualified
- Secure device pairing (handoff) ships in source but is gated off on both
  platforms.
- Physical sleep/hibernate/shutdown outcomes, First Light wake, overnight runs,
  real router/adapter behaviour (including the new Wi-Fi recovery), real WiZ,
  phone and OEM battery behaviour, and Android 16 KB page-size compliance are
  not established by automated tests.
- The Android app has debug/emulator qualification only; no production-signed
  APK ships with this Windows release.
- Moving back to v11.2.0 after running this version cannot decrypt the newly
  protected integration credentials (re-enter them there).
- The suspend helper is compiled at build time without a deterministic
  compiler, so installer and ZIP hashes differ between builds of the same
  commit (each build's own manifest and checksums remain exact).

## v11.2.0 — 2026-10-16

### Release qualification
- Fixed Linux proof-process ownership inspection so cleanup tests stop their own child processes; test fixture cleanup also runs after assertions fail.
- CI uses the supported Node 22 runtime, bounded test execution, explicit Electron provisioning, and isolated Android debug tests/lint/build.
- Qualified Linux and Windows unit/smoke checks, packaged LAN/firewall and Night Modes behavior, installer/portable integrity, installed settings layouts and clean QA uninstall. Source-extraction fixtures handle Windows line endings; geometry checks preserve exact restore behavior across Windows desktop/server frame differences. Android DST coverage uses historical transitions after Vancouver's timezone-policy change.
- Windows packaging produces a verified NSIS installer and deterministic portable ZIP, with source/runtime provenance and SHA256 checksums. Installer QA preserves production registration and user data.
- Android source is reconciled with the standalone timer, direct WiZ controls and native calendar/routine work. Android qualification is debug/emulator only; this Windows release does not include a new production-signed APK.
- Physical bulb/phone/router reliability is not established by UDP fixtures or emulator results. WiZ automation remains opt-in and experimental.
- Quiet House, School Night, family-member management, focus scoring and screen-time enforcement remain deferred.

### Changed
- Polished the desktop Settings layout with a compact search header, consistent
  icon navigation, readable forms, grouped WiZ controls and a persistent save
  footer. All categories fit the minimum-height window. Ctrl+K or / focuses
  search; arrow keys and Home/End navigate categories. Failed saves keep the
  form open with unsaved edits, and repeated Save clicks are blocked in flight.
- Desktop WiZ settings now include individual light selection, locally named
  rooms, brightness, white temperature, custom color, and WiZ presets. Discovery
  preserves selection. Chosen looks apply to already-on lights at dim start;
  Send test action explicitly applies the selected brightness and look.
- WiZ wind-down rechecks live power before each change and never sends power-on
  with a dim command. Switching a light off in WiZ releases it for the run,
  including cancel and completion. Disabling or changing the setup invalidates
  pending dim operations. Cancel restores only lights changed by the dimmer.
  Morning sunrise also stops updating a WiZ light switched off manually after
  its initial wake action.
- Android now opens to a standalone offline phone timer with the countdown ring,
  optional analog idle clock, pause/resume/add/cancel, saved native countdowns,
  foreground notification controls and screen-off completion alerts. A separate
  PC controls screen preserves QR pairing and remote desktop control. Android
  permissions are explained in-app; the local native bridge is isolated from
  the remote PC WebView. Debug installs remain separate from production.
- Redesigned Settings with a searchable category menu, clearer section hierarchy,
  and a dedicated Lighting page using the existing Lights Out colours and type.
- Added WiZ local discovery, passive verification, explicit test actions, gradual
  dimming from current brightness, and restoration on cancel. Existing Hue and
  webhook connections remain available; automatic lighting remains opt-in.
- Added a month planner and weekly, monthly, and individual-date rules with saved
  routines, countdowns, selected months, and last-day support. Scheduled runs wait
  until their chosen time, record each occurrence to prevent repeats, preserve
  Test Mode, and skip deleted routines. Failed saves restore the previous rules.
- Removed the breathing overlay, its automatic Last Light trigger, and breathing
  steps from default and legacy saved routines. Added two hidden decorative star
  signatures with reduced-motion support.
- Countdown ring is now the default clock face, with Analog clock available
  beneath the idle dial and in Appearance settings. Explicit analog preferences
  are preserved; the old hybrid default displays the countdown ring.
- The clock uses a clean, thin ring and a larger reading. Active timers show
  time remaining and their end time; paused timers say they are on hold.
  Mini mode, fullscreen layouts, Dawn, and 12/24-hour readings use the same faces.
- Tonight now groups the plan in a clear card, with the Start action after
  duration and ending choices. Readiness cells keep consistent spacing and fit
  the minimum window. Dawn uses a light clock face with readable dial marks.
- Devices keeps status badges clear of headings. Phone badges distinguish
  local access, waiting for a phone, connected phones and failures; the full
  endpoint status stays available below the heading and in the readiness tooltip.
- Packaged UI checks now cover dark and light layouts at three window sizes.
  Native tests open Power & Safety and Proof before interacting with their controls.
- Updated the locked Electron runtime to 43.7.11 and Sharp to 0.35.5, with patched
  brace-expansion and undici resolutions. Provisioning now checks the declared
  minimum version, including its minor and patch numbers.
- Wi-Fi firewall creation, port changes, rollback and removal now target unique
  rules owned by the current process, preserving other running Lights Out builds.
- Night Modes runtime qualification now advances its own clock as well as its
  polling cadence. Its completion check is required in CI and full E2E runs.
- Packaged validation now has a local-only lane (`npm run test:packaged-local`)
  that checks the seven-item navigation, Test Mode timer controls and companion
  recovery without opening LAN access or changing existing firewall rules.
- Companion runtime proof now verifies that a duplicate desktop start preserves
  the active run, then explicitly cancels it before testing a new run on reconnect.
- Sharp's prebuilt N-API binary needs no Electron ABI rebuild for these updates.
- Proof: the receipts ledger's "Clear All Receipts" is now a two-step
  "Delete all receipts…" with an inline confirm (Keep is focused). Deleting is
  still permanent. The Proof hero no longer has Close / dismiss buttons, and
  "Play Tonight Again" reads "Start tonight's plan".
- Buttons, fields and chips share one system: every control uses the app
  font (nothing falls back to Arial), buttons are pills (violet primary with
  dark ink, a deeper red with white ink only for destructive actions), fields
  are dark in every dialog with light native pickers kept in Dawn, and chips
  share one pill shape (Test Mode / Forced chips read uppercase). Page,
  dialog and onboarding titles use the Bahnschrift display face. Button labels
  read in sentence case, including the Start and Night Mode CTAs.
- Hovers follow the chosen accent: the hover colour is now the accent
  darkened, so every hover visibly changes for every accent (it was the
  accent itself, so many hovers did nothing).
- The Saved Profiles dialog is now the dark My Modes manager ("Save tonight’s
  plan as a mode", Name, Kind, "Save mode", "Your modes", "Search modes…").
  New modes default to Routine; saved modes keep their kind and avatars.
- Times follow your 12-hour / 24-hour setting everywhere on the desktop: the
  session end, Proof's hero and history, the ledger, the Schedule hint, its
  start notice and Tonight's Schedule note. 12-hour times read "5:53 PM",
  with no leading zero.
- The ledger groups runs by night ("Night of Tue, Oct 6"); a run after
  midnight under that night shows its time with a "+1 day" marker.
- The footer keeps the mode after a run: it reads "Test Mode | Cancelled" or
  "Real · Shutdown | Done" instead of replacing the mode with the outcome, and
  shows an outcome only while the mode still matches. The branding line, the
  version and the footer buttons are easier to read.
- The default session is called "Countdown" (Tonight: "Countdown · 28 min" /
  "Start countdown"; Proof: "Countdown"); a Night Mode, a My Mode or a name
  typed on the ring is used instead. A session's first phase reads "Running";
  "Focus" now means only Focus Sessions.
- Test Mode now lists the wind-down effects that still run (for example
  "closes 2 apps · blocks sites") in Settings › Power & Safety and on
  Tonight's plan. Test Mode holds back only the power action; that has not
  changed, the app now says so.
- Toasts on Tonight sit above the readiness rail, and pausing or resuming on
  Tonight goes to the notification centre without a toast.
- The navigation rail stays during a session: starting a run (from Tonight,
  the phone, Schedule or the tray) no longer removes it or shifts the page.
  The Tonight icon turns teal while a session runs and amber while it is
  paused. Mini mode and the full-screen clock stay rail-less.
- During a session the footer status pill leads back to the session: on any
  other page it opens Tonight (it never opens Settings or changes the mode
  mid-run). Idle, it still opens Power & Safety.
- Tonight's readiness cells (Phone, Lights, Network, Safety) open the place
  where you fix them: the matching Devices card, briefly outlined, or
  Power & Safety. They work while idle; during a session the values stay
  fully readable.
- The mini window can be moved by its top strip. The strip disappears while
  any dialog, overlay, first-run setup or menu is open, and double-clicking it
  never maximizes the mini window.
- About fits one screen: the wordmark is the title, the version is a single
  chip, the update check sits in one row and the full key map is shown in two
  columns.
- The window header is open in the night themes (Dawn keeps its solid
  header), the rail starts under it, and rail labels sit on one line. The
  header lockup reads LIGHTS OUT (the O is drawn at the weight of its
  letters), the lamp's beam reads a little stronger, and its flicker dust
  stays inside the beam. Launch and the full-screen clock no longer paint a
  keyboard focus ring on the rail.
- Tonight's ring is a thinner instrument: a fine arc over a calm scale, with
  the logo's broken O just outside it while a run is active, and larger
  digits sized by the ring that no longer wrap. A small mark shows where
  winding down begins, only when the run really has a winding-down phase.
- Winding down no longer looks paused: it dims the violet instead of turning
  amber. A paused run shows the arc cut at the O's three gaps (amber), and a
  REAL Last Light is red and thinner (a Test Mode Last Light stays amber).
- The default session name ("Last Call") no longer shows during a run or on
  the full-screen clock; idle it is muted but still editable. A name you
  chose still shows.
- The session console has one Pause rule: Pause is a violet-tinted control
  while running, and Resume is the filled violet button while paused. The
  room's flicker dust no longer shows through Pause, Snooze, Cancel session,
  the dial, Night Mode cards or the Session History card.
- Tonight's plan makes the end time its largest fact, and the Ending choices
  keep their widths when you change the selection (they no longer carry
  glyphs). The full-screen button is a quiet "Full screen" label under the
  dial.
- The full-screen clock fits the window: it is laid out at real size (no
  scaled blow-up), with no scrollbar, no wrapped labels and no lamp beam from
  an empty corner. The Test Mode / REAL pill and the exit stay visible, and
  your clock size still applies.
- The desktop widget matches the ring: the instrument digits, the broken-O
  track and a dimmed violet while winding down. Its Test Mode / REAL line is
  unchanged.
- The phone's run screen is the desktop's instrument: a thinner arc with the
  logo's broken O just outside it, and the arc is cut at the O's three gaps
  while paused. Winding down is a dimmed violet (no longer amber, so it never
  looks paused), and a Test Mode Last Light is amber on the phone, never red.
  The digits use the condensed instrument face, and Night Mode chips read in
  sentence case ("15 min", "Sleep").
- The phone ring says what will happen: "Test · no shutdown" (amber) or
  "then shut down", with "Test ends …" / "Lights out …", and a "WINDING DOWN"
  or "LAST LIGHT" line only in those phases. Paused reads "Clock stopped" on
  a dimmed, haloless ring (on short or narrow phones the ring keeps just
  "Paused"); the TEST MODE / REAL ACTION badge stays at full strength.
- Phone times follow the phone's own clock format ("1:14 AM" on a US phone,
  "01:14" on most others). The PC does not send its 12/24-hour setting, and
  sending it would change the phone protocol.
- The phone names a run like the desktop: its Night Mode, the name you typed,
  or "Countdown" ("Custom Timer" is gone).
- On the phone, Add time (one joined +5 / +15 / +30 bar), Pause and Stop sit
  at the bottom in thumb reach while a run is active, with the ring centred
  above them. They stay in the page flow (never pinned over it), so on a
  short, landscape or zoomed screen they scroll and never cover the TEST
  MODE / REAL ACTION badge or the ring. Pause is a violet-tinted control at
  Stop's weight while running; Resume is the filled violet button while
  paused. Details still opens below Stop and is never covered. When the
  reading briefly goes stale (for example when the phone wakes), the layout
  holds still; only the dimming changes, so nothing moves under your thumb.
- The phone's link bar leads with the PC's name (no "Target PC:" prefix on
  screen, a small monitor glyph instead) and shows a fresh reading as a small
  teal dot; a stale reading still shows the full amber line.
- Stopping from the phone says exactly what it does: "This will stop the
  timer, and this run's shutdown will not happen"; a Test Mode run says "This
  will stop the timer. This is a Test Mode run: no power action was
  planned." After a confirmed stop with at least 15 seconds left (and not in
  Last Light), a calm strip says "Run stopped · <time> · <PC> will not shut
  down for this run" for up to 10 minutes, until the next run, until you
  dismiss it, or until the phone's reading goes stale (for example after the
  phone sleeps). The phone toast is a branded card, and the buttons
  read "Stop tonight's run" / "Keep running".
- At rest, the phone previews tonight's plan instead of a dead "LAST CALL
  0:00 IDLE" ring: "Tonight's plan · 30:00 · then shut down" with "Lights out
  <time> if started now" (in Test Mode: "Test run · no power action" / "Test
  would end …"). The preview shows only once the PC has reported whether it
  is in Test Mode; while checking or stale the ring shows "—".
- One plan card holds the duration chips (15 / 30 / 45 / 1 hour / 90), the
  "Ends with" choice, a Custom stepper (5-minute steps) and one Start pill
  that names the duration. Night Modes follow it under "Or pick a Night
  Mode".
- Every phone start now goes through a branded Start sheet instead of the
  browser's confirm box. It shows the duration, the ending and the estimated
  end time, and states Test Mode or the real action ("Start test run" /
  "Start · will shut down") from the PC's setting at the moment you tap
  Start. A duration chip still takes two taps (the chip, then Start), as it
  did with the old confirm; the desktop's chips still start in one tap.
- The phone says Test Mode the way the desktop does: "TEST MODE · No PC power
  action will run."
- The phone's Night Mode sheet states the plan once: the duration, the
  estimated end time for a direct start ("Test would end ≈ …" in Test Mode,
  nothing for a guided wind-down), the action and the ritual. It is now a
  proper dialog: the page behind it can't be reached, Tab stays inside, and
  focus returns where you were when it closes. Night Mode cards lose their
  teal top edge (teal now only means live / connected).
- The phone connection mode is called "Same Wi-Fi" everywhere: the desktop
  mode button (it read "Connect Phone"), the status pill, the Devices hint,
  the phone's pairing steps and the Android companion README.
- Phone pairing shows one lamp, the Lights Out wordmark, instead of a second
  grey lamp tile. Its beam stays dim until the PC really answers, then lights
  up once. The pairing-code field is larger and centred, and the "same Wi-Fi"
  note is easier to read.
- Devices: a satellite that is off says what it does ("Pause, add time or
  stop from bed…") instead of "Off." again, keeps its honest Off status, and
  carries one violet call to action ("Set up phone", "Set up Same Wi-Fi",
  "Connect lights", "Choose devices"); the whole card opens its settings, and
  only those cards react to hover. Ready and live devices carry the teal beam
  and glow; attention, error and off cards never do. This PC is the hub: the
  logo's broken-O ring coloured by its real state, a digital sub-grid, the
  host name as an identifier and the strip values in the instrument face
  (Test Mode amber and REAL red still win). Family PC rows have pill
  controls, with Stop in the red outline grammar. Card hairlines follow every
  theme (Dawn, Ember, Carbon) instead of a fixed dark blue-grey.
- Devices says which features still act in Test Mode: in Test Mode, the
  Smart Lights and Wi-Fi Guard cards state that they run too (Test Mode only
  holds back PC power actions), from the same reading as Settings and
  Tonight. Outside Test Mode the notes are hidden.
- Night Modes reads as a library: each Ready card has its own poster from the
  Lights Out world (a crescent over a broken horizon, the desk lamp and its
  beam, a screen with end credits, the lamp with its beam cut short), and the
  duration ring is an instrument with a big numeral over its unit ("15 / MIN",
  ">2 / HRS"), so the duplicate duration chip is gone from full cards. Modes
  that hand the screen to the guided ritual say "Ritual" on the card.
- My Modes now sit right after the presets, before "Not available yet", with
  a "N saved" count; the not-available shelf is one row of ghost pills. My
  Mode cards are keyboard-reachable (Tab, then Enter or Space), show the
  duration in the same words as Night Modes, and a card click or Enter while
  idle loads the mode and lands on Tonight with that plan.
- A Night Mode's detail opens as a poster spread whose ring draws once
  (instantly with reduced motion), with a one-line "Direct start" / "Guided
  ritual" spec instead of the repeated Details table, and a forward chevron on
  Use Tonight (it arms the plan; it never starts it). In Test Mode the detail
  also lists the wind-down effects that still run.
- The "Not available yet" reasons no longer deny multi-device control: Quiet
  House is "a house-wide mode that settles every device at once", not built
  yet; School Night needs router-level Wi-Fi control Lights Out does not have
  yet.
- The My Modes manager asks inline before deleting or replacing a mode (press
  "Delete" then "Delete?", or Save mode twice), with no browser dialogs. Its
  rows no longer overlap, and reordering uses labelled chevron buttons. The
  right-click "Delete…" opens the manager at that mode with Delete armed; it
  never deletes in one click.
- Schedule's hero is now an instrument: the next lights-out in big numerals
  inside the logo's broken-O dial, a line that spells out "Countdown from
  22:30 · Shutdown at 23:30" ("Test ends" in Test Mode), and the one
  Auto-start switch right beside it, with what it means underneath. It says
  "Next lights-out" only while Auto-start is on; otherwise "Next bedtime".
  When every rule is switched off it says so.
- Bedtime rule cards lead with the time the action lands, show a 7-day track
  with today marked, and use icon Edit / Delete buttons. Deleting a rule now
  asks for a second click ("Delete?") within 4 seconds, the same way My Modes
  does; Escape, leaving the button or waiting cancels it.
- The rule editor is a dark two-column form whose labels focus their fields
  ("Minutes before the action" for the countdown length).
- Calendar checks say what happened: the button reads "Check feed" / "Check
  calendar", shows "Checking…", then "Reached · N events in the next 14
  days" or a fixed reason ("Couldn't reach this feed (timed out)", "Sign-in
  expired or not allowed"). A broken feed no longer looks like an empty one,
  and no feed URL or token ever appears in the status or the logs.
- The One night only date field stays hidden until its switch is on (no
  empty "mm/dd/yyyy" box), and choosing a time says "Test Mode countdown to
  …" or "Shutdown at …" instead of "Schedule target selected".
- Proof shows how long a countdown really ran: a Test Mode run cancelled after
  10 seconds reads "RAN <1m of 25m" in the hero, "ran <1m of 25m" in Session
  History and "<1m / 25m" in the ledger. A snoozed or unfinished run says
  "25m planned" instead of inventing a number.
- The ledger separates mode from outcome: "0 real · 59 Test Mode · 59 on this
  PC" sits above the outcome bar, whose Test segment now reads "Test
  completed". Interrupted keeps its attention amber as a solid square, so only
  the hatched dot means Test Mode. The ledger lists every stored receipt (up
  to 100), never fewer rows than its total.
- The Proof hero is one instrument strip (Ran, Action with its pauses and
  snoozes, Started, Ended) with a single Test Mode / REAL mark. The receipt
  total moved to the page head ("59 receipts · this PC"), and "Open receipt"
  opens the ledger on that run's row.
- "Start tonight's plan" on Proof now goes to Tonight first and starts there;
  if Tonight can't open, nothing starts.
- Routine drops the achievement trophies, the score ring and the 30-day grid
  that called Test Mode nights "Missed". Its details are one strip of real
  numbers (Real streak, Best, Real completions, Avg lights-out, Before 11 PM ·
  last 7 nights, Routine score) and the weekly report no longer counts
  achievements. The streak line stays muted until a real streak exists.
- With no receipts yet, Proof says "No runs yet" and offers "Plan tonight",
  which opens Tonight without starting anything.
- Copy proof copies a complete receipt: its id, the Test Mode / REAL line
  first, the result in words (never "Completed" for a Test Mode run), the
  action, planned and ran lengths, start and end times. The button itself
  confirms with "Copied".

### Fixed
- Starting a ritual Night Mode (Lights Down, Movie Wind-Down, Full Shutdown)
  while the guided ritual is turned off in Settings › Automations now fails
  with a clear message, on the desktop and on the phone, instead of showing a
  countdown that never ran. With the ritual on, a phone start of those modes
  (which runs the ritual straight through to its countdown) is reported as
  started, on the phone and on the desktop.
- Wi-Fi Guard on Devices no longer says "Armed" when nothing will block: with
  "block at wind-down" off it reads "Manual only", a provider that cannot
  block another device is not armed, and the Wi-Fi adapter mode reads "Armed
  · this PC's Wi-Fi" (it ignores the device list) and states its cost: this
  PC's own Wi-Fi turns off at wind-down, so a phone or other PCs reaching it
  over Wi-Fi disconnect until it is restored.
- A failed phone companion on Devices explains itself in one plain line (for
  example "Port 58732 is already used by another app. Change the port in Phone
  settings.") and its link reads "Fix in Phone settings". No address or
  pairing code is shown.
- The This PC strip shows only real facts: Battery hides when the PC does not
  report one, the labels read "Ending" and "Ends at", and "Ends at" reads
  "Not running" when idle (never "Idle"). Any hidden cell reflows the strip.
- Stopping, cancelling or finishing a timer no longer pauses the music or
  video you are playing. The Windows media key is a play/pause toggle, and
  Lights Out sent it on every stop to "resume" media even when it had paused
  nothing. It now resumes only players its own wind-down paused (with "Pause
  media at wind-down" on), and turns Night Light back off only if the
  wind-down turned it on.
- Loading a My Mode no longer turns Test Mode off: a mode saved in Test Mode
  can turn it on, and a REAL mode loaded under Test Mode stays a test and says
  so. My Modes chips show what a load would really do now.
- Ctrl+1..9 loads the mode shown on that card (pinned first) and never starts
  a timer; Ctrl+1..6 used to also start a 5–120 min preset. A digit typed into
  the session name no longer starts a preset either. The right-click menu reads
  "Load and start", "Edit…" (opens that mode in the manager) and "Delete…".

## v11.1.3 — Post-Audit Remediation (2026-09-15)

### Fixed
- Updated the transitive build-time `tar` resolution from 7.5.19 to 7.5.22,
  resolving `GHSA-r292-9mhp-454m` without broad dependency updates.
- Automated Electron proof runs no longer create real Windows notification-area
  icons. Tray creation is now idempotent, proof instances explicitly suppress
  the tray, and normal app shutdown destroys its tray icon before exit.

### Verification
- 629/629 unit tests, 261/261 smoke checks, lint clean, 7 syntax checks.

## v11.1.2 — Desktop Consolidation (2026-07-22)

Desktop: 11.1.2
Android Companion: 11.1.1, unchanged

### Changed
- **Startup returns to Tonight.** Normal launches and legacy saved
  `set`/`help` routes now settle on Tonight without flashing Settings. The
  migration completes before the renderer declares itself ready and preserves
  unrelated saved settings.
- **Usable Power, Settings, and Help menus.** Top menus now remain open while
  the pointer enters them and support click toggling, outside-click and Escape
  dismissal, mutual exclusion, arrow-key navigation, Enter activation, and
  focus return. Power choices still select intent only; confirmation and Dry
  Run safeguards remain on the shared start path.
- **Authoritative Use Tonight selection.** A selected Night Mode now drives the
  hero title, duration, action, ritual summary, preview, CTA, start payload,
  active-run identity, receipt attribution, and restart restoration from one
  state. The main process continues to resolve canonical mode identity and
  execution values.
- **Settings is a desktop workspace.** Settings is now a primary in-flow view
  with a persistent category rail and one selected category at a time instead
  of a widened modal or all-category mega-scroll. Save, Cancel, Back, Escape,
  sidebar state, and return navigation share one predictable lifecycle.
- **One primary Start action.** The visible Tonight hero CTA, Space shortcut,
  and Play Tonight Again all delegate to the same command and payload path.
  The hidden duplicate Start control and competing listeners are gone.
- **Focused active-run presentation.** The current countdown and selected mode
  dominate while Saved Profiles, streak content, and prior proof are hidden.
  Pause/Resume, Snooze, Cancel, and Dry Run status remain prominent, including
  while paused.
- **Navigation and terminology cleanup.** Desktop labels, routes, and control
  descriptions now match the consolidated Tonight, Modes, Schedule, Settings,
  and Stats surfaces.

### Fixed
- Registered ritual side-effect callbacks before the renderer becomes
  interactive, closing an early-launch window where a standard ritual could
  reach its timer step without creating the countdown or receipt.
- Replaced the desktop proof runner's preload-existence guess with an explicit
  renderer-ready handshake, fresh debugging ports, console/exception capture,
  route/view/modal diagnostics, and enforced native assertions.

### Safety
- Timer, receipt, companion, and Windows power-action boundaries remain
  unchanged. Dry Run is enabled in all release proof scenarios, and the native
  desktop gate records zero real power actions.
- This release does not claim Windows Authenticode signing.
- Android source, `versionCode`, and `versionName` are unchanged.

## v11.1.0 — Night Modes Library (2026-07-16)

### Added
- **Night Modes Library.** A new Modes panel offers six declarative bedtime
  presets. Four modes are ready to arm; Quiet House and School Night remain
  visibly unavailable with honest reasons. Selecting "Use Tonight" only loads
  canonical duration/action/ritual values into the lobby—it never starts a
  timer by itself. The Electron main process resolves mode identity, receipts
  record the canonical mode ID/title/version, and Night Modes cannot introduce
  arbitrary script or shell execution paths.

### Fixed
- **Static browser preview now initializes Night Modes.** The fallback API now
  supplies the smart-light getter used during startup plus safe preview-only
  Night Modes catalogue/arming methods. This prevents an unrelated missing
  method from aborting initial data loading and leaving the Modes panel empty.

### Verification
- ESLint, entry-point syntax checks, 214 unit tests, 239 smoke checks, the
  20-check Night Modes source proof, an 8-check real Electron runtime proof,
  static-preview interaction checks, and the full portable/NSIS production
  build pass. Real Electron interaction confirmed all four ready modes across
  DOM/preload/IPC/main, canonical receipt attribution, ritual handoff and
  cancellation, an accelerated Dry Run completion, and zero real power actions.

## v11.0.1 — Windows Production Readiness (2026-07-13)

This release includes all desktop work merged after v11.0.0. Android companion
source also changed in the same repository range, but it is not part of the
Windows installer and is not certified by the Windows production proof.

### Added
- **Family Profiles identity and receipt attribution.** Saved profiles can carry
  local family identity metadata, selected identity remains inert until a user
  explicitly starts a timer, and completed-run proof records the selected
  profile without breaking legacy profiles or receipts (PR #24).
- **Display-only profile accents.** Profiles can use an optional accent from a
  constrained palette. The accent is scoped to profile cards and manager rows;
  it never changes the desktop theme or timer behavior (PR #25).

### Changed
- **Settings, header, and pairing presentation.** Advanced options persist as
  they change, the wordmark no longer overlaps narrow desktop layouts, and the
  desktop/PWA pairing and companion-stat cards have clearer presentation
  (PRs #21–#23).
- **Companion diagnostics and host recovery.** Failed pairing attempts are
  surfaced, phone battery display is wired, stale socket callbacks cannot
  replace healthy connections, expired pairing is explained, and offline-host
  retries recover cleanly (commits `8d1e353`, `522adf7`, `85953c7`, `3675674`,
  and `5442ad1`). The Windows installer contains the Electron companion host
  and PWA changes.
- **Android companion recovery source.** Native Android recovery gained saved
  token reuse, subnet discovery, and a load watchdog (`e8dd021`, `85953c7`, and
  `5442ad1`). These sources require a separately signed, installed, and tested
  APK; this Windows release does not claim Android production readiness.

### Fixed
- **Desktop window movement, resizing, and placement persistence.** The custom
  frameless header now exposes a usable drag region, retains the native Windows
  resize border, and includes an explicit maximize/restore control. Manual
  dimensions are no longer overwritten by content mutations, the layout uses
  the available width, and normal window bounds survive Mini Mode and app
  restarts. Restored coordinates are clamped to an available display so a
  monitor change cannot strand the app off-screen.
- **Mini Mode geometry.** Entering Mini Mode now lowers the active minimum
  before requesting its 260×320 geometry. Exiting restores the 480×600 normal
  minimum, display-clamped saved bounds, and the prior maximized state. A real
  isolated Electron BrowserWindow test verifies the resulting geometry and
  relaunch behavior.
- **System volume setting now honors the requested percentage.** The media
  helper previously calculated a clamped volume but referenced an undefined
  PowerShell variable instead of inserting that value into the command. Volume
  commands now sanitize and clamp input, convert it to two-percent key steps,
  and guard the zero-step case so PowerShell cannot interpret `1..0` as a
  descending range. Unit coverage locks the 0%, 50%, 100%, invalid, and
  out-of-range cases. Confirmed dead bindings were removed and intentional
  cross-script renderer exports are now declared explicitly, leaving ESLint
  clean without suppressing dead-local detection.
## v11.0.0 — Serious Night Mode (2026-07-09)

### Fixed
- **Critical: the phone companion was completely non-functional.** Found via
  live device testing (a real phone physically paired against a real
  desktop instance) — every connection attempt silently failed and stayed
  stuck on "Connecting…" forever, regardless of a correct pairing code or
  network. Root cause: two unrelated past markup redesigns each left behind
  a dead DOM reference in `companion.html` (`#pair-reset`, then separately
  `#disconnected`/`#disconnected-msg`) that threw an uncaught exception and
  silently aborted the page's script before it ever attempted a connection.
  Fixed by removing the dead code; the status pill and automatic reconnect
  already covered everything those removed elements provided. Verified
  end-to-end afterward on a real device: real pairing, real WebSocket, live
  connected state. No reinstall needed on already-installed phones — the
  companion app loads this page fresh from the desktop on every connection.

### New
- **Trusted LAN mode.** Enabling "Connect Phone" (the mode that exposes the
  companion server to your Wi-Fi network) now requires explicitly
  confirming a warning that states exactly what's exposed (any device on
  the network with the pairing code can start/pause/snooze/cancel) and what
  stays off-limits (never a forced shutdown, logout, or hibernate).
- **Weekly Reports.** A "This Week" section on the Streaks tab summarizes
  the last 7 nights in plain language (nights logged, streak, bedtime
  consistency, snooze rate, actions taken) with a one-click "Copy Report"
  to clipboard. Built entirely from data already tracked — no new claims,
  no fabricated scoring.
- Full-screen clock mode (reuses the main window, hides all chrome, scales
  the analog clock to read from across a room) — carried over from the
  unreleased tail of v10.4.0's follow-through work.

### Removed
- `companion-mobile`, an unfinished, unused duplicate of the real Android
  companion app (`companion-android`) — no signing setup, no QR pairing, no
  CI or documentation references.

### Descoped
- **Smart light integration** is explicitly not part of this release.
  Code exists (`smartLights.js`) but has never been runtime-proven against
  real hardware, and this project ships proof-first — it stays parked
  until either real hardware is available to test against, or there's an
  explicit decision to ship it labeled experimental.

## v10.4.0 — Phone Companion Easy Connect + Profiles Upgrade + Streaks (2026-07-08)

### New
- **Phone Companion Easy Connect** — redesigned pairing flow with three modes:
  `Off` (disabled), `This PC only` (binds `127.0.0.1`, local machine only), and
  `Same Wi-Fi` (binds for LAN access). Desktop status pill shows live state:
  `Off`, `This PC only`, `Waiting for phone`, `Phone connected`, or
  `Connection failed`.
- **QR + manual pairing** — in `Same Wi-Fi` mode the desktop shows a scannable
  QR code, a manual URL fallback, and a short 6-character pairing code, with
  one-click copy for the manual URL. `This PC only` mode never exposes a QR.
- **Token-protected remote actions** — every phone command requires the
  pairing token; invalid or missing tokens are rejected with a proper
  WebSocket 401/403 response before the handshake completes. A hard safety
  check in the message handler also rejects any command while mode is `Off`,
  independent of the token check.
- **Real-time connection status** — the desktop status pill and the phone's
  own connection state (`Connecting…`, `Connected to [PC]`, `Disconnected`,
  `Pairing expired`, `Wrong network or PC offline`) update live, and the
  desktop shows how many phones are connected. All phone-side timer actions
  require confirmation and are disabled while disconnected.
- **Companion integration smoke test** — `npm run smoke:companion` starts the
  real HTTP/WebSocket bridge and verifies off/local/wifi mode, token gating,
  token rotation, and rejection semantics (`test/companion-integration.test.js`).

### Features (merged from `blackboxai/pr7-scope-cleanup`)
- **Profiles search, filter & pin** — the Profiles panel now has a search box,
  category filters, and the ability to pin favorite profiles to the top.
- **30-day sleep-history grid** — a calendar-style grid visualizes the last 30
  nights (on-time / snoozed / neutral) with hover tooltips; a streak-celebration
  modal fires on milestone streaks.
- **Companion auto-firewall + system status** — enabling `Same Wi-Fi` mode opens
  Windows Firewall inbound rules for the companion port/discovery and removes
  them on stop; the phone view shows the PC power plan and battery charge.

### Internal
- `companion.js` tracks connected client count and emits `status` events;
  main process broadcasts `remote-control-status` to the renderer on every
  state change.
- Updated `main.js`, `renderer.js`, `companion.js`, `companion.html`, and
  `styles.css`.

## v10.3.0 — Ritual Mode + Intelligence (2026-06-28)

### New
- **Ritual Mode** — guided bedtime ritual chains multiple systems together:
  breathing → content block → dim → timer → smart lights. Each step auto-advances
  or awaits acknowledgment. Fully skippable and configurable. "Begin Ritual" button
  on the main lobby.
- **Stats Dashboard** (`statsDashboard.js`) — single IPC that aggregates sleep score,
  debt, override history, streak, screen time, and recent receipts for the STATS panel
- **Smart Suggestions** (`smartSuggestions.js`) — analyzes sleep debt, override history,
  streak patterns to recommend bedtime adjustments and timer durations
- **Notification Center** — in-app notification feed with badge counter. Bell button in
  footer opens a scrollable drawer with all recent notifications (timestamped, colored by
  type). Notifications auto-accumulate from all `notify()` calls.
- **Companion stats view** — phone UI now shows sleep score, debt, streak, override tax
  debt, and autopilot badge in a dedicated section
- **Companion full stats broadcast** — state updates now include aggregated stats payload

### Internal
- New modules: `ritualMode.js`, `statsDashboard.js`, `smartSuggestions.js`
- Smoke suite: 72/72 (+4 over v10.2.0)
- Build files list updated for all new modules

## v10.2.0 — Override Tax + Autopilot (2026-06-28)

### New
- **Override Tax** — escalating cost for hitting snooze. First snooze is free; 2nd
  is logged and accountability partner notified; 3rd+ shortens tomorrow's timer by
  15 min; 4th+ requires a typed reason. Configurable via settings panel: free snoozes,
  tighten amount, max cap, reason threshold. Tray menu shows live cost level.
- **Override Tax settings panel** — full UI to enable/disable, adjust parameters,
  and view live session stats (snooze count, tomorrow's debt)
- **Snooze escalation modal** — renderer popup shows consequences list before
  allowing non-free snoozes, with required reason input for high-level overrides
- **Autopilot Bedtime** — learns your bedtime from streak history (median + std dev),
  schedules auto-start at habitual time with 5-min warning. Fully opt-in.
- **Autopilot settings panel** — shows learned bedtime, confidence, sample size;
  optional manual override time input
- **Companion phone tax indicator** — phone UI shows snooze cost warning when the
  next snooze would be penalized
- **Last Call** — default timer name renamed from "Witching Hour" to "Last Call"
- **Expanded smoke suite** — 68 assertions (+11 over v10.1.0) covering Override Tax
  module, IPC, modal, renderer integration, and Autopilot wiring

### Changed
- `snoozeTimer` now accepts a `reason` parameter for Override Tax compliance
- Tray snooze label dynamically reflects current cost level
- Companion state broadcast includes Override Tax stats

### Internal
- New modules: `overrideTax.js`, `autopilot.js`
- New test: `test/overrideTax.test.js` (11 assertions)
- Build files list includes new modules

## v10.1.0 — Visual Northstar (2026-06-24)

### New
- **Northstar Last Light overlay** — cinematic full-screen wind-down sequence with
  countdown ring, flavor panels, and UNPLUG button (informational-only; power action
  proceeds automatically after the sequence)
- **Northstar Lobby shell** — icon sidebar rail (LIB / SCH / SET / STATS / ?),
  centered header wordmark, and Tonight's Run hero card with PLAY shortcut; shown
  in idle state, hidden while running
- **Northstar Morning Proof hero** — full-width mission-complete card with dynamic
  headline, real stat pills (session length, action, snoozes, total runs), and
  actions: Play Tonight Again / View Ledger / Copy Proof / Dismiss. No fake data;
  streak pill omitted until tracking is implemented
- **Settings persistence for northstar UI state** — active sidebar tab and selected
  mode card now round-trip through `settings.json` alongside existing prefs
- **Timer name persistence** — `timerName` (editable session name) now saves on
  every edit and restores on launch
- **Expanded smoke suite** — +57 assertions covering tray guards, IPC handler
  presence, renderer control wiring, keyboard shortcuts, preview-safe defaults,
  login/warning wording, and preload bridge

### Fixed
- UNPLUG button correctly marked `disabled` with `aria-disabled`; sub-label updated
  to "PROCEEDING AUTOMATICALLY" so intent is unambiguous
- CSS orphaned custom properties wrapped in `:root` block
- Stray closing brace removed from `styles.css`
- `clearLastLightTimers` now correctly handles both `setTimeout` IDs and interval
  wrapper objects from the northstar ring ticker

### Unchanged
- Timer logic, countdown, and phase transitions
- Shutdown execution path (`executePowerAction`)
- Last Light audio/sequence engine
- IPC handler signatures
- PowerShell fallback (`SleepTimer.exe v5.3.0`)

---

## v10.0.10 — Startup crash fix (2026-06-16)

Fixed a packaged-app startup crash (`remoteControl.js` missing from electron-builder
file manifest) and corrected settings saves for WiFi Guard, Content Blocker, and
Accountability.

## v10.0.9 — Streaks tab restored (2026-06-15)

Restored the Streaks tab panel and fixed a cancel-timer error where guided breathing
cleanup could show a red error toast.

## v10.0.8 — Updater download target (2026-06-14)

Fixed in-app updater download target so it selects the real installer asset.

## v10.4.0 — Easy Connect Companion (2026-07-01)

### New
- **Easy Connect for phone companion** — redesigned pairing flow:
  - **Three connection modes**: `Off` (disabled), `This PC only` (local binding), and `Same Wi-Fi` (LAN binding)
  - **QR Code pairing**: Scan from the desktop app to pair instantly in `Same Wi-Fi` mode
  - **Short pairing codes**: 6-character codes for manual fallback
  - **Desktop status pill**: Real-time status indication (`Off`, `This PC only`, `Same Wi-Fi`)
  - **Mobile-first companion UX**: Improved layout, connection state feedback (`Connecting`, `Connected`, `Disconnected`, `Pairing expired`), and action confirmations
  - **One-click copy**: Copy the manual pairing URL to clipboard
- **Security hardening**:
  - Token-protected WebSocket handshake with 401/403 rejection
  - Explicit host binding control per mode
  - Hard safety check in message handlers to reject commands when mode is `Off`

### Internal
- New integration test: `test/companion-integration.test.js`
- Smoke suite: 116/116 (+6 over v10.3.0)
- Updated `main.js`, `renderer.js`, `companion.js`, `companion.html`, and `styles.css`
