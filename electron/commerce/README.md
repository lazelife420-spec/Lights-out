# Lights Out Pro: Paddle fulfillment (owner-run)

Not shipped in the app. Same design as Cache Vault's `tools/commerce`.
`scripts/paddle-fulfillment.js` runs on the owner's PC next to the Pro signing
key. It opens no port, holds no Paddle API key and sends no email.

Events reach it one of two ways; the checks after that are the same:

- **Webhook, saved by any relay**: `receive` checks the `Paddle-Signature`
  HMAC itself (5 minute window, secret rotation), so the relay is never
  trusted and never sees the signing key.
- **Pulled from Paddle**: export events from Paddle's Events list (sandbox or
  live) to JSON and run `import`.

```powershell
$S = "$HOME\LightsOutIssuance"   # private: buyer emails and drafted keys
node scripts\paddle-fulfillment.js import  --store $S --events events.json
node scripts\paddle-fulfillment.js plan    --store $S --commerce private\lights-out-pro.commerce.live.json
node scripts\paddle-fulfillment.js fulfill --store $S --commerce private\lights-out-pro.commerce.live.json --key <private key file>
# send outbox\<txn>.txt from support@, then
node scripts\paddle-fulfillment.js delivered --store $S --txn txn_...
# before each release: put these ids in license\revoked.json
node scripts\paddle-fulfillment.js revocations --store $S
```

A key is issued only for a completed order of exactly one Pro at $19, or at
$14 with exactly the LOEARLY7 discount. Anything else is held as UNMATCHED; no
email is NEEDS_EMAIL. An approved full refund (or a chargeback) marks the
ledger REFUNDED and adds the key id to `revoke-next-release.json`; partial
refunds are held for review. `lights-out-pro.commerce.sandbox.json` holds the
sandbox ids; keep the live copy private.

## Free founder keys

For people who used Lights Out 11.6.0 or earlier before Pro opened, and for
beta testers. In the app, Settings, App & Pro, "Email for my free key" opens
their mail app with the request and their history line. To answer one:

```powershell
node scripts\founder-key.js issue --store $S --key <private key file> --email them@example.com --why used-before --history "<the line from their email>"
# a beta tester: --why beta, no history line needed
# send outbox\FK-....txt from support@, then
node scripts\founder-key.js delivered --store $S --ref FK-...
node scripts\founder-key.js list --store $S
```

One key per email address: asking again gives the same draft back. Once Pro is
on sale, add `--opened <that day>`; a first night on or after it is refused.
The history line is typed by the app but can be edited by the sender, so it is
a fair-play check, not proof.
