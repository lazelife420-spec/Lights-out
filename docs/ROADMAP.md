# Lights Out PC™ — A Proof Foundry Product

# Roadmap

## Current Truth

*Refreshed 2026-12-08.*

**v11.6.0** (2026-12-07) is the latest published release. **v11.7.0** is
prepared on `main` but not tagged: the tag waits on the owner's real-hardware
check ([OWNER_HARDWARE_CHECK_11.7.0.md](release/OWNER_HARDWARE_CHECK_11.7.0.md)).
Published versions and downloads are authoritative on
[GitHub Releases](https://github.com/lazelife420-spec/Lights-out/releases/latest).

Lights Out is lights, schedules, Wi-Fi and timers for Windows, with a
standalone Android app on its own release train. The hero story for v11.7.0:

```text
One tap puts the whole house to bed, and you can prove it happened.
```

Whole-house Modes is the "one tap" (timer, light scene and Wi-Fi Guard block
in one start); the Nightly proof timeline is the "prove it" (one signed,
offline-checkable receipt per night).

Source committed, automated tests passed, packaged runtime qualified, release
published and physical-device reliability proven are separate claims. WiZ,
Wi-Fi Guard and Wi-Fi timers stay opt-in; emulator and UDP stand-ins do not
prove phone, router or bulb behaviour.

## The Proof Foundry Standard

> No fake claims. No missing receipts. Ship with proof.

## Roadmap Hygiene

This document's only job is **what's next** — not an audit trail of
everything ever done. Keep it that way:

- When an item ships: **delete its line**, don't strike it through and
  leave a paragraph of detail behind. The detail belongs in the PR
  description now, and in `CHANGELOG.md` once a release is cut.
- Before starting work on any line here, verify it's still actually open —
  re-read the code, don't trust the checklist. This document drifted out of
  sync with reality multiple times before the 2026-07-09 pass caught it
  (see `docs/ROADMAP_ARCHIVE_2026-07.md` for exactly what that looked like
  and how it was found).
- If you're an agent picking up this file cold: the archive is provenance,
  not instructions. Don't re-verify things it already verified unless the
  code has changed since.

## Open Qualification

Implemented in source and covered by automated tests, but not yet proven on
real hardware. The owner's v11.7.0 hardware check covers the first six:

- Sleep/Hibernate through `native/WindowsSuspend.exe` on a physical PC
  (Hibernate needs S4 and a full hibernation file), and an overnight
  unattended run, including the `missed` path after a real sleep.
- Wi-Fi Guard durable recovery (recovery record, restore on quit, restore at
  the next launch) is unit-tested only. Wi-Fi Guard, Wi-Fi timers and Wi-Fi
  By device have not met a real router either. The
  TP-Link, ASUS and Netgear drivers are written from public docs and have
  never met a real router; webhook is the safest first test.
- Whole-house Modes end to end: timer, real bulbs and a real Wi-Fi block, then
  Wi-Fi restored before the power action.
- WiZ bulbs (and Hue, if a bridge is available) from Lights, light rules and
  sunset rules.
- Secure phone pairing (derived keys, challenge login, one-time short codes)
  with a real phone, including the 11.6.0 to 11.7.0 migration.
- Android: lock-screen Timer notification, phone Clock Studio colour picker
  and share sheet on a physical phone. Android production signing is separate.
- Release proof without rented trust (`docs/VERIFYING_A_RELEASE.md`): no
  release key is pinned yet, no release has a `SHA256SUMS.txt.sig`, the
  "Reproducible build check" workflow has not passed on a release tag, and no
  Reality Gate receipt binds a released build. Authenticode stays on hold by
  choice.

## Next (after v11.7.0)

- Waiting for an Android release: PC timer Snooze/Cancel from the phone's
  notification shade (see ANDROID_STANDALONE_ROADMAP.md, logged 2026-12-18).

In order. Each line is removed when it ships.

1. **First 10 real users.** Parents and people who leave PCs on overnight.
   Watch first-run setup; fix what loses them.
2. **Pricing.** No way to pay yet. A proposal (free core, one-time Pro unlock
   for whole-house Modes, nightly proof and the store) needs an owner call.
3. **Store worth visiting.** Launch with 20+ first-party clock faces and timer
   sets so it never looks empty.
4. **Trust page and support.** One page on exactly what the app does to your
   network and power, and a no-tracking way to report a bug.
5. **Calendar sign-in live.** Register the free Google and Microsoft app IDs
   (docs/CALENDAR_SIGN_IN_SETUP.md) so Sign in with Google/Microsoft turns on.
6. **Prove Netgear and ASUS** Wi-Fi Guard drivers on real routers.
7. **Light control v1.1** (`docs/LIGHT_CONTROL_V1.md`): slow fades, Hue Bridge
   rules, LIFX/Govee/Matter, phone light control.

## Product Pillars

### 1. Reliable Shutdown

The timer must always feel trustworthy.

**Historical runtime proof:** verified 2026-07-09 (forced
dry-run throughout — never a real power action): start/pause/resume/
snooze/cancel, natural dry-run completion, and crash-recovery-on-relaunch
(kill the process mid-timer, relaunch, confirm the recovery banner reads
the persisted snapshot correctly) all confirmed working. No open items.

**Ongoing commitment**, not a task list:

- Force shutdown stays explicit and never accidental.
- Tray behavior stays predictable.
- Updater links and release assets stay verified.
- Any change that touches the timer/pause/snooze/cancel/recovery loop gets
  re-verified live before merge, not just unit-tested.

Proof gates: start timer, pause, snooze, cancel, quit from tray, relaunch,
build, smoke tests.

### 2. Personal Wind-Down

Lights Out should feel like a nightly cockpit, not a generic timer.

**Feature scope:** implemented; v11.2.0 qualification passed.

Proof gates: create profile, load profile, auto-start profile if enabled,
export/import profiles, no layout break at normal window size.

**Clock Studio v1** (v11.4.0): design
the idle analog clock beside a live preview, save and share faces, night dim,
and a face per Night Mode. Appearance only; faces are validated by
`electron/clockFaces.js`. Plan and status: `docs/CLOCK_STUDIO_V1.md`.
Proof: `electron/scripts/clock-studio-electron-proof.js`.

### 3. Streaks And Accountability

The streak UI should make the habit visible without pretending to be
medical sleep tracking.

**Feature scope:** implemented; v11.2.0 qualification passed.

Avoid (timeless guardrail, not a task list):

- Medical language.
- Sleep-quality diagnosis.
- Fake scores that are not backed by actual events.

Proof gates: seed streak data, display current/best streak, display total
nights, display average bedtime, verify all tabs switch.

### 4. Proof And Receipts

Lights Out should prove what happened.

**Feature scope:** implemented; v11.2.0 qualification passed.

Proof gates: start timer, complete/cancel session, receipt exists, receipt
can be viewed, proof can be copied, receipt does not overclaim.

### 5. Safe Remote Control

Remote control should be useful only when safe.

**Feature scope:** implemented; v11.2.0 qualification passed.

**Trusted LAN mode, decided and shipped 2026-07-09:** "trusted" means an
explicit, informed choice at the moment of exposure, not a new
device-identity system. Enabling "Connect Phone" (the `wifi` mode that
binds `0.0.0.0` and opens the firewall — see `startRemoteControl` in
`main.js`) now gates behind a warning modal
(`#lan-warning-modal`/`showLanWarningModal` in
`renderer-family-remote.js`) that states plainly what's exposed (any
device on the Wi-Fi network with the pairing code can start/pause/snooze/
cancel) and what stays off-limits (never a forced shutdown/logout/
hibernate, regenerating the code revokes access instantly). Per-device
allowlisting and longer-lived tokens were considered and explicitly
declined for v1 of this: the app is a single-user LAN control surface
already gated by network membership + a shared pairing token, and adding
per-device identity would be new security-model surface without a clear
user story yet. Revisit only if a concrete need shows up (e.g. multiple
household members each wanting independent revocation).

