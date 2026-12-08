# Light panel and light rules v1 — plan

Status: **plan approved, being built.** Written 2026-12-06. On the same day the
owner accepted the plan's answer to all five open questions ("Yes, as
planned"); they are recorded under Decisions. Nothing here is in a release.
Step 1 (`lightControl.js`, the run release, IPC and tests) is committed
(`5efb617`). Step 2 (the Lights page: `renderer-lights.js`,
`lights-panel.css`, the nav item and the Devices link) is committed
(`f2695c7`). Step 3 (scenes) is built: `lightScenes.js`, scene apply and save
in `lightControl.js`, five primary-window IPC calls, the Scenes section of the
Lights page, the `lightScenes` settings section with import and export, with
`test/light-scenes.test.js` (fuzz included) and a smoke check, committed as
`8a49163`. Steps 2 and 3 were checked in the static preview against stubbed
lights only; no real bulb has been driven by them. Step 4 (the rule model) is
built: `lights.set` and `fromWindowsLightRule` in `routineModel.js` (and its
byte-identical Android copy), and `test/light-rules-downgrade.test.js`, which
runs the published v11.5.2 loader and scheduler (`test/fixtures/v11.5.2`)
against a file with light rules, committed as `6e9916b`. Step 5 (light rules)
is built: `lightRules.js` (validation, occurrences and the runner), the
one-minute check and three primary-window IPC calls in `main.js`, the Light
rules section of the Schedule page (`renderer-light-rules.js`,
`light-rules.css`), with `test/light-rules.test.js`,
`test/light-rules-ui.test.js` and a smoke check. It was checked in the static
preview against stubbed calls only. Step 6 (the proof) is built:
`scripts/light-control-electron-proof.js` runs the real app with a throwaway
profile and the QA power lock against three simulated WiZ bulbs on loopback
(colour, tunable white, dimmable). It lists and sets lights, applies Proof
Foundry and a saved scene, makes a light rule in the Schedule editor and
waits for it to fire at its minute, restarts, and loads the written settings
in the v11.5.2 loader. It passed 7 of 7 checks from source and from a
QA-stamped package on 2026-12-06 (evidence in
`review/LIGHT-CONTROL-PROOF-20261206`), and is now a required lane of
`scripts/e2e-runner.js`. The real-bulb check is still open: it needs the
owner's approval in that session.

A production-look pass followed in the real app (source, isolated profile,
QA power lock, simulated bulbs). It covered the Lights page and Light rules in
all six themes, a light that is not answering, a slow light, no lights set
up, and a narrow window, and audited control names and text contrast. It
fixed these:
- the editor's brightness slider had no accessible name, because its label
  named the `<output>` inside it;
- Aurora's muted text was 4.29:1 and is now 5.8:1;
- a light that is not answering showed a made-up 100% level;
- an old "Did not confirm" note stayed after a Refresh;
- "Confirmed." stayed on every card;
- "Nothing was changed." showed on a page that had changed nothing;
- the editor said "did not answer" when no lights were set up;
- "light(s)" plurals.

As built in step 2:
- A light that is off shows its level and look controls disabled until it is
  switched on, because a change without `on` only adjusts lights that are on.
- Colour shows only for a bulb known to take colour; warmth unless the bulb is
  known not to.
- All on / All off act on the lights the room filter shows, minus a webhook a
  run holds. All on sends `on: true` only, so each bulb keeps its own look.
- Polls never overwrite the result line of the user's last change.

As built in step 3:
- Every scene, built-in or saved, is one chip that applies it. **Edit scenes**
  shows the saved ones with Rename, Delete (pressed twice) and **Only lights
  already on**. A scene's lights are never edited by hand: save it again.
- Saved scenes live in their own settings section, `lightScenes`, not in
  `smartLights`: a Lighting save never touches them, and an older build keeps
  the section as it is.
- A saved scene name cannot repeat another scene's or a built-in's name.
- A light that cannot show part of a look (warmth on a dim-only bulb) gets the
  rest of it instead of nothing.
- Night and Dim are not offered for the webhook, which cannot say whether its
  light is on. The webhook's look cannot be saved as a scene.
- A scene saved from WiZ lights cannot be applied after a switch to Hue (and
  the other way), and says so.
- An import adds valid scenes to this PC's (same ID replaced, at most 16).
- Added after step 5 at the owner's request: a fifth built-in, **Proof
  Foundry**, the brand's cool teal (`#00d1b2`) at 80% on every colour light.
  A white-only or dim-only bulb comes on at 80% in its own white. It is the
  only built-in with a colour, and its chip is drawn in teal.

