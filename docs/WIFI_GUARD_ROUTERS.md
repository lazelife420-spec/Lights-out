# Wi-Fi Guard routers: what is supported and what "blocked" means

Wi-Fi Guard pauses internet for chosen devices (by MAC address) through the
home router, or through a webhook the owner controls. Lights Out says
**blocked** only when the router itself confirms it. Code:
`electron/routerDrivers.js`, `electron/wifiGuard.js`. Tests against fake
routers: `electron/test/router-drivers.test.js`, `electron/test/router-unifi-mikrotik.test.js`, `electron/test/router-hitron.test.js`.

Status: built against each maker's real local API as the widely used
open-source clients speak it (pynetgear, asusrouter, Hitron CODA clients; checked 2026-12-08).
**Not yet tried on a real router.** The owner hardware check should block and
restore one phone on the real router before this is called qualified.

## Netgear (Nighthawk, Orbi and most consumer models)

- The router's SOAP service, `http://<router>:5000/soap/server_sa/` (older
  firmware: port 80).
- Sign in with `DeviceConfig:1#SOAPLogin` (session cookie), or the older
  `ParentalControl:1#Authenticate`.
- Turns on **Access Control** if it is off (`SetBlockDeviceEnable`), then for
  each device `ConfigurationStarted`, `SetBlockDeviceByMAC`
  (`NewAllowOrBlock` = `Block` / `Allow`), `ConfigurationFinished`.
- Confirm: `DeviceInfo:1#GetAttachDevice2` lists attached devices with
  `AllowOrBlock`. A device the router shows as `Block` is **blocked**. A
  device that is asleep or away is not listed: **accepted, not confirmed**.
- Restore sets `Allow` and confirms the same way. Access Control is left on
  (turning it off could undo blocks the owner set in the Netgear app).

## ASUS (stock ASUSWRT and Asuswrt-Merlin)

- `POST /login.cgi` with `login_authorization=base64(user:pass)` returns an
  `asus_token` cookie.
- Parental Controls are four lists in the router's settings
  (`MULTIFILTER_MAC`, `MULTIFILTER_DEVICENAME`,
  `MULTIFILTER_MACFILTER_DAYTIME_V2`, `MULTIFILTER_ENABLE`: 0 off,
  1 time schedule, 2 block) plus `MULTIFILTER_ALL` (on/off). Lights Out adds a
  rule named **Lights Out** with type 2 for each device and applies it with
  `/applyapp.cgi` (`restart_firewall`).
- Confirm: reads the lists back with `/appGet.cgi?hook=nvram_get(...)`; a
  device whose rule is 2 with Parental Controls on is **blocked**.
- A device that already has a rule the owner made in the ASUS app is left
  alone and reported; Lights Out never overwrites it. Restore removes only
  the rules named Lights Out.

## UniFi (Ubiquiti)

- The UniFi Network app's local API: port 443 under `/proxy/network` on UniFi
  OS consoles, or port 8443 when the app is self-hosted. Site `default`.
- Use a **local admin account without two-step sign-in**; Lights Out cannot
  answer a code.
- `block-sta` / `unblock-sta` at `/cmd/stamgr`, then `/stat/user/<mac>`:
  **blocked** only when the console says `blocked: true`.

## MikroTik (RouterOS 7)

- REST at `/rest/ip/firewall/filter`; needs the router's `www-ssl` (or `www`)
  service. HTTPS is tried first, and a refused password is never sent again
  over plain HTTP. RouterOS 6 has no REST service.
- One drop rule per device, commented **Lights Out**, first in the forward
  chain. **Blocked** only when the chain reads back with nothing ahead of it
  that could let traffic through. Restore removes only those rules.
- A connection the router already fast-tracked can keep running until it closes.

## A phone that comes back under a new address

While a router or webhook block is on, Lights Out looks at this PC's own list
of nearby devices every 3 minutes. It first sends one empty packet to each
address on the PC's /24 network so the list is current. If a private address
appears that was not there when the block began, it shows one quiet
notification. It says the device *could* be a blocked one; it cannot prove it.

## Hitron gateways (Shaw, Rogers and other ISPs: CGNM, CGN3, CGNV4, CODA)

Hitron's per-device control is **Security > Device Filter**: a list of
managed devices (name, MAC, managed YES/NO, all day or set days and times)
and one switch for the whole list, **Allow All**, **Allow Listed** or
**Block Listed**. Block Listed cuts listed devices off at all times.

- **CODA app API** (CODA-4582/4680, some CGNM): `POST /1/Device/Users/Login`
  with `model={"username","password"}`, `GET /1/Device/Users/CSRF`, then
  `GET` and `PUT` (`_method=PUT`, `csrf`) on `/1/Device/Firewall/DeviceFilter`
  (`{Type, Rules_List: [{hostName, macAddr, managed, blockAllTime, ...}]}`).
  Many ISP builds switch it off and answer `errCode 998, "App feature is not
  enabled!"`; then Lights Out uses the web admin.
