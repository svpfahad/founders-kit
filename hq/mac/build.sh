#!/bin/bash
# Builds mac/build/HQ.app: release binary, Info.plist, generated icon, ad-hoc signature.
set -euo pipefail

MAC_DIR="$(cd "$(dirname "$0")" && pwd)"
BUILD_DIR="$MAC_DIR/build"
APP="$BUILD_DIR/HQ.app"

echo "Compiling HQ (release)…"
swift build -c release --package-path "$MAC_DIR"
BIN_DIR="$(swift build -c release --package-path "$MAC_DIR" --show-bin-path)"

echo "Drawing the icon…"
ICON_WORK="$BUILD_DIR/icon"
rm -rf "$ICON_WORK"
mkdir -p "$ICON_WORK"
swiftc -O "$MAC_DIR/Tools/make-icon.swift" -o "$ICON_WORK/make-icon"
"$ICON_WORK/make-icon" "$ICON_WORK/HQ.iconset"

echo "Assembling HQ.app…"
# Put together and signed outside the kit: in a folder that iCloud or Finder watches, new files can
# be marked, and codesign refuses to sign an app that carries such a mark.
WORK="$(mktemp -d "${TMPDIR:-/tmp}/hq-build.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
NEW="$WORK/HQ.app"
mkdir -p "$NEW/Contents/MacOS" "$NEW/Contents/Resources"
cp -X "$BIN_DIR/HQ" "$NEW/Contents/MacOS/HQ"
cp -X "$MAC_DIR/Resources/Info.plist" "$NEW/Contents/Info.plist"
printf 'APPL????' > "$NEW/Contents/PkgInfo"
iconutil -c icns "$ICON_WORK/HQ.iconset" -o "$NEW/Contents/Resources/HQ.icns"
plutil -lint "$NEW/Contents/Info.plist" > /dev/null

echo "Signing (ad hoc)…"
xattr -cr "$NEW"
codesign --force --sign - --identifier com.founderskit.hq --timestamp=none "$NEW"
codesign --verify --deep --strict "$NEW"
rm -rf "$APP"
ditto --noextattr --norsrc "$NEW" "$APP"

echo "Built $APP"
