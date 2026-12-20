# Lights Out pricing and launch story

Decision record, 2026-12-08. Made by Claude on the owner's "just do it"
instruction; every call marked **(guess)** is a best call the owner can
overrule. v11.9.0 is the first build that checks a license key. The checkout is
not open yet.

## The one story

> **One tap puts the whole house to bed. And you can prove it happened.**

One press dims and switches off the lights, takes the kids' tablets offline
and puts the PC to sleep. The next morning there is a signed receipt for the
night that anyone can check with stock `ssh-keygen`, no Lights Out server
involved. Lights, schedules, Wi-Fi and timers are how it does that, not four
separate headlines.

Who it is for first **(guess)**: parents who want screens and lights off at a
set time without a cloud parental-control service, and people who leave a PC
on all night.

What it is not: a sleep tracker, a parental surveillance app, or an
unbreakable lock. Cancel still works until the power request is sent.

## The model: free core, one-time Pro

| | Free | Pro, $19 once |
|---|---|---|
| Lights page, scenes, light rules | Yes | Yes |
| Repeat rules, Plan by date, calendars, Autopilot | Yes | Yes |
| Timers with every ending, Test Mode, cancel to the last second | Yes | Yes |
| Wi-Fi Guard during a timer | Yes | Yes |
| Ready-made Modes, My Modes, Clock Studio | Yes | Yes |
| Per-run receipts, streaks | Yes | Yes |
| Android app | Yes | Yes |
| **Whole-house Modes**: one tap for PC, lights and Wi-Fi together | Rehearse in Test Mode | Yes |
| **Nightly proof timeline**: a signed, checkable receipt for every night, export and verify | View the last 7 nights | Yes, full history and export |
| **Wi-Fi off-times by device**, with device names | No | Yes |
| **Sunset-aware light rules** | No | Yes |
| **What woke my PC** in Morning Proof | The time it woke | Yes, the cause by name, and one press to stop it waking the PC again |
| Undo a "stop it waking" change | Yes, always | Yes |
| **When my download finishes / When an app closes** (11.9.0) | Yes | Yes |
| **Stay asleep tonight** (hold wake timers until you wake the PC) | No | Yes |
| **Windows Update restart guard** | No | Yes |
| **Sleep when your video ends** ("After this video") | No | Yes |
| **Wi-Fi Guard coverage check** and private-address warning | No | Yes |
| 30-night grid in Nightly proof (true states only), Countdown steps, Quick controls | Yes | Yes |
| Store: browse, install and create faces and timer sets | Yes | Yes |
| Store: publish to the catalogue **(guess)** | Yes in store v1 | May move to Pro later |

**Bar for the split (owner, 2026-12-20):** Free has to be far better than most
rival timers, free or paid, and Pro has to be clearly worth its price on top.
Everything stays local only: no account, no cloud, no server.

Rules behind the table:

1. **Nobody loses a feature they had.** Everything in v11.6.0 stays in the
   free column for everyone. Pro is only new work from v11.7.0 on (PRs 56,
   58, 59) and later. v11.7.0 never shipped publicly, so the founder promise
   now reads (decided 2026-12-18): **anyone using Lights Out 11.6.0 or
   earlier before Pro launches, and every beta tester, gets a free Pro key on
   request.** Pro applies to new users after that. The request is an email to
   support@theprooffoundry.com; the key is issued offline by the owner and sent
   privately by email. Nothing about it is ever posted in a public issue. Public copy must say all
   three parts, never just "nothing free becomes paid". In store v1, browsing,
   installing, the layer editor and signed Publish are all free; if Pro ever
   gates the store, it gates Publish only.
2. **The free app is complete.** It is not a trial, it never nags, and it has
   no time limit. Free users see Pro features as a short "Pro" tag, once, in
   the place they live.
3. **Try before you buy: Test Mode, then a free 14-day trial.** Every Pro
   feature can be rehearsed in Test Mode for free. The owner then asked
   (2026-12-17) for a real trial too: 14 days of every Pro feature, started
   with one click, once per install, fully offline, with a days-left badge.
   The trial record is signed with a secret made on the PC; a clock set back
   gives no days back; an edited record counts as a used trial. The 14 days,
   and the $14 price in the first 7 of them, count from that click, never from
   the install or a calendar date (owner, 2026-12-18). The start is also kept
   outside the data folder, in `%LOCALAPPDATA%\Lights Out\pro-trial.json` and in
   the registry (`HKCU\Software\Lights Out`, `ProTrial`), so a reinstall or one
   deleted copy carries on with the days that were left. When it ends
   nothing is deleted, only the Pro actions lock again, and a local recap
   shows what the trial was used for (`electron/proAccess.js`).
4. **Proof is never held hostage.** Receipts already written stay readable and
   verifiable forever, with or without Pro. Pro adds the signed nightly chain
   and export, not the right to see your own history.

### Price: $19 once (owner decision, 2026-12-18; live Paddle price pri_01m9bbjj60ebax2sz71ggv4qzg)

