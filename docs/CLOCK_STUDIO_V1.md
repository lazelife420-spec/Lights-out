# Clock Studio v1 — plan

Status: **v1 built (steps 1–7), not released.** Settings → Appearance & Sound →
Open Clock Studio. Verified by unit and smoke tests and in the static browser
preview; packaged-app checks are recorded in the commit history. Written 2026-11-28. Nothing here is in a release.

Clock Studio lets people design their own idle clock face: pick a starter,
adjust it beside a live preview, save it with a name, attach it to a Night
Mode, and share it as a small text file. A face is **appearance only**. It can
never start, stop, shorten or change a timer, a power action, lights or any
other setting.

## Why this shape

Popular face builders (Facer, WatchMaker, Samsung Watch Face Studio, Apple
Watch, Garmin Face It, Kustom, Rainmeter) split into two camps:

- **Layer editors with scripts** (Facer formulas, WatchMaker Lua, Rainmeter
  plugins) are powerful, hard to learn, and unsafe to share. A shared
  Rainmeter skin can install DLLs; in June 2026 executable wallpapers spread
  malware through Wallpaper Engine's Steam Workshop.
- **Named options plus presets** (Apple, Samsung styles, Google's Wear OS Watch
  Face Format, Kustom globals) are easy to use. Their shared files are data
  that the app draws itself. Google now requires this format for Wear OS.

Lights Out follows the second camp: fixed controls, starter faces, and a
strict data file. A layer editor is out of scope for v1.

## What exists today

The idle analog clock (`#analog-clock`, an SVG with a 0–100 viewBox) already
has these settings in Settings → Appearance & Sound, saved in `app.*`:

