# Verifying a Lights Out release

Lights Out follows the Proof Foundry standard: proof over rented trust. The
Windows installer is not Authenticode-signed, so Windows SmartScreen may say
"Windows protected your PC". Instead of a paid certificate, each release
offers checks you can run yourself. Each proves something different.

| Check | Proves | Does not prove |
| --- | --- | --- |
| SHA-256 | Your file is byte-for-byte the published file | Who published it, or that it is safe |
| Owner signature on `SHA256SUMS.txt` | The checksums were published by the holder of the Lights Out release key | That the software is safe; it is not Authenticode |
| Reproducible rebuild | The published files come from the public source at the tagged commit | That the source is bug-free |
| Reality Gate receipt | Which tests ran on which commit and artifacts, as recorded by Reality Gate | Anything beyond the tests it names |

## 1. Hash

```powershell
Get-FileHash Lights-Out-Setup-v<version>.exe -Algorithm SHA256
```

Compare with `SHA256SUMS.txt` on the release page and on theprooffoundry.com.

## 2. Owner signature

Releases signed with the owner key carry `SHA256SUMS.txt.sig`. The public key
is pinned in this repository (`electron/release-signing/allowed_signers`) and
at https://theprooffoundry.com/lights-out/allowed_signers. Both copies should
match.

```powershell
cmd /c "ssh-keygen -Y verify -f allowed_signers -I lights-out-releases -n file -s SHA256SUMS.txt.sig < SHA256SUMS.txt"
```

`-Y` needs OpenSSH 8.1 or newer (Windows 11, or Git for Windows). Without it,
from a clone: `node electron/scripts/release-signature.js verify <folder> --require`.

## 3. Rebuild and compare

On Windows, check out the release tag and build it (see `electron/README.md`
for provisioning), then compare your build with the `BUILD-MANIFEST.json`
attached to the GitHub release:

```powershell
git checkout v<version>
cd electron
npm ci; npm run electron:provision; npm run build
node scripts/compare-builds.js <folder with the downloaded BUILD-MANIFEST.json> ..\dist-native
```

It lists every file that differs. The "Reproducible build check" workflow
does the same on two separate GitHub runners for every release tag.

## 4. Reality Gate receipt

When a release has a receipt, its truth record
(https://theprooffoundry.com/truth/products/lights-out.json) names it under
`verification.receiptId` and links the published copy. The receipt names the
release's source commit and both artifact SHA-256 values. Releases without a
receipt say so in their limitations.