As built in step 4:
- A light rule's change is `{ mode: 'on' | 'adjust' | 'off', level?, white?,
  scene?, lights? }`. `lights` is `{ scope: 'all' }`, `{ scope: 'room', room }`
  or `{ scope: 'lights', ids }`; a saved scene names its own lights. Only
  listed keys are accepted.
- A light plan is one `lights.set` action on a schedule with no timer, owned
  by Windows. A timer plan cannot gain a light action.
- Light rules have their own occurrence keys (`v1:windows:local:lights:…`),
  so a light rule can never claim a timer rule's day in the ledger.
- `fromWindowsRule` refuses a light rule, so even a light rule misplaced in
  `builtin.rules` never becomes a Shutdown timer in this or later builds.
- v11.5.2 loads, saves and imports a file with `calendar.lightRules` without
  scheduling anything from it, and keeps the key as it is, so an upgrade gets
  the rules back. Routine files refuse light rules.

As built in step 5 (two changes from the plan below; both need the owner's
word before a release):
- **A section of its own, not a Timer/Lights picker.** Light rules have their
  own **Light rules** section on the Schedule page, under Repeat rules, with
  **Add light rule** and the **Run light rules** switch. The Repeat rules form
  is all about a timer (routine, minutes, ending, Test Mode), so it stays as it
  is, and a light rule is never one click away from a timer field.
- **QA launches reach loopback lights only, instead of never running.** In a
  QA, proof or installer-verification launch a light rule runs only when every
  light it targets is a loopback address (127.x), the same rule the Lights
  page follows; any other light makes the occurrence **blocked**. This lets the
  step 6 proof fire a rule against the simulator. A real bulb is never reached
  from such a launch.
- **Run light rules** is off by default. Saving the first rule while it is off
  shows "Turn on Run light rules"; only that click (or the switch) turns it on.
  Turning it on never sends an occurrence that passed while it was off.
- The first check after a launch starts where the last run's checks reached.
  That time is saved while Run light rules is on (`scheduleWatermark.js`). A
  rule due while Lights Out was closed is recorded as **missed**, with "Lights
  Out was not running at that time"; one due in the minute before the launch
  still runs. With nothing saved, a launch looks back one minute, as timer
  rules do. After a sleep or a closed app, occurrences up to a day old are
  recorded; older ones are not listed.
- Light rules show on the Schedule page's month planner ("Plan by date") as
  outline chips with a lamp dot, in time order with timer rules.
- Up to 32 rules, names up to 40 characters. Each rule is checked again in
  main before a save, and every saved rule is checked again on every read;
  one that fails is never run and the page says how many were left out.
- A scene rule set to **Adjust lights that are on** applies the scene only to
  lights that are on. A room or chosen light that is not set up any more is
  counted in the outcome; the rest still change.
- **Built-in scenes in rules** (added in the polish pass after step 6): a rule
  may use Night, Dim, Bright or Proof Foundry as well as a saved scene. Off is
  left out, because **Turn off** does that. Built-in scene IDs are reserved, so
  a saved or imported scene can never take one ("Night!" is saved as
  `night-2`). Scenes had not been released, so no saved library held one. A
  scene that changes only lights already on (Night, Dim, or a saved scene
  marked so) reads "Apply the scene … to lights that are on", never "Turn on".
  **Adjust** applies Bright or Proof Foundry without switching a light on.
- The calendar save the Repeat rules use cannot change light rules or the
  switch: only the light-rule calls can.
- Outcomes in Recent routine outcomes: Lights changed, Some lights changed,
  Failed, Missed, Skipped, Blocked, and Interrupted (Lights Out restarted
  between the claim and the light command; never sent again).

Lights Out controls lights, but on the PC only as part of a timer. A run dims
the selected lights and can switch them off at the end, and First Light
brightens them in the morning. There is no way to say "lights on, 40%, warm"
now, to save a look, or to schedule a light change without starting a
countdown. This plan adds three things:

1. **Light panel:** a Lights page to see and change each light now.
2. **Scenes:** named looks, saved and applied in one click.
3. **Light rules:** Schedule rules that change lights at a date and time, with
   repeats. They never start a timer and never touch PC power or Wi-Fi.

## What exists today

| Piece | Where | What it can do |
| --- | --- | --- |
| WiZ adapter | `wizLights.js` | Local UDP. `discover` (read-only broadcast), `verify` (getPilot), `setLights` (on/off, 10–100% level, 2200–6500 K white, RGB colour, scenes 1–28). Commands go only to configured private IPv4 addresses, at most 32. `normalizeDevices` keeps a name and room per light, at most 64. |
| Hue adapter | `smartLights.js` | Bridge over HTTPS with a pinned certificate. Lists lights with on, bri, ct, colour mode and reachable (`getHueLights`) and groups (`getHueGroups`); sets one light or a group. |
| Webhook | `smartLights.js` | Sends on, brightness and colour temperature. It cannot report a light's state. |
| One provider at a time | `smartLights.js` `config.provider` | `none`, `wiz`, `hue` or `http`, chosen in Settings › Lighting. |
| Serialised writes | `queueWizOperation`, `queueHueOperation`, `runExclusive` | A dim step, a cue, a restore and the final off never interleave. |
| Built-in scenes | `applyScene('night' / 'dim' / 'off')` | Used by rituals. They only adjust lights that are already on (`preservePower`). |
| Switching on | `testSmartLightAction`, First Light | Only the Send test action button and First Light's first step switch lights on. A run's dim, its restore after a cancel and the built-in scenes never do. |
| Test Mode | `main.js` (the dim starts only when `!timerState.dryRun`) | A Test Mode run leaves lights alone; the UI says "Skipped in Test Mode". |
| Rule engine | `checkCalendarAutoStart` in `main.js`, every 60 s | Runs only while Auto-start (`calendar.autoStartFromEvents`, default off) is on. It claims each occurrence in `routineLedger` before dispatch and handles every rule due in a check: one that finds a run going is recorded skipped. One more than 5 minutes late, or due while Lights Out was closed (the time the checks reached is saved in `scheduleWatermark.js`), is recorded missed and never started. Every rule starts a timer. |
| Rule model | `routineModel.js`, byte-identical with Android | Windows plans hold exactly one `timer.start`. `wiz.warm` / `wiz.off` exist for Android only. |
| Android | `companion-android` Lighting tab | Room controls (Check, On, Off, warm light 10–100%) and routines that switch lights on. Not synced with the PC. |

## The Lights page

A new **Lights** item in the side navigation, after Timer. The Smart Lights
card on Devices links to it once a provider is set up; until then the page
says what to set up and links to Settings › Lighting. Setup (discovery,
addresses, bridge pairing) stays in Settings.

- **One row per light:** name and room (WiZ names from `wizDevices`, Hue
  names from the bridge) and live state, shown as on/off, level and warmth, or
  "Not answering".
- **Controls per row:** on/off, a level slider (10–100%) and a warmth slider
  (2200–6500 K). Colour bulbs get a colour swatch: WiZ by the module type
  that `getSystemConfig` reports, Hue by the light's colour mode. WiZ also gets
  its 28 built-in scenes. WiZ RGB behaviour on real bulbs is still
  field-unproven (`LIGHT_EXPERIENCES_V1.md`).
- **Above the list:** All on, All off, and a room filter. For Hue, groups
  appear as rooms.
- **Webhook:** one row with On, Off and level. It reads "State unknown: the
  webhook cannot report it", because it can't.
- **Live state** is read (getPilot / bridge read) when the page opens, every
  5 s while it is visible, and after each change. Reads never change a light.
  Nothing is polled while the page is hidden.
- **Each change says what happened:** "2 of 3 lights confirmed", from the
  same acknowledgements the runs use. A light that did not confirm is marked,
  not shown as changed.

### Rules for the panel, enforced in main

- The renderer sends light IDs, never addresses. Main maps an ID to a
  configured light and refuses anything else. A WiZ ID is its configured IP; a
  Hue ID is a bridge light or group ID from the bridge's own list.
- Values are clamped in main: level 10–100, warmth 2200–6500 K, colour
  `#rrggbb`, WiZ scene 1–28.
