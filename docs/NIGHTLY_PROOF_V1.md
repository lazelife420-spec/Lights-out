# Nightly proof v1

Proof › Nightly proof shows one signed receipt per night. Anyone can check an
export offline, with Node or with plain OpenSSH, and no service is involved.

## What a night is

A night runs from noon to noon, local time, and is named by its evening date.
After noon the next day, Lights Out seals it (at most two minutes after launch,
then hourly). Quiet nights are sealed too, so a removed night shows as a break
in the chain. The current night is shown as "Tonight so far" and is never signed.

## What a receipt holds

`proofTimeline.js` gathers, for that window only:

- timer runs from the run receipts: start, ending, result, Test Mode. A PC
  action is always `outcome: unverified` (see POWER_ACTION_TRUTH.md)
- Schedule outcomes from the routine history: ran, missed (also while Lights
  Out was closed), skipped, failed, interrupted
- its own small journal (`proof-events.json`): lights off at the end of a timer
  (confirmed or not, with the code), Wi-Fi Guard blocked, restored or not
  confirmed, and Lights Out opening

No addresses, credentials or provider error text are recorded. Rule names are
cut to 80 characters.

The body is canonical JSON (sorted keys, no spaces) with `seq`, `prev` (the
SHA-256 of the previous body), the key fingerprint, a summary
(`ran`, `quiet`, `test`, `missed`, `problem`) and the fixed `limits` text.
The newest 400 nights are kept. A night is never sealed as quiet when the
receipts or Schedule history cannot be read.

## The key

An Ed25519 key is made on this PC on the first seal and stored at
`userData/proof-key/night-signing-key.json`. When Electron `safeStorage` is
available (Windows DPAPI for this user) the private key is wrapped by it. An
existing key that cannot be read is never replaced: sealing pauses and
`startup.log` says why. The private key never crosses IPC, never enters an
export and is not part of "Export all data".

The signature is a standard OpenSSH signature (SSHSIG, namespace
`lights-out-night`, sha512). The fingerprint shown in the app is the one
`ssh-keygen -l` prints. Writing it down somewhere other than the PC is what
lets a person tell later that an export is theirs.

## Checking an export

Export proof saves `lights-out-night-proof-<date>.json` (public key and all
sealed nights). Then, offline:

    node electron/scripts/verify-night-proof.js lights-out-night-proof-….json --pin SHA256:…

or, with no code from this project:

    node electron/scripts/verify-night-proof.js file.json --ssh-out out
    cd out
    ssh-keygen -Y verify -f allowed_signers -I lights-out-night-proof -n lights-out-night -s night-….json.sig < night-….json

The script checks every signature, that every night uses the same key (and
your pin, if given), that `seq` has no gaps and that each `prev` matches.

## What it proves, and what it does not

- Proves: the records were not changed, removed or reordered after sealing by
  anyone without the key.
- Does not prove: that Windows actually slept or shut down, that a light really
  went dark, or that the PC clock was right. It records what Lights Out saw
  and asked for. Someone with the key (for example malware running as this
  user) can sign false nights. These stay separate claims, as in the Proof
  Foundry proof standard.
