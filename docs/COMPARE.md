# How Lights Out compares

Lights Out does one evening job on a Windows PC: dim and switch off the lights, pause chosen devices' Wi-Fi, and end in Sleep or Shut down (or no PC action), with a record of what happened each night. Plenty of good tools do parts of that, and some do their part better. This page says which, and what each costs.

Prices were checked on **8 December 2026** in US dollars and can change. Links go to the page each price came from.

## What Lights Out costs

The core is free, and everything in v11.6.0 stays free. Lights Out Pro is a **$19 one-time** purchase for all your Windows PCs, with a free 14-day trial and no subscription. If you used 11.6.0 or earlier before Pro opened, or joined the beta, you get a [free founder key](mailto:support@theprooffoundry.com?subject=Lights%20Out%20founder%20key) on request. The phone app is free. Lights Out needs no account and works without the internet.

## Where other tools are better

Be clear-eyed about these before you choose:

- **Voice control.** Google Home and Alexa start a routine from a spoken "goodnight". Lights Out has no voice assistant.
- **Device range.** Home Assistant, SmartThings, Google Home and Alexa work with thousands of devices: locks, thermostats, blinds, TVs. Lights Out controls WiZ, Hue, LIFX and Govee lights, a few routers, and the PC it runs on.
- **Running with the PC off.** A Hue Bridge, WiZ bulbs and Tapo plugs keep their schedules with every phone and PC switched off. Lights Out runs on a PC or phone that is awake. Its "Also on the Hue Bridge" option copies simple Hue rules to the bridge; other lights still need Lights Out running.
- **Every device on the network.** Router parental controls (eero, Google Wifi, ASUS) cover phones, consoles and TVs with no app on the PC. Lights Out's Wi-Fi Guard asks a supported router (Netgear, ASUS, Hitron) or your own webhook to do the blocking, and has not yet been tried on every router model.
- **Monitoring.** Bark and Qustodio look at what children do online. Lights Out does not, and is not meant to.
- **Mac and iPhone.** Lights Out is Windows and Android today; a Mac preview is in progress, and there is no iPhone app.

## Where Lights Out is different

- **The PC is part of the evening.** The countdown ends in Sleep, Shut down or no action, after the lights and Wi-Fi steps, with Cancel available until Windows is asked.
- **Nothing goes on the kids' devices.** Wi-Fi Guard asks your router, from the PC, to pause chosen devices by their hardware address, the same way router parental controls work. Phones, tablets and consoles need no app and no account. Most routers already have Wi-Fi timers, but they sit behind the router's admin page. With Lights Out, the router is connected once in setup, and after that pausing a device or setting its off-times is a tap in the app. (Monitoring apps such as Qustodio work through an app on each child's device.)
- **It keeps a record.** Each night gets a signed record of what ran: lights confirmed off (or not, and which try), Wi-Fi blocked and given back, PC action requested. You can check the signature yourself with `ssh-keygen`.
- **It checks before it says done.** Wi-Fi shows "blocked" only when the router confirms it. Lights get a second try if one does not confirm.
- **No account, no subscription.** Nothing is sent to a Lights Out server, because there is none. See [What it does to your network and power](trust.html).

## Prices of other tools

| Tool | What it does | Price (checked 8 Dec 2026) |
|---|---|---|
| Windows `shutdown /t` and Task Scheduler | PC shutdown at a time | Free, built in |
| [Wise Auto Shutdown](https://www.wisecleaner.com/wise-auto-shutdown.html) | PC shutdown timer with reminder and delay | Free |
| [Home Assistant](https://www.home-assistant.io/cloud/) | Self-hosted home automation | Free software; [Green hub $199](https://www.nabucasa.com/news/2026-01-08-green-pricing-change/); optional remote access $65 a year |
| [Google Home Premium](https://www.techradar.com/home/smart-home/google-home-premium-is-here-to-replace-nest-aware-heres-how-much-it-costs-and-who-gets-it) | Voice routines; Premium adds cameras and AI features | Routines free; Premium $100 or $200 a year |
| Alexa+ | Voice assistant and routines | Free with Prime, otherwise $19.99 a month |
| [eero Plus](https://www.engadget.com/home/smart-home/eero-pro-7-review-paying-to-be-sold-a-subscription-171502767.html) | Router parental controls, filters, security | $100 a year (basic pause and time limits are free) |
| [Circle](https://meetcircle.com/products/circle-parental-controls-device-and-1-year-app-subscription) | Router parental controls box | $129 with the first year, then about $9.99 a month |
| [Qustodio](https://www.security.org/parental-controls/qustodio/) | Parental controls and monitoring | Free for 1 device; $54.95 or $99.95 a year |
| [Bark](https://www.security.org/parental-controls/bark/) | Parental monitoring | $49 or $99 a year |
| Lights Out | Lights, Wi-Fi off-times and PC ending, with a nightly record | Free core; Pro $19 once (planned) |

Many of these do much more than Lights Out, so a price comparison is only part of the picture. If you already use Home Assistant or a router with parental controls, Lights Out can sit alongside it: point its webhook at your own setup.

## How we checked

Prices come from the linked vendor or review pages on the date above. The "better at" list comes from vendor documentation and user reports; see the source notes in the project for the full list. If something here is wrong or out of date, tell us and we will fix the page.
