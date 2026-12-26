#!/usr/bin/env bash
set -euo pipefail

# Packages the Open Interview (Rune) native macOS binary into an .app bundle,
# compressed .tar.gz (used by the auto-updater), optional .dmg, and SHA256SUMS.
#
# Usage:
#   bash package-macos.sh <binary_path> <out_dir> [version] [arch]

BINARY_PATH="${1:?missing binary_path}"
OUT_DIR="${2:?missing out_dir}"
VERSION="${3:-0.1.0}"
ARCH="${4:-$(uname -m)}"

case "$ARCH" in
  arm64|aarch64) ARCH_LABEL="arm64" ;;
  x86_64|x64)    ARCH_LABEL="x64" ;;
  *) echo "Unsupported macOS arch: $ARCH" >&2; exit 1 ;;
esac

if [[ ! -x "$BINARY_PATH" ]]; then
  echo "Binary not found or not executable: $BINARY_PATH" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

APP_DIR="$WORK/Open Interview.app"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources"
cp "$BINARY_PATH" "$APP_DIR/Contents/MacOS/open-interview-rune"
chmod 0755 "$APP_DIR/Contents/MacOS/open-interview-rune"

CLEAN_VER="${VERSION#v}"
cat > "$APP_DIR/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleExecutable</key><string>open-interview-rune</string>
  <key>CFBundleIdentifier</key><string>org.openinterview.rune</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>Open Interview</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${CLEAN_VER}</string>
  <key>CFBundleVersion</key><string>${CLEAN_VER}</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>Open Interview uses your microphone for local or consented BYOK voice practice sessions.</string>
</dict>
</plist>
EOF

PKG_STEM="open-interview-rune-${VERSION}-macos-${ARCH_LABEL}"
tar -C "$WORK" -czf "$OUT_DIR/${PKG_STEM}.tar.gz" "Open Interview.app"

if command -v hdiutil >/dev/null 2>&1; then
  hdiutil create -volname "Open Interview" -srcfolder "$APP_DIR" -ov -format UDZO \
    "$OUT_DIR/${PKG_STEM}.dmg" >/dev/null
fi

(
  cd "$OUT_DIR"
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "${PKG_STEM}".* | grep -v 'SHA256SUMS' > SHA256SUMS
  else
    sha256sum "${PKG_STEM}".* | grep -v 'SHA256SUMS' > SHA256SUMS
  fi
)
echo "Packaged macOS artifacts in $OUT_DIR:"
cat "$OUT_DIR/SHA256SUMS"
