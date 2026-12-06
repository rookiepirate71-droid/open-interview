#!/usr/bin/env bash
set -euo pipefail

# Packages the Open Interview (Rune) native Linux binary into a portable .tar.gz,
# optional .deb package (when dpkg-deb is installed), and SHA256SUMS.
#
# Usage:
#   bash package-linux.sh <binary_path> <out_dir> [version] [arch]

BINARY_PATH="${1:?missing binary_path}"
OUT_DIR="${2:?missing out_dir}"
VERSION="${3:-0.1.0}"
ARCH="${4:-$(uname -m)}"

case "$ARCH" in
  x86_64|amd64|x64) ARCH_LABEL="x64"; DEB_ARCH="amd64" ;;
  aarch64|arm64)    ARCH_LABEL="arm64"; DEB_ARCH="arm64" ;;
  *) echo "Unsupported Linux arch: $ARCH" >&2; exit 1 ;;
esac

if [[ ! -x "$BINARY_PATH" ]]; then
  echo "Binary not found or not executable: $BINARY_PATH" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

PKG_STEM="open-interview-rune-${VERSION}-linux-${ARCH_LABEL}"
BUNDLE_DIR="$WORK/$PKG_STEM"
mkdir -p "$BUNDLE_DIR/bin" "$BUNDLE_DIR/share/applications"

cp "$BINARY_PATH" "$BUNDLE_DIR/bin/open-interview-rune"
chmod 0755 "$BUNDLE_DIR/bin/open-interview-rune"

cat > "$BUNDLE_DIR/share/applications/open-interview-rune.desktop" <<'EOF'
[Desktop Entry]
Name=Open Interview
Comment=Local-first full-duplex voice practice & interview studio (Rune native desktop)
Exec=open-interview-rune
Terminal=false
Type=Application
Categories=AudioVideo;Education;Development;
StartupWMClass=open-interview-rune
EOF

TAR_PATH="$OUT_DIR/${PKG_STEM}.tar.gz"
tar -C "$WORK" -czf "$TAR_PATH" "$PKG_STEM"

if command -v dpkg-deb >/dev/null 2>&1; then
  DEB_ROOT="$WORK/deb"
  mkdir -p "$DEB_ROOT/DEBIAN" "$DEB_ROOT/usr/bin" "$DEB_ROOT/usr/share/applications"
  chmod 0755 "$DEB_ROOT" "$DEB_ROOT/DEBIAN" "$DEB_ROOT/usr" "$DEB_ROOT/usr/bin" "$DEB_ROOT/usr/share" "$DEB_ROOT/usr/share/applications"
  cp "$BINARY_PATH" "$DEB_ROOT/usr/bin/open-interview-rune"
  chmod 0755 "$DEB_ROOT/usr/bin/open-interview-rune"
  cp "$BUNDLE_DIR/share/applications/open-interview-rune.desktop" \
     "$DEB_ROOT/usr/share/applications/open-interview-rune.desktop"
  cat > "$DEB_ROOT/DEBIAN/control" <<EOF
Package: open-interview-rune
Version: ${VERSION#v}
Section: sound
Priority: optional
Architecture: ${DEB_ARCH}
Maintainer: Open Interview Contributors
Description: Open Interview native Rune desktop application
 Local-first voice-to-voice studio with hardware recommendation, 1-button
 stack installation, BYOK provider vault, and SHA-256 verified auto-updates.
EOF
  dpkg-deb --build --root-owner-group "$DEB_ROOT" "$OUT_DIR/${PKG_STEM}.deb" >/dev/null
fi

(
  cd "$OUT_DIR"
  sha256sum "${PKG_STEM}".* | grep -v 'SHA256SUMS' > SHA256SUMS
)
echo "Packaged Linux artifacts in $OUT_DIR:"
cat "$OUT_DIR/SHA256SUMS"
