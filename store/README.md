# Lights Out community store

This folder is the community catalog that Lights Out's Studio Store reads when
someone presses **Check for new items** (Clock Studio → Store). It is a plain
file on GitHub: no accounts, no server, no payments.

## Add your face, timer preset or set

1. In Lights Out, open Settings → Appearance & Sound → Open Clock Studio.
2. Make a custom face or timer preset, then press **Publish…**. The file is
   signed with your maker key (made on your PC the first time).
3. Open a pull request that adds that `.lightsout-share.json` file to
   `store/items/`. Keep the name short and lowercase.
4. Run `node electron/scripts/build-store-catalog.js` and commit the updated
   `store/catalog.json` with it. CI fails if any item's signature is wrong.

The repository owner reviews every pull request. Items must be your own work,
hold nothing offensive, and use a licence you are allowed to give.

## Check an item yourself

    node electron/scripts/verify-share.js store/items/<file>.json
    node electron/scripts/verify-share.js store/catalog.json

The fingerprint printed is the maker's key. Same fingerprint, same maker.
