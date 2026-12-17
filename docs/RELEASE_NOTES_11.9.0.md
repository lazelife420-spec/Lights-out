# Lights Out v11.9.0 (Windows)

Mornings feel like a reward, the night sky comes into the app, and the Wi-Fi
timers are easier to set up and easier to see.

v11.9.0 includes everything in v11.8.0 (`docs/RELEASE_NOTES_11.8.0.md`),
plus the changes below. The Android app is unchanged.


## A new look: Signal Set

Lights Out has a new mark: a sun on the horizon drawn as Wi-Fi arcs, because it puts the lights, the Wi-Fi and the PC to bed together. You will see it on the taskbar, in the tray and on your phone. The tray icon now shows the night as it runs: the arcs set while the timer counts down, and when the run ends they go out one by one. Every tab has a new look built from the same idea: a night sky over a lavender horizon.

## Good morning

- After a night that ended as planned, the Tonight page opens with a
  greeting ("Good morning"), your streak ("49 nights in a row.") and, on the
  right nights, a milestone ("A full week of nights on time."). The card
  glows teal when Windows verified the ending.
- Milestones at 3, 7, 14, 21, 30, 50, 75, 100, 150, 200 and 365 nights also
  show in the streak celebration.

## Tonight's sky

- **Moonrise** and **Seasons**, two new Clock Studio faces. Moonrise draws
  tonight's real moon phase, Seasons shows the season and a greeting.
- A **Moon** layer for your own faces, and the tokens `{moon}` ("First
  quarter"), `{moonlit}` ("55%"), `{season}` and `{greeting}`.
- The Last Light finale lists tonight's moon and ends on "Time reclaimed.
  Goodnight." Its timing is unchanged.
- The moon is worked out on this PC from the date. Nothing is fetched.

## Wi-Fi timers

- **A Wi-Fi timer the PC slept through now still happens.** If the PC was
  asleep (or Lights Out was closed) when a Wi-Fi timer should have started,
  the block starts when the PC wakes and lasts only until the end of that
  night's window. It never starts after the window has ended, or with less
  than 5 minutes of it left. Recent routine outcomes and the receipt say
  "Started late, when the PC woke". Before, the whole night was skipped.
- If Wi-Fi Guard is not set up yet, Schedule says so and offers **Set up
  Wi-Fi Guard**, which opens the right settings. It no longer suggests adding
  a timer while Add is unavailable.
- The Wi-Fi Guard card on the Devices page now lists your Wi-Fi timers: the
  timer and its hours, how many are saved when Run Wi-Fi timers is off, or
  what is blocked right now and when Wi-Fi comes back.
- "WiFi Guard" is now spelled "Wi-Fi Guard" everywhere.
- Real router behaviour is still not proven. Wi-Fi Guard stays
  **Experimental**.

## Smaller fixes

- Schedule's jump bar now marks the part you jumped to, and each part stops
  just under the bar instead of behind it.

## Under the hood

- Electron 45.8.1 (was 43.9.1), eslint 10.17.0, koffi 3.5.0, sharp 0.35.6
  and ws 8.23.3, all pinned to exact versions. The Electron 44 and 45
  breaking changes were checked against the app: the preload loads only
  `electron`, permissions are denied by default, and neither the removed
  clipboard nor tracing APIs are used.
- `@peculiar/x509` stays at 2.2.0. Version 3 signs the phone pairing
  certificate differently and needs its own review first.
- Tests: 2,509 unit tests and 424 smoke checks pass; lint has no errors.
