# What Lights Out does to your network and power

Plain answers, checked against the source. Lights Out is MIT licensed, so every
line below can be verified in `electron/`. Where something is not proven on
real hardware, this page says so.

**Short version.** Lights Out has no account, no ads, no analytics and no
telemetry. Out of the box it makes one kind of outbound request: an update
check. Everything else (lights, Wi-Fi, phone, calendars, partner messages) is
off until you turn it on, and talks only to the device or service you name.
Your PC only powers off when a timer you started, in Real mode, reaches zero,
and you can cancel until that moment.

## Power: what can happen to your PC

| What | When | How |
|---|---|---|
| Shut down, restart, log out | A Real-mode timer reaches zero with that ending | `shutdown.exe /s`, `/r` or `/l` |
| Sleep, hibernate | A Real-mode timer reaches zero with that ending | A small helper asks Windows first; if Sleep or Hibernate is not available, nothing runs |
| Lock | A timer reaches zero with that ending | `rundll32 user32.dll,LockWorkStation` |
| Force shutdown | Only if you turned **Force** on in Settings | Adds `/f`, which closes apps without asking them to save |

What protects you:

- **Test Mode** runs the whole countdown and finale but sends no power request
  and runs no automatic effect: no lights, Wi-Fi, app closing, media pause,
  Night Light, content blocking or partner messages. New users are asked to
  choose Test Mode or Real on first run; skipping setup picks Test Mode.
- **Opening the app never starts a countdown.** "Run at login" means start
  minimized and idle.
- **You can cancel until the last second**: window, tray, `Ctrl+Shift+X`, or
  the phone, right up to the moment the request is handed to Windows.
- **Unsaved work blocks the ending.** Before a real power request Lights Out
  looks for open "Save changes?" dialogs and waits. If that check fails or
  stalls, the action is blocked and written on the run's receipt.
- **A slept-through deadline never fires late.** If the PC slept through the
  end of a countdown by more than 5 minutes, the run ends as *missed* and
  nothing powers off on wake.
- **The phone can never force a shutdown, log out or hibernate.**
- **Every run leaves a receipt** on this PC saying what was asked of Windows
  and what was observed. A receipt never claims Windows powered off when it
  could not check.

Autopilot (scheduled timers) can register one Windows Scheduled Task,
`LightsOut-AutopilotWatchdog`, that relaunches Lights Out minimized before an
armed time. The task never powers anything off itself; disarming removes it.

## Network: every connection Lights Out can make

### On by default

| Connection | To | What is sent |
|---|---|---|
| Update check, at launch and every 4 hours (turn off in Settings › App & Pro) | `https://theprooffoundry.com/truth/products/lights-out.json` | A plain GET with the user agent `LightsOut-UpdateCheck`. No ID, no version string, no cookies |
| Update download, only when you press Download | `downloads.theprooffoundry.com` | A plain GET. The file is checked against the published SHA-256 and saved to Downloads. Lights Out never runs it |

### Only when you turn the feature on

| Feature | Talks to | Notes |
|---|---|---|
| WiZ lights | Your bulbs on your own network, UDP port 38899 | Local only. Discovery and Verify only read state |
| LIFX lights | Your bulbs on your own network, UDP port 56700 | Local only, no LIFX account or cloud. Discovery and Verify only read state |
| Govee lights | Your lights on your own network: commands to UDP 4003, replies on UDP 4002, discovery to multicast 239.255.255.250:4001 | Local only, no Govee account or cloud key. Needs LAN Control switched on in the Govee app |
| Philips Hue | Your Hue Bridge on your own network; `discovery.meethue.com` if you press Find bridge | The bridge key is stored with Windows' credential protection. If you turn on "Run rules on the Hue Bridge", your light rules are copied to the bridge as its own schedules, marked as Lights Out's, and removed when you turn it off |
| HTTP webhook lights | The URL you enter | Sent exactly as you configure it |
| Wi-Fi Guard (experimental) | Your router's admin page over HTTP, your webhook, or this PC's own Wi-Fi adapter | Saves a credential-free recovery record before any change and tries to undo the block when the run ends, on cancel, on quit and on the next launch. **Not yet qualified on real routers**. Netgear, ASUS and Hitron blocks are read back from the router and only shown as blocked when confirmed; TP-Link is not supported. A router saying OK does not prove the internet is back |
| Content blocker | Nothing on the network | Adds lines to the Windows `hosts` file during the times you choose, and removes them after |
| Phone companion | Your phone on the same Wi-Fi, port 58732 | Off by default. "This PC only" binds to this PC alone. Wi-Fi mode adds Windows Firewall rules that Lights Out names and removes. Every command needs the pairing secret |
| Family mode | Other Lights Out PCs on your network, UDP 58733 and TCP 58734 | Not in use. The code is there for a later version, but Lights Out does not start it: it opens neither port and announces nothing |
| Calendars | The calendar you connect: an iCal URL, Google Calendar, Microsoft Graph (Outlook) or Calendly. If you use Sign in, your browser opens Google sign-in (`accounts.google.com`, `oauth2.googleapis.com`) or Microsoft sign-in (`login.microsoftonline.com`), and the answer comes back to this PC only (127.0.0.1) | Reads events only. The sign-in is kept encrypted with Windows' credential protection; Sign out deletes it |
| Accountability partner | Discord, Slack, your webhook, or email | Short messages such as "timer started" or "override used", only to the partner you add |
| Studio Store, only when you press **Check for new items** | `raw.githubusercontent.com` (the community catalog file in the Lights Out GitHub repository), or the catalog URL you set | A plain GET of one JSON file, https only, 8 MB cap, 10 second timeout. Nothing about you or your faces is sent. Publishing a face never uploads it; you share the file yourself |

There is no other network code. Searching `electron/*.js` for `https://`
finds exactly these hosts.

## What stays on your PC

Settings, receipts, streaks, light names and rooms, Modes and Clock Studio
faces live in Lights Out's folder under your Windows profile. Passwords and
keys (Hue key, router login, webhook URL, pairing secret) are stored with
Windows' own credential protection. **Export all data** never includes them.

## Reporting a bug without being tracked

Lights Out has no crash reporter and no analytics. To report a problem:

1. Settings › App & Pro › **Copy diagnostics**. It puts a short plain-text
   summary on your clipboard: app and Windows version, whether Test Mode is
   on, which features are on, and how the last run ended. No addresses, keys,
   logins, names or file paths. Nothing is sent.
2. **Open bug form on GitHub**, paste it in, read it, and submit. You decide
   what leaves your PC.

## What is not proven yet

- Windows builds are **not code-signed by Microsoft's paid scheme**. We publish
  SHA-256 checksums and source instead: proof over rented trust. Windows
  SmartScreen may warn on first run; the [install guide](install.html) shows
  what you will see and how to check the file first.
- Wi-Fi Guard's router drivers (TP-Link, ASUS, Netgear) are best-effort and not
  tested on real routers.
- Sleep and hibernate outcomes depend on Windows and your hardware; a receipt
  says "unverified" when Lights Out could not observe the result.

Found something on this page that does not match the code? That is a bug:
please report it.
