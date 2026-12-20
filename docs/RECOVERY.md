# If something stayed blocked or changed

Lights Out puts back what a run changed when the run ends or is cancelled. If
the PC lost power or the app was closed halfway, **open Lights Out again
first**: it reads its own notes and puts back what it can. This page covers the
rest.

## Wi-Fi is still blocked

1. **A timer is running:** press **Restore Wi-Fi** under Cancel session on the
   Timer page. The timer keeps running, and Wi-Fi stays on for the rest of that
   run.
2. **No timer is running:** Settings › Wi-Fi Guard › **Restore internet**.
3. **After a crash or power cut:** opening Lights Out restores it, unless you
   turned **Restore on cancel** off and cancelled the run. Then it stays blocked
   on purpose until you press Restore internet.
4. **Lights Out cannot reach the router:** open the router's own page and
   remove the devices from its blocked or filtered list (MAC filter, parental
   control or access control, depending on the brand).
5. **You used "this PC's own Wi-Fi adapter":** Windows Settings › Network &
   Internet › Change adapter options, right-click the Wi-Fi adapter, **Enable**.
6. **You used a webhook:** turn the device back on in the app or hub the
   webhook belongs to. Lights Out cannot see what it did.

## Websites are still blocked

1. Settings › Content Blocker › **Unblock websites now**. Changing the Windows
   hosts file needs administrator rights.
2. A set block time that is active now blocks them again. Turn it off first.
3. By hand: open Notepad as administrator, open
   `C:\Windows\System32\drivers\etc\hosts`, delete everything from
   `# === LIGHTS OUT BLOCK START ===` to `# === LIGHTS OUT BLOCK END ===`, and
   save. Leave the other lines alone.

## The PC does not wake when it should

"Stay asleep tonight" and the Windows Update restart guard turn wake timers off
until you wake the PC, and put them back when it wakes or when Lights Out next
starts. If a message says they could not be put back:

- **Wake timers:** Control Panel › Power Options › Change plan settings ›
  Change advanced power settings › Sleep › **Allow wake timers**.
- **A mouse, keyboard or network card:** Device Manager › the device ›
  Properties › Power Management › **Allow this device to wake the computer**.

## Lights are in the wrong state

Open Lights and set them there, or use the light maker's app or the wall
switch. Lights Out never locks a light.

## Before you uninstall

Cancel any running timer, press Restore internet and Unblock websites now if
you use them, then quit from the tray. After an uninstall nothing is left to put
a block back for you.

## What it works with, and what it needs

| Part | Needs | Good to know |
|---|---|---|
| Timers and endings | Windows 10 or 11 | Sleep and Hibernate run only if Windows offers them on your PC |
| Lights | WiZ, LIFX, Govee with LAN Control on, or a Philips Hue Bridge, on the same network | Lights on a guest network or a different band with isolation cannot be reached |
| Wi-Fi Guard | A supported router, a webhook, or this PC's own adapter | Experimental. Press **Turn it off now** on the Wi-Fi page once before you rely on it. [Router list](WIFI_GUARD_ROUTERS.md) |
| Content Blocker | Administrator rights | Blocks in the browsers on this PC only; a browser using its own secure DNS may ignore it |
| Wake check | Administrator rights for some details | Says so when it could not read them |
| Phone app | Android, on the same Wi-Fi | It cannot force a shutdown, log out or hibernate |

Still stuck? Write to support@theprooffoundry.com and say which part, and what
you pressed. Do not send router passwords or your license key.
