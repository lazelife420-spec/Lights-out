# Welcome to the Lights Out beta

Thank you for being one of the first ten. Lights Out puts the whole house to
bed with one tap (this PC, your lights and your Wi-Fi) and leaves a receipt so
you can check it happened. This guide takes about 15 minutes.

The core is free for good. Lights Out Pro ($19 once for your Windows PCs,
no subscription) adds whole-house Modes for real, full proof history, Wi-Fi
off-times, sunset rules and the night guards, with a free 14-day trial. Every
beta tester, and anyone who used 11.6.0 or earlier before Pro opened, gets a
free Pro key on request:
[email for a founder key](mailto:support@theprooffoundry.com?subject=Lights%20Out%20founder%20key).
The key comes back privately, never in a public issue.
The phone app is free.

## 1. Install (3 minutes)

1. Download from the [latest release](https://github.com/lazelife420-spec/Lights-out/releases/latest):
   **Setup** (installs for your user, no admin needed) or the **portable ZIP**.
2. Optional but encouraged: check the file. In PowerShell,
   `Get-FileHash .\Lights-Out-Setup-v11.9.0.exe` should match the line in
   `SHA256SUMS.txt` on the release page.
3. Windows may show "Windows protected your PC". Lights Out is not signed with
   a paid Microsoft certificate; we publish checksums and source instead. Click
   **More info › Run anyway** only if the checksum matched.

Android (optional): the phone app works on its own, without the PC. It is not
on the release page yet; ask in your beta issue and we will send a test build.

## 2. Your first run: Test Mode (5 minutes)

1. Open Lights Out. It opens idle, never counting down.
2. The three setup screens ask for a check-in time, apps to close and what
   happens when a timer ends. Choose **Try it in Test Mode**. Or press
   **Skip, start in Test Mode**.
3. Set a 2-minute timer and press **Start**. Watch the finale. Nothing powers
   off, no light or Wi-Fi changes, and you get a receipt.
4. Open **Stats** and look at the receipt. That is the proof part: what was
   asked, what was observed, and when.

## 3. Put the house to bed (5 minutes)

1. **Lights**: Lights tab › Find WiZ lights, or Settings › Lights for Hue.
   Verify reads the bulb without changing it.
2. **Modes**: pick a whole-house Mode (PC, lights and Wi-Fi together) and
   rehearse it in Test Mode first.
3. **Wi-Fi** is experimental and off by default. Only try it if you can log in
   to your router, and tell us your router model.
4. When the rehearsal looks right, switch to Real in Settings › App & Pro. You
   can cancel any time before zero with `Ctrl+Shift+X`, the tray, or the phone.

## 4. Tell us how it went

Three ways, no tracking anywhere:

- **Something broke**: Settings › App & Pro › **Copy diagnostics**, then
  **Open bug form on GitHub** and paste it. Read it first: it is plain text with
  no addresses, keys or names.
- **Something confused you**: comment on your beta issue. "I didn't know what
  X meant" is the most useful feedback there is.
- **Screen-share**: if you said yes, we will set up a 20-minute call to watch
  your first setup. You drive, we stay quiet and take notes.

After a week we will ask three questions in your issue:

1. Did the house actually go to bed on the nights you used it?
2. What was the most confusing moment?
3. Would you pay $19 once for whole-house Modes and the nightly proof timeline?

## What Lights Out does to your PC and network

Read [What Lights Out does to your network and power](TRUST.md). Short version:
no account, no telemetry, one update check, and every other connection is off
until you turn it on.

## Leaving the beta

Settings › App & Pro › turn off Run at login, then uninstall from Windows
Settings › Apps (Setup) or delete the folder (portable). The portable copy
keeps its settings in the `user-data` folder beside it, so deleting the folder
removes everything. An installed copy keeps them in `%APPDATA%\Lights Out`
(our best understanding; tell us if yours differs). If you started the Pro
trial, its start date is also in `%LOCALAPPDATA%\Lights Out\pro-trial.json` and in the
registry under `HKCU\Software\Lights Out`, so reinstalling does not start it again.