| Setting | Key | Values |
| --- | --- | --- |
| Face | `clockFace` | Digital, Analog, Hybrid (v11.8; Hybrid needs `clockHybrid: true`) |
| Style | `clockStyle` | modern, bold, minimal, neon, classic |
| Dial | `clockDial` | bars, minutes, arabic, roman, auto |
| Hand colour | `clockHandColor` | #rrggbb (minute hand and cap) |
| Second hand colour | `clockSecondColor` | #rrggbb or '' (theme) — added in `d4069e2` |
| Second hand | `clockSeconds` | on/off (also the run's ring tick) |
| Sweep | `clockSweep` | smooth glide or one tick a second |
| Size | `clockScale` | 0.8–1.35 |
| Date | `clockShowDate` | on/off |

These settings are one global look, listed in a long form with no preview.
Studio wraps them in a face object, adds a few new ones, and gives them an
editor.

## The face file

One face is one JSON object. Version 1:

```json
{
  "lightsOutFace": 1,
  "name": "Night Owl",
  "author": "",
  "license": "CC0",
  "style": "minimal",
  "dial": "arabic",
  "colors": {
    "hour": "#f2f7f8",
    "minute": "#9b93d6",
    "second": "#64fff0",
    "dial": "#0b0f14",
    "markers": "#8a96a3"
  },
  "secondHand": { "show": true, "motion": "tick", "shape": "counterweight" },
  "showDate": false,
  "scale": 1,
  "dim": { "enabled": true, "after": "22:00", "level": 0.45 }
}
```

Rules, enforced by one validator in main (like `nightModes.js`):

- **Only listed keys.** Unknown keys are dropped and named in an "ignored"
  list. The face still loads with defaults (Apple's "Continue without").
- **Only listed values.** Enums are fixed lists. Colours are `#rrggbb`.
  Numbers are clamped. Text fields are plain text, at most 60 characters, and
  shown with `textContent`, never as HTML.
- **No images, fonts, URLs, scripts or file paths** in v1. That removes the
  licensing problem (brand logos, fonts) and the malware problem together.
- **Size limit:** an import over 8 KB is refused before parsing.
- **Licence** is one of: none, `CC0`, `CC BY 4.0`, `All rights reserved`.
- **A newer face** (`lightsOutFace` above 1) still opens with the fields this
  version knows; the rest are listed as ignored. Text that is not JSON, not an
  object, or has no `lightsOutFace` marker is refused.
- **No route to behaviour.** The validator's output only reaches the renderer's
  clock-drawing code. Nothing in a face is passed to timer, power, lights,
  network or settings code.

## How the saved face is stored (step 2)

`app.clockStudioFace` holds the whole look as one validated face. The
`app.clock*` keys stay what the renderer reads; `settings.js`, the only
writer, keeps the two in step:

- Saving a face validates it, and it wins: the `clock*` keys are rewritten
  from it. An invalid face is dropped and the saved one stays.
- Changing a `clock*` key re-derives the face and keeps its face-only fields
  (name, licence, hour/dial/marker colours, hand shape, night dim).
- A file from an earlier build gets a face in memory on load. It is written
  with the next save, never by loading alone. If an older build changed the
  `clock*` keys after a face was saved, the `clock*` keys win.
- Import validates a backup's face; an older backup gets one derived. Export
  includes the face.
- `clockFace` (countdown ring or analog) is not part of a face.
- On load the face follows only the `clock*` keys the file actually holds,
  and fills keys the file lacks from the face. A default for a key an older
  build did not know never overwrites a saved face colour or shape.

## The editor

Settings → Appearance & Sound gains **Open Clock Studio**, which opens a panel:

1. **Live preview** on the left. It is the real `#analog-clock` drawing code,
   not a copy, so the preview and the idle clock cannot disagree (WatchMaker and
   Facer users hit this after their format changes).
2. **Time slider** under the preview: drag through the day to see the face at
   11 PM or 6 AM, and with dimming on. It moves the preview only.
3. **Starter faces** across the top, five to eight, one per style. Users copy
   and adjust them instead of starting from nothing.
4. **Controls** on the right, grouped as Hands, Dial, Second hand, Night.
   Colours come from a three-colour palette first, then free pickers.
5. **Contrast check:** a quiet note when a hand or marker colour is too close
   to the dial colour (the accent guard in `renderer-settings.js` already does
   this for the app accent).
6. **Save as…** with a name, **Revert**, and **Use this face**.
7. (2026-12-08) **Save changes** writes the draft over the saved face it was
   opened from, so a new name renames it. The Studio button shows for either
   clock face, and **Use this face** switches the ring to the analog clock.
   The preview column and the controls scroll separately, so the preview
   stays in view. Closing with unsaved edits asks first.

## Modes and dimming

- A mode may name a saved face (`app.clockFaceByMode`, set in Studio's
  Modes group). While that mode is chosen on the Timer page, the idle clock
  shows its look and night dim; size, date and sweep stay as set in
  Appearance. A missing face falls back to the face in use, silently, and
  deleting a saved face removes its mode links.
- **Night dim:** from a chosen time until 6:00 AM the whole face is drawn at a
  chosen brightness (20–100%), like a watch's always-on mode. It is visual
  only and does not touch screen brightness or Windows settings.

## Sharing

- **Export** writes a `.lightsout-face.json` file.
- **Copy face** puts the same compact JSON on the clipboard to paste into a
  chat or forum. **Paste face** reads it back. Kustom shares presets this way.
- **Import** shows the preview and the list of ignored fields first. Nothing is
  saved until the user presses Save.
- "Export all data" includes saved faces. A face holds nothing secret.

## Second hand shapes and motion

- Shapes: needle (current), lollipop tip, counterweight only, none.
- Motion: tick (default), smooth sweep. Sweep only runs while the window is
  visible, and falls back to tick under reduced motion. Both are true today.

## Build order

| Step | What | Size |
| --- | --- | --- |
| 1 | Face schema and validator in main, with unit tests for every refusal — **done**: `clockFaces.js`, `test/clock-faces.test.js` | S |
| 2 | Migrate today's `clock*` settings into one "My face" object, keeping the old keys readable — **done**: `app.clockStudioFace`, synced in `settings.js`; `test/clock-face-settings.test.js` | S |
| 3 | Separate hour, minute and second colours, dial and marker colours, second-hand shapes — **done**: `clockHourColor`, `clockDialColor`, `clockMarkerColor`, `clockSecondShape` | M |
| 4 | Studio panel: preview, starter faces, controls, Save as / Revert — **done**: `renderer-clock-studio.js`, `app.clockFaceLibrary` (24 max) | M |
| 5 | Time slider and night dim — **done**: dims from the chosen time until 6:00 AM (face opacity only) | M |
| 6 | Export, import, copy and paste, with the ignored-fields preview — **done**: `clock-face-open` / `clock-face-export` / `clock-face-parse` in main | S |
| 7 | `faceId` on Night Modes — **done**: `app.clockFaceByMode` (`{ nightModeId: faceId }`), set in Studio | S |

Each step ships on its own and is regression-tested. Step 1 also gets fuzz
tests on hostile imports: oversized files, deep nesting, prototype keys
(`__proto__`, `constructor`), non-hex colours, HTML in names.

## Out of scope for v1

- Layer editor, free positioning, custom shapes or images.
- Formulas, scripts or live data on the face (weather, battery, steps).
- A hosted gallery or online sharing service. (Built later as the Studio
  Store, without a hosted service: see `docs/STORE_V1.md`.)
- Faces on the countdown ring while a run is active. Runs keep showing time
  remaining.
- The phone app. (Since added: the standalone Android app has its own Clock
  Studio with the same face file and validator; see `companion-android/README.md`.)

## Open questions for the owner

- Should a face be able to change the countdown ring colours during a run, or
  only the idle clock? (Plan: idle only.)
- Is CC0 the right default licence on export, or none?
- Should Night dim follow the bedtime set in onboarding instead of its own time?

## Sources

Researched 2026-11-28. Pages opened:

- [Apple: change faces](https://support.apple.com/guide/watch/change-apple-watch-faces-apda6559ad78/watchos), [share faces](https://support.apple.com/guide/watch/share-apple-watch-faces-apdb3107c16a/watchos)
- [Samsung Watch Face Studio: create](https://developer.samsung.com/watch-face-studio/user-guide/create.html), [always-on](https://developer.samsung.com/watch-face-studio/user-guide/always-on.html), [style customization](https://developer.samsung.com/codelab/watch-face-studio/style-customization.html)
- [Wear OS Watch Face Format](https://developer.android.com/training/wearables/wff), [user configurations](https://developer.android.com/training/wearables/wff/personalization/user-configurations), [quality guidelines](https://developer.android.com/docs/quality-guidelines/wear-app-quality)
- [Garmin: customizing watch faces](https://www.garmin.com/en-US/blog/fitness/customizing-your-garmin-watch-face/)
- [Facer: advanced animations](https://news.facer.io/advanced-animations/), [banned words](https://community.facer.io/t/wiki-list-of-banned-words-likely-to-get-a-published-face-taken-down/89201)
- [WatchMaker: Lua](https://watchmaker.haz.wiki/lua), [export](https://watchmaker.haz.wiki/export), [Lua in Studio](https://community.getwatchmaker.com/t/lua-scripts-in-studio/119)
- [Clockology](https://apps.apple.com/us/app/clockology/id1456386228)
- [Kustom: globals](https://docs.kustom.rocks/docs/reference/globals/), [sharing](https://docs.kustom.rocks/docs/tutorials/sharing_moduels/), [community rules](https://docs.kustom.rocks/about/community_rules/)
- [Rainmeter: Rotator](https://docs.rainmeter.net/manual/meters/rotator/), [Rainmeter section](https://docs.rainmeter.net/manual/skins/rainmeter-section/), [RunCommand](https://docs.rainmeter.net/manual/plugins/runcommand/)
- [Wallpaper Engine malware (BleepingComputer)](https://www.bleepingcomputer.com/news/security/steam-workshop-abused-to-spread-malware-via-wallpaper-engine-app/), [(PC Guide)](https://www.pcguide.com/news/wallpaper-engine-puts-an-end-to-exe-wallpapers-after-malware-spreads-on-the-steam-workshop/)

Not verified: Facer's and Clockology's file formats and Garmin Face It's
limits (pages refused automated access).