**Critical bug found + fixed 2026-07-09 via live device testing:** physically
paired an Android phone (the real `companion-android` release build, not a
simulation) against a running desktop instance over LAN, and the phone
never got past "Connecting…" — for any token, on any network. Root cause:
`electron/companion.html` had two unguarded dead DOM references
(`#pair-reset`, then `#disconnected`/`#disconnected-msg`) left behind by
separate past markup redesigns; each threw an uncaught TypeError that
silently aborted the page's top-level script, meaning `connect()` never
even ran. This made the entire phone companion feature non-functional for
every user, regardless of correct setup, for as long as those dead
references have been on `main`. Fixed by deleting the dead code (the
status pill and automatic `scheduleReconnect()` already cover what the
removed UI provided). Re-verified end-to-end after the fix: real phone,
real desktop, real WebSocket, "Connected to `<hostname>`" with live state.
No APK rebuild needed for already-installed phones — `companion-android`
loads `companion.html` live from the desktop on every connection.

**Ongoing commitment:** remote control stays off by default, pairing token
stays required, companion stays bound to `127.0.0.1` by default.

Proof gates: default no listener, enable generates token, bad token
rejected, good token works, regenerate revokes old token, disable stops
listener, enabling `wifi` mode is blocked until the warning is explicitly
confirmed (verified live in-browser: Cancel leaves the mode off and never
calls `setRemoteControlMode`; Confirm calls it with `'wifi'`).

