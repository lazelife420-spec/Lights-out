# Wi-Fi Guard routers: what is supported and what "blocked" means

Wi-Fi Guard pauses internet for chosen devices (by MAC address) through the
home router, or through a webhook the owner controls. Lights Out says
**blocked** only when the router itself confirms it. Code:
`electron/routerDrivers.js`, `electron/wifiGuard.js`. Tests against fake
routers: `electron/test/router-drivers.test.js`.

Status: built against each maker's real local API as the widely used
open-source clients speak it (pynetgear, asusrouter; checked 2026-12-08).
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

## What the app shows

- **Blocked, confirmed by the router**: every device confirmed.
- **Accepted, not confirmed**: the router took the change but could not
  show it for every device (asleep, away, or a webhook that did not say).
  The Devices page does not show "Internet paused" for it, and the nightly
  proof records no `wifi.blocked` for it.
- **Failed**: the router refused, or showed a device still allowed. Lights
  Out gives Wi-Fi back for anything it may have changed.
