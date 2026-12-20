# How Lights Out compares

Lights Out does one evening job on a Windows PC: dim and switch off the lights, pause chosen devices' Wi-Fi, and end in Sleep or Shut down (or no PC action), with a record of what happened each night. Plenty of good tools do parts of that, and some do their part better. This page says which, and what each costs.

Prices were checked on **19 December 2026**, or on 8 December where the table says so, in US dollars and can change. Links go to the page each price came from.

## Local only

Lights Out has no account, no cloud and no server of its own. The timer, the schedule and the record live on your PC. Lights, your phone and your router are reached directly over your home network, and license keys are checked on the PC. It keeps working with the internet unplugged. It goes online only for an update check and for things you add yourself, such as a calendar link; [every connection is listed here](trust.html).

## Lights Out Free next to other shutdown timers

| | Lights Out Free | [Wise Auto Shutdown](https://www.wisecleaner.com/wise-auto-shutdown.html) (free) | [Shutter](https://www.den4b.com/products/shutter) (free for non-commercial use; Pro $24.95) | [Airytec Switch Off](https://www.airytec.com/en/switch-off/) |
|---|---|---|---|---|
| Countdown and set time | Yes | Yes | Yes | Yes |
| Repeating schedule | Yes, with a week view and calendars | Daily | Scheduled times | Daily, weekly |
| Wait for a download or an app to finish | Yes | Not listed | Yes, with CPU, disk and battery triggers too | CPU idle only |
| Warning, snooze and cancel | Yes, to the last second | Yes | Not listed | Snooze |
| Rehearse without touching the PC | Yes, Test Mode | Not listed | Not listed | Not listed |
| Checks Windows really went to sleep | Yes, each morning, with 30 nights at a glance | Not listed | Not listed | Not listed |
| Dims and switches off smart lights | Yes | Not listed | Not listed | Not listed |
| Phone control | Yes, over your own Wi-Fi | Not listed | Web page | Web page |
| Limits | None | None listed | Free version: 5 presets, 5 events, 5 actions | Last release January 2015 |

"Not listed" means the product's own page does not mention it on the date above.

## What Lights Out costs

The core is free, and everything in v11.6.0 stays free. Lights Out Pro is a **$19 one-time** purchase for all your Windows PCs, with a free 14-day trial and no subscription. If you used 11.6.0 or earlier before Pro opened, or joined the beta, you get a [free founder key](mailto:support@theprooffoundry.com?subject=Lights%20Out%20founder%20key) on request. The phone app is free. Lights Out needs no account and works without the internet.

## Where other tools are better

Be clear-eyed about these before you choose:

- **Voice control.** Google Home and Alexa start a routine from a spoken "goodnight". Lights Out has no voice assistant.
- **Device range.** Home Assistant, SmartThings, Google Home and Alexa work with thousands of devices: locks, thermostats, blinds, TVs. Lights Out controls WiZ, Hue, LIFX and Govee lights, a few routers, and the PC it runs on.
- **Running with the PC off.** A Hue Bridge, WiZ bulbs and Tapo plugs keep their schedules with every phone and PC switched off. Lights Out runs on a PC or phone that is awake. Its "Also on the Hue Bridge" option copies simple Hue rules to the bridge; other lights still need Lights Out running.
- **More triggers.** Shutter can also act on disk use, battery level, file size and scripts. Lights Out waits for a time, a download, an app or a video.
- **Every device on the network.** Router parental controls (eero, Google Wifi, ASUS) cover phones, consoles and TVs with no app on the PC. Lights Out's Wi-Fi Guard asks a supported router (Netgear, ASUS, Hitron) or your own webhook to do the blocking, and has not yet been tried on every router model.
- **Monitoring.** Bark and Qustodio look at what children do online. Lights Out does not, and is not meant to.
- **Mac and iPhone.** Lights Out is Windows and Android today; a Mac preview is in progress, and there is no iPhone app.

## Where Lights Out is different

- **The PC is part of the evening.** The countdown ends in Sleep, Shut down or no action, after the lights and Wi-Fi steps, with Cancel available until Windows is asked.
- **Nothing goes on the kids' devices.** Wi-Fi Guard asks your router, from the PC, to pause chosen devices by their hardware address, the same way router parental controls work. Phones, tablets and consoles need no app and no account. Most routers already have Wi-Fi timers, but they sit behind the router's admin page. With Lights Out, the router is connected once in setup, and after that pausing a device or setting its off-times is a tap in the app. (Monitoring apps such as Qustodio work through an app on each child's device.)
- **It keeps a record.** Each night gets a signed record of what ran: lights confirmed off (or not, and which try), Wi-Fi blocked and given back, PC action requested. You can check the signature yourself with `ssh-keygen`.
- **It can stop what wakes the PC (Pro).** Morning Proof names what Windows says woke it. One press turns off that device's or task's permission to wake the PC, and one press gives it back. Windows has these settings too, spread over Device Manager, Task Scheduler and the command line.
- **It checks before it says done.** Wi-Fi shows "blocked" only when the router confirms it. Lights get a second try if one does not confirm.
- **No account, no subscription.** Nothing is sent to a Lights Out server, because there is none. See [What it does to your network and power](trust.html).

## Prices of other tools

| Tool | What it does | Price (checked 19 Dec 2026) |
|---|---|---|
| Windows `shutdown /t` and Task Scheduler | PC shutdown at a time | Free, built in |
| [Wise Auto Shutdown](https://www.wisecleaner.com/wise-auto-shutdown.html) | PC shutdown timer with reminder and delay | Free |
| [Home Assistant](https://www.home-assistant.io/cloud/) | Self-hosted home automation | (8 Dec) Free software; [Green hub $199](https://www.nabucasa.com/news/2026-01-08-green-pricing-change/); optional remote access $65 a year |
| [Google Home Premium](https://www.techradar.com/home/smart-home/google-home-premium-is-here-to-replace-nest-aware-heres-how-much-it-costs-and-who-gets-it) | Voice routines; Premium adds cameras and AI features | (8 Dec) Routines free; Premium $100 or $200 a year |
| Alexa+ | Voice assistant and routines | (8 Dec) Free with Prime, otherwise $19.99 a month |
| [Shutter Pro](https://www.den4b.com/purchase/shutter) | PC shutdown on many triggers | $24.95 with 2 years of updates |
| [eero Plus](https://eero.com/eero-plus) | Router content filters, security, advanced Wi-Fi scheduling | $9.99 a month or $99.99 a year (pausing a device is free) |
| [TP-Link HomeShield](https://www.tp-link.com/us/support/faq/3007/) Advanced Parental Controls | Online time and bedtime on TP-Link routers | $2.99 a month or $17.99 a year |
| [Netgear Smart Parental Controls](https://kb.netgear.com/000062104/What-subscription-plans-are-available-for-NETGEAR-Smart-Parental-Controls) | Parental controls on Netgear routers | $7.99 a month or $69.99 a year |
| [Circle](https://meetcircle.com/products/circle-parental-controls-device-and-1-year-app-subscription) | Router parental controls box | (8 Dec) $129 with the first year, then about $9.99 a month |
| [Qustodio](https://www.security.org/parental-controls/qustodio/) | Parental controls and monitoring | (8 Dec) Free for 1 device; $54.95 or $99.95 a year |
| [Bark](https://www.security.org/parental-controls/bark/) | Parental monitoring | (8 Dec) $49 or $99 a year |
| Lights Out | Lights, Wi-Fi off-times and PC ending, with a nightly record | Free core; Pro $19 once (planned) |

Many of these do much more than Lights Out, so a price comparison is only part of the picture. If you already use Home Assistant or a router with parental controls, Lights Out can sit alongside it: point its webhook at your own setup.

## How we checked

Prices come from the linked vendor or review pages on the date above. The "better at" list comes from vendor documentation and user reports; see the source notes in the project for the full list. If something here is wrong or out of date, tell us and we will fix the page.