## Release Sequence

Item names are the source of truth, not the version numbers attached to
them — actual shipped versions have repeatedly not matched what was
originally planned for that slot.

### Shipped

- **v10.1.0 — Runtime Trust Polish:** northstar visual UI, cinematic Last
  Light "Exit the Grid" finale, Lobby "Tonight's Run" shell, Morning Proof
  "Mission complete" hero.
- **v10.2.0 — Override Tax + Autopilot:** escalating snooze cost, Autopilot
  Bedtime.
- **v10.3.0 — Ritual Mode + Intelligence:** guided ritual flow, Stats
  Dashboard, Smart Suggestions, Notification Center, hardened network
  layer.
- **v10.4.0 — Phone Companion + Profiles + Streaks:** Phone Companion Easy
  Connect, profile search/filter/pin, 30-day sleep-history grid,
  streak-celebration modal.
- **v11.0.0 — Serious Night Mode:** full-screen clock mode, Trusted LAN
  mode's explicit warning gate (see Pillar 5), Weekly Reports, and a fix
  for a critical bug where the phone companion never actually connected
  for anyone (dead DOM references crashing `companion.html` on load —
  found via live device testing, not code review). Smart light integration
  was descoped here and later shipped as light control in v11.6.0.
- **v11.0.1 — Windows Production Readiness:** window movement/geometry,
  companion recovery diagnostics, family identity attribution, profile
  accents, media-volume correction, and clean lint/runtime proof.
- **v11.1.0 — Night Modes Library:** six declarative cards, four ready modes,
  canonical main-process resolution, safe lobby arming, receipt attribution,
  static-preview support, and real Electron runtime proof.
- **v11.1.3 — Post-Audit Remediation** and **v11.2.0** (2026-10-16):
  searchable Settings, Save/Cancel that keeps edits, WiZ desktop work,
  Android source reconciled.
- **v11.3.x** (2026-11-26/27): production audit fixes; no surprise power
  actions, nothing left changed on the PC.
- **v11.4.0 — Clock Studio** (2026-11-28).
- **v11.5.x** (2026-11-29 to 12-06): the No PC action ending, a nightly
  snooze limit, the Lock fix.
- **v11.6.0 — Light control** (2026-12-07): Lights page, scenes, light rules,
  a record for every schedule rule, per-calendar choices.

### v11.7.0 — Whole house, with proof (prepared, not tagged)

Whole-house Modes and sunset light rules, Nightly proof timeline, Wi-Fi
timers and By device (off by default), secure phone pairing, the live Timer
ring, lock-screen Timer and Still here? pause and weekly recap, Clock Studio
on the phone, release-proof tooling (owner-signed checksums, reproducible
build check, receipt binding), desktop UI polish and the 2026-12-08 audit
fixes. See [RELEASE_NOTES_11.7.0.md](RELEASE_NOTES_11.7.0.md).

### v12.0.0 — Candidates (not yet prioritized)

The Backlog Parking Lot — good ideas, not yet scoped. **Not ordered** — this
is a menu, not a plan, until there's a product-priority call on which one
(if any) goes next. Each carries different risk. Reason all of these are
parked rather than started: they're feature-expansion lanes, and the
existing nightly workflow's reliability only just got affirmatively
verified (see Pillar 1) rather than assumed — these are genuine
scope-expansion decisions, not a continuation of already-declared work.

| Candidate | Why it's not started |
|---|---|
| Focus scoring | Would need a new persistence layer (Focus Sessions currently has no historical event log, unlike Streaks). Also carries messaging risk against the "no guaranteed productivity" brand promise — needs the same care Sleep Score got to avoid gamification/fake-score framing. |
| Screen-time limits | `screenTime.js` today is read-only/advisory (a "reality check" message), not enforcement. Actual *limits* imply a new blocking mechanism — real system-modification risk, same category as content-blocker schedules but with a different (unbuilt) trigger. |

**Checked and dropped, 2026-07-10: "Recurring alarms."** Confirmed fully
redundant with the Schedule tab's existing multi-rule builtin calendar
(`calendarProviders.js`'s `normalizeScheduleRules`/`getDefaultCalendarEvents`,
UI in `index.html`'s `#schedule-rule-form`): named rules, a time, a
per-weekday toggle grid, an action (shutdown/sleep/hibernate), and a
duration are all already there and already shipped. There was never a
distinct feature here to build — just a naming mismatch between the
backlog entry and what had already shipped under "Schedule." Not
re-scoping; removing it.

## Brand Promise

Proof-first software forged for builders.

- Direct
- Confident
- Evidence-backed
- Practical
- No hype
- No fake AI claims
- No medical sleep claims
- No guaranteed productivity/sleep claims
