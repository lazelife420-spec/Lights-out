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

1. **Done (follow-up PR): no starter My Modes.** New installs no longer get
   Movie Night, Quick Nap, Work Focus and Hard Stop (Movie Night repeated a
   whole-house Mode). My Modes starts with the "Make the current plan a mode"
   card. Upgraders keep what is on disk, and deleting every My Mode no longer
   brings the starters back on the next launch.
2. **Partly done: Test Mode said once.** The one-tap button line no longer
   ends in "· Test Mode" (its TEST chip already says it). The top banner, the
   dial badge (the only signal in full screen and mini mode), the one-tap row
   note, the rail and the footer badge stay: each is a safety signal pinned by
   tests on purpose.
3. **Done: readiness rail trimmed.** Network folded into the Phone cell's
   tooltip (same card, same reading), and Lights hides while the one-tap card
   lists the lights. The rail now reads Phone and Safety on the home screen.
4. **Done: One time only moved.** It now sits in the Timer's Custom timer as
   "<ending> at a set time", under Duration, with the same ids and behaviour.
   The Schedule jump bar lost its One time chip.
5. **Done (follow-up PR): the starter rule follows first run.** The untouched
   "Lights out" rule (22:30, Shutdown) becomes Sleep when first run picks
   Sleep, and is cleared when first run picks Lock (rules have no Lock
   ending). A rule the user changed is never touched.
6. **Done: Estimated Sleep Debt.** Renamed from "Estimated Bedtime Deficit".
   It still says it comes from timer history and is not measured sleep, and
   the smoke test now pins that pairing.

## Phone app (Android, `companion-android/.../assets/phone`)

Tabs: Timer, Lights, Modes, Schedule (PR 78's redesign has landed).

| Tab | Its one job | Verdict |
|---|---|---|
| Timer | One-tap card and the phone reminder timer | Keep. |
| Lighting | Control WiZ lights from the phone | Keep. Hide Room controls until a light is saved (PR 78 does this). |
| Modes | Define what a phone Mode does | **Done**: renamed from Routines to match the desktop (copy only; data keys unchanged). |
| Schedule | When routines run (month/week calendar) | Keep. |

Still open: give the phone Schedule the same chip row as the desktop.
