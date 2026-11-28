# Lights Out v11.4.0

Clock Studio: design your own bedtime clock. Plus a second hand that is
finally on centre, and a few safety fixes.

**Clock Studio.** Settings → Appearance & Sound → **Open Clock Studio**.
Design the analog clock beside a live preview. Start from one of six starter
faces (Night Instrument, Bold Night, Quiet Minimal, Neon Glow, Classic Roman,
Paper), then pick the style, the dial, a colour for each hand, the dial fill,
the ticks and numerals, and the second hand's shape and motion. A note warns
when something would be hard to see on the dial. Save up to 24 faces with a
name and switch between them. Nothing changes on Tonight until you press
**Use this face**.

**Night dim.** A face can dim itself from a time you choose until 6:00 AM, to
a brightness you choose. Only the clock face dims: screen brightness and
Windows settings are not touched. A preview-time slider shows the face at any
hour.

**A face for each Night Mode.** Give Quick Sleep or Movie Wind-Down its own
saved face. While that mode is chosen for tonight, the Tonight clock shows it.

**Share faces.** Export a `.lightsout-face.json` file, open one, copy a face as
text, or paste one. An opened face is checked first: anything Lights Out does
not know is skipped and listed, and the face only becomes your clock when you
press Use this face. A face holds colours and styles only, never images,
links or scripts, and it can never change a timer, a power action or your
lights.

**The second hand is on centre.** Since the smooth-sweep update, the analog
clock's second hand was drawn off-centre, by up to the clock's own radius. It
now turns about the centre. It is also easier to see: thicker, with a tail, a
round tip and its own colour (the theme's teal unless you pick one). During a
run, a small seconds tick goes round the countdown ring once a minute.

**Bigger clock on small windows.** On the default Midnight theme the analog
face is larger at the 900×640 minimum and now follows Clock Size.

**Safety fixes.**
- Autopilot never forces a shutdown, even if Force was ticked for a manual run.
- Timer lengths are capped at 24 hours and a snooze at one hour everywhere; an
  out-of-range value used to leave the timer stuck as "running".
- Cancel with no run active no longer messages your accountability partner.
- An automated QA or installer-verification launch never touches First Light.
- Phone Companion firewall rules no longer pile up: each copy of the app owns
  one fixed pair, replaced on every Same Wi-Fi start. Older leftover rules are
  still cleared there.

**Small layout fixes** at the 900×640 minimum window: the first-run "pick your
own time" row is visible, two small buttons are easier to hit, and Settings →
General no longer repeats "Idle clock".

Assets: `Lights-Out-Setup-v11.4.0.exe`, `Lights-Out-Portable-v11.4.0-win-x64.zip`,
`SHA256SUMS.txt`, `BUILD-MANIFEST.json` and `WINDOWS-VERIFICATION.json`. Both
packages are unsigned.