- Every write goes through the provider's existing queue.
- **During a run:** changing a light by hand takes it out of the run. It gets
  the same `released` mark a run sets today when someone switches the light off
  in the WiZ or Hue app. The run never dims or switches off that light again,
  and a cancel never restores it. The page says so: "This light is now yours; the current run will
  leave it alone." This applies while the run holds the lights, from its dim
  start (or Off at End's last minutes) until its final off. A change before
  then is simply where the run's snapshot starts. A light that was sent
  nothing (it cannot show the change, or it was off for an adjustment) stays
  in the run, because nothing changed. A release ends with its run.
- **The webhook is read-only while a run holds the lights.** It cannot report
  its state, so it cannot be taken out of a run: the run would overwrite a
  hand change on its next step.
- Only the main app window can read or change lights. QA, proof and
  installer-verification launches change only loopback test lights.
- The panel can switch lights on, because a click is explicit intent, like
  Send test action today. It never starts, pauses or ends a timer, and never
  touches power, Wi-Fi or settings.
- The panel works in Test Mode. Test Mode is about what a run does, and the
  panel is not a run.

## Scenes

A scene is a named look for some or all lights. Two kinds:

- **Built-in:** Night, Dim, Bright, Off. Night and Dim keep today's values and
  today's rule: they only adjust lights that are already on.
- **Saved:** **Save current as scene** reads every light and stores its state.
  At most 16 scenes, each at most 32 lights.

```json
{
  "lightsOutScene": 1,
  "id": "evening-reading",
  "name": "Evening reading",
  "provider": "wiz",
  "onlyLightsAlreadyOn": false,
  "lights": [
    { "light": "192.168.1.40", "on": true, "level": 40, "white": 2700 },
    { "light": "192.168.1.41", "on": false }
  ]
}
```

- One validator in main (`lightScenes.js`, like `clockFaces.js`). It accepts
  only listed keys and values, refuses imports over 16 KB, and drops prototype
  keys. Names are plain text of at most 60 characters, always shown with
  `textContent`.
- A light the scene names but the current setup does not have is skipped and
  listed ("1 light in this scene is not set up").
- **Only lights already on**, per scene: the scene adjusts lights that are on
  and never switches one on (`preservePower`).
- Export all data includes scenes. Import validates them. A scene holds no
  secret: a WiZ address is local, and a Hue ID is not a credential.

## Light rules

**Add rule** on the Schedule page first asks **Timer** or **Lights**. Timer is
today's rule, unchanged. A Lights rule has:

- a name, Repeat (Weekly, Monthly, Individual date), time, days, month days and
  months, all exactly as timer rules have them today;
- **What happens:** one of
  - **Turn on to…** a level and warmth, or a saved scene. It may switch
    lights on.
  - **Adjust lights that are on…** a level and warmth, or a scene. It never
    switches a light on.
  - **Turn off.**
- **Which lights:** all, a room, or chosen lights.

It never has a duration or an ending, and it never starts a timer.

### How a light rule runs

- A separate switch, **Run light rules**, in the Schedule page header next to
  Auto-start. **Off by default.** Saving the first light rule offers to turn it
  on, and only a click turns it on. Auto-start stays the switch for timer rules
  only, so turning on light rules can never start a countdown.
- The same 60-second check as timer rules, with the same 5-minute bound. A PC
  asleep at 07:00 that wakes at 07:20 records the 07:00 rule as **missed** and
  does not switch the lights on late.
- Each occurrence is claimed in the routine ledger before the light command is
  sent, as timer rules are. A failed claim sends nothing, and the occurrence
  is tried again at the next check (missed once it is more than 5 minutes
  late). A claimed but interrupted occurrence is never replayed.
- The outcome follows the light acknowledgements: **done**, **partial** (with
  which lights did not confirm), **failed**, **missed**, or **skipped**. It
  appears in Recent routine outcomes on the Schedule page.
- If a run is changing the lights at that minute, the rule is **skipped** with
  "a run was using the lights". The run owns them until it ends or is
  cancelled. This is checked again at the write itself, so a run that starts
  while the rule reads the lights still wins.
- QA, proof and installer-verification launches (`QA_POWER_LOCK`,
  `INSTALLER_QA_MODE`) never run light rules. The occurrence is recorded as
  `blocked`, the same way power actions are.

### Model and storage

- Light rules are stored in their own key, `calendar.lightRules`, **not** in
  `calendar.builtin.rules`. v11.5.2 and earlier turn every entry of
  `builtin.rules` into a timer rule, defaulting to Shutdown after 60 minutes
  (`calendarProviders.normalizeScheduleRules` / `getDefaultCalendarEvents`).
  A light rule that fell back to those defaults after a downgrade could start
  a real shutdown countdown. Older builds never read `lightRules`. Whether
  they keep the key or drop it on save, nothing can start.
- `routineModel.js` gains one Windows action, `lights.set` (phase `start`),
  and allows a Windows plan with no timer when every action is a light action.
  The file is shared byte for byte with Android, so the Android copy changes in
  the same commit and its parity test is run. Android keeps rejecting
  Windows-owned plans as it does today.
- Portable routine files (`lights-out.routines`) do not carry light rules in
  v1. They require a timer, and that stays true.
- Import of all data brings light rules in with **Run light rules** off,
  following the rule that an import can only make settings safer.

## Phone and family control

Not in v1. The phone companion and family LAN keep their current commands. The
standalone Android app keeps its own Lighting tab.

## Build order

| Step | What | Size |
| --- | --- | --- |
| 1 | `lightControl.js` in main: list lights with live state, set lights, ID-to-light mapping, clamps, provider queues, release from an active run. IPC and preload. Unit tests for every refusal (unknown ID, raw address, out-of-range values, prototype keys). | M |
| 2 | Lights page: rows, All on/off, room filter, sliders, live refresh while visible, webhook row, Devices link. Smoke tests for wiring and Test Mode wording. | M |
| 3 | Scenes: `lightScenes.js` validator with fuzz tests, built-ins, Save current, apply, the only-lights-already-on flag, export/import. | M |
| 4 | Rule model: `lights.set` and light-only Windows plans in `routineModel.js`, the Android copy in step, and a downgrade test: v11.5.2's loader and scheduler given a settings file with `calendar.lightRules` start nothing. | S |
| 5 | Light rules: type picker and editor, the Run light rules switch (default off), firing, ledger outcomes, skip while a run drives lights, block under the QA lock. | M |
| 6 | Proof: an Electron proof against a loopback WiZ simulator for the panel and a rule firing, plus an old-to-new settings round trip. Then a real-bulb check on the owner's WiZ bulb, only with the owner's approval in that session: snapshot first, restore in `finally`, and read the bulb independently. | S–M |

Each step ships on its own and is regression-tested. Steps 1 to 3 change no
schedule behaviour.

## Out of scope for v1

- ~~Slow fades in a light rule~~ Built after v11.7.0: a brightness-and-warmth
  or Turn off rule can fade over 5 to 60 minutes (editor: **Fade**). Stored
  beside the rules in `calendar.lightRuleFade` (`{ [ruleId]: minutes }`), so
  an older build keeps the rule and changes the lights at once. The runner
  steps every light from its own level every 15 seconds (`tickFades` in
  `lightRules.js`), for WiZ, Hue and the webhook alike; a light changed by
  hand is left alone, a run taking the lights ends the fade, and Turn off dims
  to 10% then switches off. Scenes do not fade. Checked against fake lights
  only; not yet on a real bulb.
- Sunrise and sunset times.
- Rules that run while the PC is off. That needs schedules written into the
  Hue Bridge; the WiZ equivalent goes through WiZ's cloud.
- More than one provider at once, and Nanoleaf or Matter. (LIFX and Govee
  were added after v11.7.0 as brands inside the Wi-Fi lights provider: each
  light in the WiZ list carries `brand`, and `wizLights.request` hands LIFX to
  `lifxLan.js` (LAN protocol, port 56700, every write acknowledged) and Govee
  to `goveeLan.js` (LAN API, ports 4001-4003, every write read back). Both
  answer in WiZ's shapes, so the Lights page, rules, scenes, fades and a run's
  dim and off work unchanged. No accounts or cloud keys. WiZ presets are WiZ
  only. Checked against loopback simulators; not yet on real LIFX or Govee
  lights.)
- Wi-Fi rules. They are the same idea for Wi-Fi Guard, with a separate plan
  because unattended network changes need their own safety review.
- Light control from the phone companion or family LAN.

## Decisions (owner, 2026-12-06)

1. Test Mode governs runs only. Light rules and the panel act on lights
   whatever Test Mode says, and each rule has a Try it now button.
2. Only "Turn on to…" rules may switch lights on. Adjust rules, and scenes
   marked "only lights already on", never do.
3. Run light rules is a separate switch, off by default.
4. Lights is a new page in the navigation.
5. In v1, rules run only while the PC is awake and Lights Out is running. The
   editor says so.

## The questions as they were asked

1. **Test Mode and light rules.** Today Test Mode leaves lights alone during a
   run, and many copies have Test Mode on. If light rules obeyed Test Mode, they
   would never run on those copies. Plan: Test Mode keeps governing runs only.
   Light rules and the panel act on lights whatever Test Mode says, and each
   rule gets a **Try it now** button.
2. **Switching lights on from a schedule.** The plan allows it only for "Turn
   on to…" rules, as First Light already does. Adjust and scene rules
   (scenes marked "only lights already on") never switch a light on. Is that
   right?
3. **A separate Run light rules switch, off by default.** The plan says yes,
   rather than sharing Auto-start.
4. **A new Lights page in the navigation, or inside Devices?** The plan says a
   new page, since lights are a main job of the app.
5. **Rules only run while the PC is awake and Lights Out is running.** The plan
   accepts that for v1 and says so in the editor. Writing rules into the Hue
   Bridge comes later.
