# Lights Out Pro on Paddle: setup draft (nothing is live)

Draft only. No Paddle account, product, price or link has been created or changed.

## Product
- Name: Lights Out Pro
- Type: standard digital product (software license), tax category "Standard digital goods"
- Description: "One-time Pro key for Lights Out on Windows: whole-house Modes, full nightly proof history and export, Wi-Fi off-times by device, sunset-aware light rules. Works offline on every PC you own. No subscription."

## Price
- $19.00 USD, one-time (not recurring). Let Paddle localize other currencies.

## Checkout
- Hosted checkout or a payment link for that price.
- Put the link in `electron/license/store.json` as `buyUrl` (https only) and set `"placeholder": false`. No code change needed.

## Delivering keys (no webhook server needed at first)
1. Paddle emails the owner about each sale.
2. The owner runs: `node electron/scripts/issue-license.js --key <private key file> --to "<buyer label, never an email>"`
3. The owner emails the printed LO1- key to the buyer. The id is logged in `issued-keys.csv` beside the private key, for revocation (`electron/license/revoked.json`).
4. Later: a Paddle webhook (transaction.completed) can call the same issuer.

## Before going live (owner)
- Paddle seller account approved, payout details set.
- Two offline backups of `<private key file>`. Losing it means no new keys that this build accepts.
- Founder keys for people who used 11.6.0 or earlier, and beta testers: `node electron/scripts/founder-key.js issue ...` (steps in `electron/commerce/README.md`).

## Early-buyer discount (trial days 1-7)
- Live in Paddle: `dsc_01ma5e9y2hz1wk6fbqzekw9xp5` (made 2026-12-18).
- Discount code `LOEARLY7`: flat USD 5.00 off (`type: flat`, `amount: "500"`, `currency_code: USD`), `restrict_to: [<Lights Out Pro price id>]`, `enabled_for_checkout: true`, not recurring, `expires_at` empty (the app only offers it in trial days 1-7; anyone who knows the code can still type it in).
- The app's Buy link carries `?discount_code=LOEARLY7` during trial days 1-7 (`electron/license/store.json` `early`). A Paddle hosted checkout reads that name directly; a site using Paddle.js must pass it on as `Paddle.Checkout.open({ discountCode })`.
- Keys are issued by hand (no price checks in code), so a USD 14.00 sale with LOEARLY7 is a normal sale. Anything else discounted: check before issuing.
