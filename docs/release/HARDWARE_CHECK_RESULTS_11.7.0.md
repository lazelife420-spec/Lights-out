# v11.7.0 hardware check: results (2026-12-08)

Run by Claude on the owner's PC, with the owner present and approving real
light and network changes. Release code: PR 61 head `0acee86`, merged to
`main` as `31efe28`. Packaged build: CI run 47983729169, artifact
`lights-out-windows`. Every app launch used a separate, temporary profile; the
installed app, its profile and its Autopilot task were not touched.

| Checklist item | Result | Evidence |
|---|---|---|
| CI build integrity | PASS | `SHA256SUMS.txt` matches both files (Setup `b19d1f63…`, portable ZIP `cf3e5837…`) |
| Packaged app launch | PASS | Portable `Lights Out.exe` opens, reports 11.7.0, all 8 nav items present |
| Packaged local smoke (`test:packaged-local`) | PASS | QA-stamped copy of the CI build; firewall rules 4 → 4 |
| Unit / smoke / lint on release source (this PC) | PASS | 2,295 pass / 0 fail; smoke 399/0; lint 0 errors |
| WiZ bulbs: on, off, level, warmth, colour, scenes | PASS 11/11 | Real bulb `192.168.0.18`, every state read back over raw UDP, restored to original |
| WiZ: light rule 2 minutes out fires | PASS | Same run: rule fired at its minute through the real runner, ledger `done` once |
| Sunset rule | PASS (math) | App vs api.sunrise-sunset.org, Edmonton and Calgary, 2026-12-08: 1.5 min apart. Owner still sets their own place |
| Hue | N/A | No bridge on the LAN (SSDP and discovery.meethue.com empty) |
| LIFX / Govee | N/A | No answers to LIFX GetService or Govee LAN scan (and 11.7.0 has no LIFX/Govee support; that is PR 67) |
| Whole-house Mode, lights half | PASS | Packaged app: verified light setup, Mode with Night lights started, bulb read 19% / 2200 K, cancel worked, bulb restored |
| Whole-house Mode, proof | FAIL → FIXED | A Mode with the Off scene turned the real bulb off but tonight's proof showed `lightsOffAt: null`. Fixed on this branch; re-run from source shows `lights.off` and `lightsOffAt` set |
| Wi-Fi Guard (spare device) | BLOCKED | Router is a Hitron gateway (GoAhead-Webs). 11.7.0 supports TP-Link, ASUS, Netgear or a webhook only. No network change was made |
| Wi-Fi timer | BLOCKED | Same router limit |
| Whole-house Mode, Wi-Fi half | BLOCKED | Same router limit |
| Reality Gate | PARTIAL | `rg_status` on "Lights Out" reads main cleanly; `rg_test` denied `SESSION_SCOPE_DENIED` |
| Sleep, Hibernate, Overnight | OWNER | Not run: they would end the remote session |
| Phone checks (both blockers, lock screen, Clock Studio) | OWNER | Need the owner's phone |

Notes:

- A release build ignores the QA environment variables by design (no
  `.qa-build.json`), so the packaged smoke ran against a copy of the CI build
  with only that stamp added. The Mode checks used the release build itself
  with Test Mode on, so no power action could run.
- A Mode's lights apply even in Test Mode (explicit intent, like the Lights
  page) and stay as the Mode set them after a cancel.
- Raw results: `review/HARDWARE-CHECK-11.7.0-20261208/` on the owner's PC.
