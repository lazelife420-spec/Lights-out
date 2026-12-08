# Lights Out screen map

Written 2026-12-08 against `main` at `eb90fbf` (v11.7.0 plus the one-tap home).
Each screen gets one job. Anything on a screen that does not serve that job
moves, merges or goes. The target user includes parents who are not technical,
so a screen should answer one question at a glance.

Proof: `electron/scripts/click-sweep-electron-proof.js` opens the real Electron
app on a fresh profile (QA power lock, Test Mode), visits every page, every
Settings section and About, and presses every visible button, toggle and tab
one at a time. It reports controls that throw an error or do nothing.

## Desktop (Electron)

Sidebar order: Timer, Lights, Modes, Schedule, Devices, Proof, then Settings
and About at the foot. The order already runs from "now" to "later" to
"looking back", so it stays.

| Screen | Its one job | What is there | Verdict |
|---|---|---|---|
| **Timer** | Start tonight's run, or watch it run | One-tap card (Put the house to bed), first-night guide, the dial, Custom timer (folded for new users), readiness rail | Keep. The one-tap card leads. The readiness rail repeats the one-tap rows for Lights and Wi-Fi; it is pinned by many smoke tests and also carries Phone and Safety, so it stays for now (follow-up 3). |
| **Lights** | See and change each light right now | Live light list, scenes, empty state that links to Settings › Lighting | Keep. Never starts a timer, never touches power or Wi-Fi. |
| **Modes** | Pick what one tap does | Whole house Modes, My Modes, Presets for this PC, Not available yet | **Changed**: the order now goes from what the house does (Whole house) to what you made (My Modes) to ready-made starting points (Presets). Title is "Pick a Mode, tap once". |
| **Schedule** | Decide when things happen without you | Next scheduled end + Auto-start, Repeat rules, Light rules, Wi-Fi timers, One time only, Plan by date, Calendars | **Changed**: a sticky jump bar (Timers, Lights, Wi-Fi, One time, By date, Calendars) turns a 2,600 px page into six parts one click away. |
| **Devices** | See what Lights Out can reach and whether it is ready | This PC, Phone Companion, Family LAN, Smart Lights, Wi-Fi Guard; each links to the Settings section that owns it | Keep as the status hub. It never holds settings of its own. |
| **Proof** | Show what really happened | Latest run, Nightly proof (signed), Routine strip and details | Keep. |
| **Settings** | Change how things work | 10 sections with Save / Cancel | Keep. Every one-tap and first-night "Set up" button lands on the right section (checked in the real app). |
| **About** | Version, promises, shortcuts | Modal over the current page | **Changed**: update errors read in plain words instead of a code. |

### Fixed in this pass

- **Calendars › Check feed / Check calendar** did nothing visible when the
  address or token was empty. It now says what to paste and puts the cursor in
  that field.
- **About › Check for updates** showed `RELEASE_DISCOVERY_FAILED`. It now says
  "Couldn't reach the update server. Check your internet, then try again."

### Click sweep results (real Electron, fresh profile, Test Mode)

- 8 pages + About + 10 Settings sections, about 330 controls pressed.
- 0 page errors, 0 controls that did nothing at all.
- "Focus only" results were checked by hand and are fine: Refresh buttons that
  re-read the same empty state, the Settings section you are already on,
  calendar days whose form was already open, a GitHub link that opens the
  browser.
- Not pressed on purpose: window buttons (close, minimize, maximize, mini) and
  anything that opens a native file picker (Import, Export).

## Follow-ups, in order

1. **Modes dedupe.** A fresh install shows 3 whole-house Modes, 4 My Modes and
   5 presets, and "Movie Night" appears twice (house Mode and My Mode). Next
   step: stop seeding the 4 starter My Modes for new users (keep them for
   upgraders), so My Modes starts empty with a "Save current plan" hint.
   Needs a `profiles.js` seed change and tests; do it after PR 76 and PR 63
   land, since both touch profiles.
2. **Test Mode said once per screen.** The Timer page says Test Mode five
   times (top banner, dial chip, Start chip, rail, footer badge). Keep the
   banner and the footer badge; drop the dial chip in Test Mode. The banner
   and rail are pinned by smoke tests, so change those tests on purpose.
3. **Readiness rail vs one-tap card.** Once the one-tap card shows Lights and
   Wi-Fi, the rail can shrink to Phone and Safety.
4. **Schedule › One time only** is a single switch that changes the Timer's
   plan. It belongs on the Timer page's Custom timer ("End at a set time").
5. **First run vs the starter schedule rule.** A fresh profile shows a
   "Lights out" repeat rule (11:30 PM, Shutdown) even when first run picked
   Lock. Auto-start is off, so nothing runs, but the rule should follow the
   first-run choice.
6. **Proof › Estimated Bedtime Deficit** uses bedtime wording; the metric and
   its "not measured sleep" wording are pinned in `metric-grounding.test.js`.
   Rename together with that test.

## Phone app (Android, `companion-android/.../assets/phone`)

Tabs: Timer, Lighting, Routines, Schedule. PR 78 (phone redesign) is in
flight and owns this layout, so nothing changes here in this pass.

| Tab | Its one job | Verdict |
|---|---|---|
| Timer | One-tap card and the phone reminder timer | Keep. |
| Lighting | Control WiZ lights from the phone | Keep. Hide Room controls until a light is saved (PR 78 does this). |
| Routines | Define what a routine does | Rename to **Modes** to match the desktop. |
| Schedule | When routines run (month/week calendar) | Keep. |

After PR 78 merges: rename Routines to Modes (copy only), and give Schedule
the same chip row as the desktop.
