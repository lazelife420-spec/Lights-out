# Studio Store v1 — plan and status

Status: **built, not released.** Written 2026-12-08. The owner asked for "real
customization, like Facer" and a store where people create and share clock
faces and timers. The clock and the timer are separate but connected. The
owner sees Clock Studio as the creation side of the store, so the store lives
inside Clock Studio.

This extends `docs/CLOCK_STUDIO_V1.md`, which had listed a gallery as out of
scope. Classic faces, their validator (`clockFaces.js`) and the "appearance
only" rule are unchanged.

## What people can do

Settings → Appearance & Sound → **Open Clock Studio** (or **My face** under
the Timer page clock) opens on the first of five tabs. Making your own is the
main flow; presets are starting points you can use as they are or change.

1. **My faces**: a layer editor for two kinds of face:
   - a **clock face**, shown on the Timer page while no timer runs;
   - a **timer face**, which replaces the countdown ring while a timer runs.
   **New face** tiles rebuild the app's Digital, Analog, Hybrid and Timer ring
   looks from layers (`FaceCanvas.TEMPLATES`), plus Blank. Presets
   (`FaceCanvas.STARTERS`) open fully editable.
   Layers: circle, rectangle, ring or arc (fixed, or filled by seconds,
   minutes, hours, the day, the timer's length, time left or time done), tick
   marks, numbers (1–12, I–XII, quarters, 1–24), hands (six shapes, tick or
   sweep), text with live data, and pictures. Each layer has position, turn
   and opacity. Colours can be solid or linear or radial gradients with 2–4
   stops. There are 14 Windows fonts.
   On the preview: click a part to select it, drag to move (snaps to the
   centre lines), drag the corner handle or use the wheel to resize, drag the
   round handle to turn (Shift: 15° steps). Arrow keys nudge, +/- resize,
   Delete removes, Ctrl+D duplicates. Undo and redo (Ctrl+Z, Ctrl+Y) take one
   step per gesture. The name is edited in place above the preview. Save,
   Duplicate, two-press Delete, and **Save and use as my clock**. Unsaved
   changes are asked about inside Studio, never with a system dialog. A timer
   face previews with a "time left" slider. Night dim has From and Until
   (faces without Until dim until 06:00).
   Live data tokens: `{hh} {h} {mm} {ss} {ampm} {weekday} {wd} {day} {month}
   {mon} {year} {plan} {next} {name} {left} {ends} {ending} {state}`.
2. **Light looks** (`lightLooks.js`, `renderer-light-looks.js`): one to six
   colours or warm whites (2200–6500 K), each with a brightness, spread across
   lights or the same on every light, and "only lights already on". A room
   preview shows the look on 1–8 bulbs, and a night-friendly check notes
   bright, cool or blue-heavy light (advice, never a block). **Make it a
   light scene** saves a normal scene for the lights set up here: main reads
   the configured light list and never sends a light command. A look holds
   no light address, so it is safe to share.
3. **Timer setups**: name, icon, colour, a set time or "until" a clock time,
   ending, warning minutes, ring look and sound. **Save as Mode** adds it to
   My Modes. While that Mode is loaded, its ring look and sound replace the
   Appearance settings. **Make a set** bundles this setup with one of your
   clock faces, one of your timer faces and one of your light looks.
4. **Store**: filter by clock faces, timer faces, light looks, timer setups
   and sets, search, see details (the maker, the licence, a **Will do / Will
   not do** label worked out from the item, and the ending in plain words),
   then **Install**, or **Remix in editor** for faces and looks (the copy
   keeps a signed `remixOf` credit). You can also **Open file** or **Paste** a
   share. **Check for new items** loads the online catalog.
5. **Quick style**: the classic analog Clock Studio form.

Each editor has **Publish…** (sign, then save a file) and **Copy share** (sign,
then copy to the clipboard).

The clock and the timer connect through live data: a clock face can show the
timer length (`{plan}`) and the next schedule (`{next}`), and a timer face can
show the time of day. A set installs a matching pair together with a preset.

Everything is free. There are no accounts, no payments and no server of our
own. If Pro ever gates the store, it gates Publish only (docs/PRICING.md, PR 62).

## Proof over rented trust

- **Makers sign what they share.** The first Publish creates an Ed25519 key in
  `userData/studio/maker-key.json`, wrapped by Windows DPAPI (Electron
  safeStorage) when available. The key is never shown, exported or sent.
- A share carries `{ lightsOutShare: 1, kind, item, signer: { publicKey, name },
  signedAt, signature }`. The signature covers `lights-out-share-v1\n` plus
  canonical JSON of everything except the signature itself.
- The store names a maker by a **key fingerprint** (the first 64 bits of
  SHA-256 of the public key, shown as `7F3A-91C2-0B5E-44D8`). The same
  fingerprint always means the same maker. There is no central identity.
- A bad signature, an unknown field in the wrapper or a newer wrapper version
  is **refused**. An unsigned share (a plain face or preset file) opens and is
  labelled **Unsigned**. The online catalog shows signed items only.
- A key file that cannot be read, or does not match itself, is **never
  replaced**. Publishing pauses instead, so a maker's identity cannot change
  without anyone noticing.
- Anyone can check a share without the app:
  `node electron/scripts/verify-share.js <file>`.

## What a share can and cannot do

- **Custom faces** (`faceCanvas.js`) accept only the listed layer types,
  fields and values. Numbers are clamped and colours must be `#rrggbb`. Text
  is plain and drawn with `textContent`. Fonts come from a fixed list of
  names, never files. Drawing uses `createElementNS` and `setAttribute` only,
  and nothing is parsed as markup (a unit test enforces this).
- **Fonts are names, not files.** The 14 fonts are fonts that ship with
  Windows, each with a generic fallback (serif, sans-serif, monospace). A
  share never carries a font file, so on Android, a Mac or a PC without that
  font, a face falls back and its text can look different from the maker's
  screen. Layout, colours, pictures and live data are the same everywhere.
- **Self-contained.** No field outside plain text (names, text layers) can
  hold a web address, and text is drawn as words, never followed. Installing
  or showing a share never fetches anything (a unit test checks every
  built-in item and a hostile share).
- **Pictures** are embedded PNG, JPEG or WebP data whose magic bytes must
  match the type. Each is at most 64 KB, with at most 4 per face. Main
  re-encodes every picture through Electron's `nativeImage`, which drops
  metadata and trailing bytes, and scales it to 512 px at most. SVG, links
  and remote images are never accepted.
- **Timer presets** (`timerPresets.js`) install as a Mode with
  `autoStart`, `forceShutdown` and `muteSystem` always false, whatever the file
  says. Before you install, the store shows the ending in plain words, in
  amber for shutdown, restart, hibernate and sign-out. Loading the Mode still
  follows Test Mode. A preset whose name matches an existing Mode is installed
  as "Name (2)" and never overwrites it.
- **Light looks** accept only colours (`#rrggbb`) or whites (2200–6500 K)
  with a brightness of 10–100, at most six; any other field, such as a light
  address, is dropped. Installing one saves it to My looks and changes no
  light.
- Size caps: classic faces, presets and light looks 8 KB, custom faces 400 KB, sets 890 KB,
  catalogs 8 MB with at most 200 items. Every cap is checked before parsing.

## Catalogs

- A catalog is one static file: `{ lightsOutCatalog: 1, name, items: [...] }`.
- **Built-in:** `electron/store/catalog.json`, generated by
  `node electron/scripts/build-store-starters.js`. It holds 40 original items:
  7 editor starters, 15 clock faces, 5 timer faces, 8 presets and 5 sets.
  These items are unsigned because the app itself is their source. A unit
  test fails if the file is stale.
- **Community (decided 2026-12-08):** `store/catalog.json` in this repository,
  read from `raw.githubusercontent.com/lazelife420-spec/Lights-out/main/store/catalog.json`.
  Makers submit by pull request, adding their signed file to `store/items/`
  (see `store/README.md`). The repository owner reviews every pull request.
  `node electron/scripts/build-store-catalog.js` rebuilds the catalog and
  fails on any unsigned, altered or duplicate item, and a unit test runs the
  same check.
- **Self-hosting:** anyone can host a catalog file at any https address
  (Store → How the store works → Online catalog address).
- **Network:** the app makes no request until **Check for new items** is
  pressed. The request is https only, times out after 10 s, is size-capped
  while streaming, and every item is re-verified each time it is read.

## Files

- `electron/faceCanvas.js`: custom face format, validator and the SVG
  renderer. It is a UMD module shared by main and the renderer, so the
  preview, store cards and Timer page are all drawn by the same code.
- `electron/timerPresets.js`: preset format, and conversion to and from Modes.
- `electron/storeShare.js`: signing, verifying and catalog parsing (pure Node).
- `electron/storeService.js`: main-process storage, picture re-encoding,
  maker key, catalog fetch, install and IPC (`studio-*`).
- `electron/renderer-store.js` and `electron/store.css`: the tabs, the
  editors, the store and the Timer page face.
- `electron/lightLooks.js`: light look format, validator, night check and
  look-to-scene (UMD, shared by main and the renderer).
- `electron/renderer-light-looks.js`: the Light looks tab.
- `userData/studio/light-looks.json`: saved light looks.
- `userData/studio/custom-faces.json`: saved custom faces and which one is in
  use as the clock face and as the timer face. They are kept out of
  settings.json because pictures make them large.
- Profiles gained `ringStyle` and `soundscape`. Older builds ignore them.

## Verification

- `node --test test/studio-store.test.js`: 33 tests covering hostile faces
  and light looks, templates, night dim Until, remix credit,
  and pictures, preset safety, signing and tampering, catalogs, and the
  service (install, maker key, fetch caps).
- `npm run test:studio-store-runtime`: a real Electron run with an isolated
  profile. It installs a set, checks the Mode is inert, draws the clock face
  on the Timer page, re-encodes a picture and signs a share. It makes no
  network request.

## Guesses the owner can change

- The store sits in Clock Studio, not in the sidebar.
- Published items default to the CC0 licence; the maker can change it.
- Built-in items are unsigned.
- Phone app: not in v1. The phone's Clock Studio uses the classic face
  format, so custom faces would need the renderer ported to the phone
  WebView. `faceCanvas.js` already runs in any browser.

## Out of scope for v1

Ratings, comments, accounts, paid items, auto-updates of installed items,
animations beyond sweep and live arcs, and weather or other online data.