- **Web admin** (GoAhead): `POST /goform/login` with `user`, `pwd`,
  `rememberMe=0`, `pwdCookieFlag=0` (plain form fields, as the CGNM-2250's
  login page sends them); success is a reply naming `index.htm`. Older CGN
  builds use `usr`, `forcelogoff` and a `preSession` cookie from
  `/login.htm`; Lights Out tries that only when the router says the fields
  were empty. GoAhead ends header lines with a bare LF and drops kept-alive
  connections, so Hitron requests parse leniently on a fresh connection. Reads are `data/*.asp`, writes `goform/*`, and the names
  vary by ISP build and are not public. After signing in, Lights Out reads
  `index.htm` and the admin pages and scripts it loads (this router only, at
  most 24) and takes the Device Filter read and write names from them.
- Lights Out adds only its own rules, named **LightsOut** plus the last four
  MAC digits, and switches the list to Block Listed only when every rule on
  the gateway is its own. If you already use Device Filter, or it is set to
  Allow Listed, it changes nothing and says so (use the webhook instead).
- Confirm: reads Device Filter back. **Blocked** only when the list is on
  Block Listed with the device's rule in it. If the read-back does not match,
  Lights Out writes back the settings it read before. Restore removes only
  its own rules and sets Allow All again when none are left.
- It signs out of the admin page after each change (Hitron allows one admin
  at a time; if your browser is signed in, it is signed out).
- **Check router** (shown for Hitron) signs in and reads, and changes
  nothing. It reports which Device Filter pages it found and whether Lights
  Out can block on this gateway. Press it before the first block.

Status: the owner's gateway is a **CGNM-2250-SHW** (Shaw/Rogers build), app
API off. The web admin's Device Filter page names were not visible without a
login, so they are found at sign-in; the write format follows the CODA API.
**Not yet tried on the real gateway**: run Check router, then block and
restore one phone.

## TP-Link: not supported (use the webhook)

TP-Link's Archer, Deco and ISP models use at least a dozen different,
encrypted web protocols that change with firmware, and none of the public
clients can block a device. Lights Out therefore does not sign in to a
TP-Link router at all (no password is sent) and never reports blocked.
Choose **Custom Webhook** and point it at something that can control the
router, for example a Home Assistant automation, or use the TP-Link app's
own Parental Controls schedule.

## Custom webhook

Lights Out POSTs JSON: `{"action": "block" | "unblock", "macs": ["AA:BB:..."]}`.

- Any 2xx reply means **accepted**.
- To be shown as **blocked**, reply with JSON `{"blocked": true}`, or
  `{"blocked": ["AA:BB:CC:DD:EE:FF", ...]}` listing every device. For a
  restore, `{"blocked": false}`.

## Private Wi-Fi addresses

Nothing is installed on the kids' phones, tablets or consoles. Wi-Fi Guard asks
your router to do the blocking, from the PC, by each device's hardware (MAC)
address.

iPhone, Android and Windows can use a made-up "private" address for each
network. That is fine when it stays the same, which is the usual setting
(iPhone "Fixed", Android "randomised MAC"). It only matters when the address
changes: iOS 18 "Rotating", or Android "per connection" on some builds. Then
the device rejoins as a new device and the block no longer applies to it.

Lights Out spots a private address (the "locally administered" bit: the second
hex digit of the first byte is 2, 6, A or E) and marks it in both device
lists: **Private Wi-Fi address** in Settings › Wi-Fi Guard, and "check it stays
the same" under Schedule › Wi-Fi timers › By device. If the device turns up
again as a new one, add the new entry too, or set the address to stay the same
once on that device:

- iPhone/iPad: Settings › Wi-Fi › (i) next to the network › Private Wi-Fi
  Address › Fixed (or Off).
- Android: Settings › Wi-Fi › the network › Privacy › Use randomised MAC (not
  per connection), or Use device MAC.
- Windows: Settings › Network › Wi-Fi › the network › Random hardware
  addresses › Off.

The mark is a warning only; nothing is blocked or changed because of it.

## What the app shows

- **Blocked, confirmed by the router**: every device confirmed.
- **Accepted, not confirmed**: the router took the change but could not
  show it for every device (asleep, away, or a webhook that did not say).
  The Devices page does not show "Internet paused" for it, and the nightly
  proof records no `wifi.blocked` for it.
- **Failed**: the router refused, or showed a device still allowed. Lights
  Out gives Wi-Fi back for anything it may have changed.
