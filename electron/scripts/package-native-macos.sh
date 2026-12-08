#!/usr/bin/env bash
# Build Lights Out for macOS: an app bundle and a disk image, with SHA-256 sums
# and a build manifest. Runs on a Mac (CI: macos runner). No Apple Developer ID,
# no notarization: the bundle is ad-hoc signed, which Apple silicon needs before
# it runs any code at all. Gatekeeper still warns on first open; docs/MACOS.md
# says so plainly and explains how to check the published hashes instead.
#
# Usage: scripts/package-native-macos.sh [--output <dir>] [--qa-build] [--skip-dmg]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
OUTPUT_ROOT="$SOURCE_ROOT/../dist-mac"
QA_BUILD=0
SKIP_DMG=0
while [ $# -gt 0 ]; do
  case "$1" in
    --output) OUTPUT_ROOT="$2"; shift 2 ;;
    --qa-build) QA_BUILD=1; shift ;;
    --skip-dmg) SKIP_DMG=1; shift ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

[ "$(uname -s)" = "Darwin" ] || { echo "package-native-macos.sh runs on macOS only." >&2; exit 1; }

VERSION="$(node -p "require('$SOURCE_ROOT/package.json').version")"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid version: $VERSION" >&2; exit 1; }
case "$(uname -m)" in
  arm64) ARCH=arm64 ;;
  x86_64) ARCH=x64 ;;
  *) echo "Unsupported CPU: $(uname -m)" >&2; exit 1 ;;
esac
APP_ID="$(node -p "require('$SOURCE_ROOT/package.json').build.appId")"
PRODUCT="Lights Out"
ELECTRON_APP="$SOURCE_ROOT/node_modules/electron/dist/Electron.app"
[ -d "$ELECTRON_APP" ] || { echo "Electron.app not found. Run npm ci (and npm run electron:provision) first." >&2; exit 1; }

UNPACKED="$OUTPUT_ROOT/mac-$ARCH"
APP="$UNPACKED/$PRODUCT.app"
RES="$APP/Contents/Resources"
APP_DIR="$RES/app"
PLIST="$APP/Contents/Info.plist"
DMG_NAME="Lights-Out-v$VERSION-mac-$ARCH.dmg"

rm -rf "$OUTPUT_ROOT"
mkdir -p "$UNPACKED"

# 1. Electron runtime, copied with its symlinks and framework layout intact.
ditto "$ELECTRON_APP" "$APP"
mv "$APP/Contents/MacOS/Electron" "$APP/Contents/MacOS/$PRODUCT"

# 2. The same application files the Windows build ships (package.json build.files).
node "$SCRIPT_DIR/app-source-files.js" "$SOURCE_ROOT" | node -e '
  const fs = require("fs"), path = require("path");
  const [src, dst] = process.argv.slice(1);
  for (const rel of JSON.parse(fs.readFileSync(0, "utf8"))) {
    fs.mkdirSync(path.dirname(path.join(dst, rel)), { recursive: true });
    fs.copyFileSync(path.join(src, rel), path.join(dst, rel));
  }' "$SOURCE_ROOT" "$APP_DIR"
cp "$SOURCE_ROOT/package-lock.json" "$APP_DIR/package-lock.json"
(cd "$APP_DIR" && npm ci --omit=dev --no-audit --no-fund)
rm -f "$APP_DIR/package-lock.json"
# The Windows suspend helper is never used on a Mac.
rm -rf "$APP_DIR/native"
find "$APP_DIR/node_modules" -depth \( -name test -o -name tests -o -name __tests__ -o -name docs -o -name doc \
  -o -name examples -o -name example -o -name demo -o -name .github -o -name '*.map' \) -exec rm -rf {} + 2>/dev/null || true
rm -f "$APP_DIR/.qa-build.json"
if [ "$QA_BUILD" = 1 ]; then printf '{"qaBuild":true}' > "$APP_DIR/.qa-build.json"; fi

# 3. Identity: bundle name, id, version, icon and why it sends Apple events.
ICONSET="$OUTPUT_ROOT/icon.iconset"
mkdir -p "$ICONSET"
for size in 16 32 128 256 512; do
  sips -z $size $size "$SOURCE_ROOT/assets/icon-512.png" --out "$ICONSET/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2)); [ $double -le 512 ] && sips -z $double $double "$SOURCE_ROOT/assets/icon-512.png" --out "$ICONSET/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$RES/lights-out.icns"
rm -rf "$ICONSET" "$RES/electron.icns"
pb() { /usr/libexec/PlistBuddy -c "$1" "$PLIST"; }
pbset() { pb "Set :$1 $2" 2>/dev/null || pb "Add :$1 string $2"; }
pbset CFBundleExecutable "$PRODUCT"
pbset CFBundleName "$PRODUCT"
pbset CFBundleDisplayName "$PRODUCT"
pbset CFBundleIdentifier "$APP_ID"
pbset CFBundleShortVersionString "$VERSION"
pbset CFBundleVersion "$VERSION"
pbset CFBundleIconFile "lights-out.icns"
pbset LSMinimumSystemVersion "12.0"
pbset NSAppleEventsUsageDescription "Lights Out asks System Events to shut down, restart or log out when a timer you started ends, and asks music apps to pause during wind-down."
pbset NSHumanReadableCopyright "MIT License. The Proof Foundry."
# Helpers keep Electron's names; only the main executable is renamed.

# 4. Production fuses, then the ad-hoc signature (fuses change the binary).
node "$SCRIPT_DIR/electron-fuses.js" --apply "$APP/Contents/MacOS/$PRODUCT"
codesign --force --deep --sign - --identifier "$APP_ID" "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"
node "$SCRIPT_DIR/electron-fuses.js" --verify "$APP/Contents/MacOS/$PRODUCT"

# 5. Disk image: the app beside an Applications link, compressed read-only.
if [ "$SKIP_DMG" != 1 ]; then
  STAGE="$OUTPUT_ROOT/dmg-stage"
  mkdir -p "$STAGE"
  ditto "$APP" "$STAGE/$PRODUCT.app"
  ln -s /Applications "$STAGE/Applications"
  hdiutil create -volname "$PRODUCT $VERSION" -srcfolder "$STAGE" -fs HFS+ -format UDZO -ov "$OUTPUT_ROOT/$DMG_NAME" >/dev/null
  rm -rf "$STAGE"
  hdiutil verify "$OUTPUT_ROOT/$DMG_NAME" >/dev/null
fi

# 6. Hashes and a manifest anyone can check without trusting Apple or us.
node "$SCRIPT_DIR/mac-release-manifest.js" "$OUTPUT_ROOT" "$VERSION" "$ARCH"
echo "Built $APP"
if [ "$SKIP_DMG" != 1 ]; then echo "Disk image: $OUTPUT_ROOT/$DMG_NAME"; fi
cat "$OUTPUT_ROOT/SHA256SUMS-mac.txt" "$OUTPUT_ROOT/APP-TREE-SHA256-mac.txt"