- One-time, not a subscription. "No subscription" is already a promise on the
  page, and the competitor notes show subscriptions are what people resent
  (Freedom's $8.99/month, sleep apps). Cold Turkey Blocker Pro and
  DisplayFusion Pro ($49) both sell lifetime keys.
- $19 sits above $1.99 Store timers and below DisplayFusion: it buys a
  whole-house routine, not a timer. Low enough to buy on the spot.
- One key covers every Windows PC the buyer personally uses. No seat counting,
  because there is no server to count with. The phone app is free.
- **What the $19 covers (2026-12-18, same words as the buy page and Terms):**
  lifetime use of the version you buy, plus every 11.x update. A future major
  version may be a paid upgrade, with a discount for Pro owners. Never write
  "every update" or "all future updates".
- **Founding users:** the first 10 testers get a free Pro key in return for
  letting the owner watch their first setup (see "First 10 users" below).
- Families or shared households: same key, no per-person pricing.

### No accounts, no rented trust

- **License keys are signed receipts, checked offline.** The owner signs each
  key with an Ed25519 key that lives only on the owner's PC. The app checks the
  signature against the public key pinned in `electron/license/public-keys.json`.
  No activation server, no phone-home, works with the network off.
- Key format: `LO1-<payload>.<signature>`. The payload holds a random key id,
  the edition (`pro`), the issue date and an optional label the buyer picks. It
  never holds an email address by default.
- **Revocation without a server:** a leaked key's id goes in
  `electron/license/revoked.json`, which ships with the next update.
- **It is honest, not DRM.** The source stays MIT. Anyone can build Lights Out
  from source with every feature on, and the page says so. The key pays for the
  signed, proof-backed release and keeps the work going. This matches "proof
  over rented trust": the buyer can verify the key, the release hashes and the
  nightly receipts themselves.
- Built now: `electron/license.js` (verify and issue),
  `electron/scripts/issue-license.js` (owner key pair and key signing), tests
  in `electron/test/license.test.js`. Built on branch claude/lo-pro-trial:
  the Settings field to paste a key, the free trial and the Pro checks
  (`electron/proAccess.js`, `electron/test/pro-access-trial.test.js`). Those land in the release after
  v11.7.0, so the checks wrap code that is already on main.

### Selling it

- A merchant of record handles card payments and sales tax/VAT. Paddle
  charges 5% + 50¢ per sale. Lemon Squeezy is closing to new sign-ups and shuts
  down on 31 March 2027, so do not start there. **(guess: Paddle; Gumroad is the
  fallback.)**
- After payment, the owner (or a small script the owner runs) signs a key and
  emails it. No webhook server is needed for 10 users. Automate later.
- At $19 with Paddle's fee the owner keeps about $17.55 a sale before payout
  costs.

## Positioning draft: open questions answered

From `review/POSITIONING-DRAFT-20261128.md` (owner PC). All **(guess)**.

1. **Tagline:** none of A, B or C. Lead with "One tap puts the whole house to
   bed. And you can prove it happened." Keep "Lights, schedules, Wi-Fi and
   timers" as the line under it, which explains how.
2. **Product name:** "Lights Out". Drop "Lights Out PC™" on the site. The
   Proof Foundry lockup stays in the footer.
3. **Phone first?** No. Windows leads, because the PC power action and the
   receipts live there. Android stays "in testing" until physical-phone QA and
   production signing are done.
4. **Wi-Fi as a headline?** Not yet. Wi-Fi is part of the hero story ("takes
   the tablets offline") but stays labelled experimental, and does not get its
   own headline until a real-router test passes.

## Launch order

1. Merge and hardware-test the v11.7.0 PRs (owner's PC, phone, bulbs, router),
   and cut v11.7.0 with full proof and every feature free.
2. Add the key field and Pro checks in the release after it.
3. 10 founding users, free keys, watched first-run sessions.
4. Open the checkout. Switch the site's Pro section from "coming" to "buy".

## First 10 users

- Who: 5 parents with kids' tablets on the home Wi-Fi, 5 people who leave a
  PC on overnight. Friends of friends, local parent groups, r/WindowsHelp-type
  threads where people ask for a shutdown timer **(guess)**.
- What we watch: install, SmartScreen "Run anyway", first light found, first
  whole-house Mode in Test Mode, first real night. Write down every stall.
- What they get: a free Pro key and their name in the release notes if they
  want it.

## Needs the owner (money, accounts, keys)

1. **Open a Paddle seller account** (or Gumroad), with payout details. Paddle
   reviews the product and the site before approving.
2. **Make the license signing key** on your PC:
   `node electron/scripts/issue-license.js --keygen <folder outside the repo>`,
   back the private key up offline, and paste the printed public key line into
   `electron/license/public-keys.json`.
3. **Confirm $19 and the free/Pro split** above, or name your own.
4. **Confirm keeping the source MIT** with an honest key check (the
   alternative, moving Pro code under a different license, is your call).
5. **A support inbox** for key delivery and bug reports (an address you own).
6. **Deploy the updated product page** through proof-foundry-site when you are
   ready; nothing here deploys it.
