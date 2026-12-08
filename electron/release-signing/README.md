# Release signing (owner-held key)

Lights Out does not rent trust: no paid certificate, no third-party authority.
Each release's `SHA256SUMS.txt` is signed with one Ed25519 key that only the
owner holds, and the public half is pinned in two places the owner controls:
this folder (`allowed_signers`) and https://theprooffoundry.com/lights-out/allowed_signers.

The signature proves who published the checksums. The checksums prove which
bytes were published. Neither is Authenticode, so Windows SmartScreen still
treats the installer as unsigned.

## One-time setup (owner, offline)

```powershell
ssh-keygen -t ed25519 -C "Lights Out releases" -f $HOME\.lights-out-release\release_ed25519
```

Use a strong passphrase and keep a backup of the private key off this PC. Then
pin the public key (it is safe to share):

```powershell
"lights-out-releases " + (Get-Content $HOME\.lights-out-release\release_ed25519.pub)
```

Put that line in `electron/release-signing/allowed_signers` (commit it) and
upload the same file to the Proof Foundry site.

## Each release

After CI publishes the GitHub release, download `SHA256SUMS.txt` into a folder
and sign it:

```powershell
cd electron
node scripts/release-signature.js sign <folder> --key $HOME\.lights-out-release\release_ed25519
```

ssh-keygen asks for the passphrase; the script never reads the key. It writes
`SHA256SUMS.txt.sig` and verifies it against the pinned key. Upload
`SHA256SUMS.txt.sig` to the GitHub release and the Proof Foundry download folder.
`build-proof-foundry-kit.js` copies it into the kit when it is present.

## Verifying (anyone)

```powershell
cmd /c "ssh-keygen -Y verify -f allowed_signers -I lights-out-releases -n file -s SHA256SUMS.txt.sig < SHA256SUMS.txt"
Get-FileHash Lights-Out-Setup-v<version>.exe -Algorithm SHA256
```

(`cmd /c` because PowerShell has no `<` redirection. `-Y` needs OpenSSH 8.1 or
newer: Windows 11, or the one in Git for Windows. On Linux and macOS drop `cmd /c`.)

or `node scripts/release-signature.js verify <folder> --require`.

## If the key is lost or leaked

Generate a new key, replace the line in both places, and say so in the
CHANGELOG and on the product page. Old signatures stay checkable against the
old line, which stays in the repository history.
