#!/usr/bin/env bash
set -euo pipefail

# Builds a self-contained Debian package that installs Memory Monitor into
# /opt/mem-monitor. The app has no runtime npm dependencies apart from the
# Electron binary, so the package simply bundles node_modules/electron.

ROOT="$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PACKAGE="mem-monitor"
VERSION="$(node -p "require('./package.json').version")"
ARCH="$(dpkg --print-architecture)"
OUT="$ROOT/dist/${PACKAGE}_${VERSION}_${ARCH}.deb"

if ! command -v dpkg-deb >/dev/null 2>&1; then
  echo "dpkg-deb is required to build the package." >&2
  exit 1
fi

if [[ ! -x node_modules/electron/dist/electron ]]; then
  echo "Electron is missing. Run npm install before building the package." >&2
  exit 1
fi

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

APPDIR="$STAGE/opt/mem-monitor"
ICONDIR="$STAGE/usr/share/icons/hicolor/256x256/apps"

install -d "$APPDIR" "$STAGE/usr/bin" "$STAGE/usr/share/applications" "$ICONDIR" "$STAGE/DEBIAN"

cp -a package.json src bin assets "$APPDIR/"
install -d "$APPDIR/node_modules/.bin"
cp -a node_modules/electron "$APPDIR/node_modules/electron"
ln -s ../electron/cli.js "$APPDIR/node_modules/.bin/electron"

chmod 755 "$APPDIR/bin/mem-monitor" "$APPDIR/bin/reclaim-cache"
chmod 4755 "$APPDIR/node_modules/electron/dist/chrome-sandbox"
install -m 644 assets/icon.png "$ICONDIR/mem-monitor.png"

ln -s /opt/mem-monitor/bin/mem-monitor "$STAGE/usr/bin/mem-monitor"

cat >"$STAGE/usr/share/applications/mem-monitor.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=Memory Monitor
Name[zh_CN]=内存监控
Name[zh_TW]=記憶體監控
Comment=Memory pressure monitor in the top-right corner
Comment[zh_CN]=右上角内存压力监控
Comment[zh_TW]=右上角記憶體壓力監控
Exec=/usr/bin/mem-monitor
Icon=mem-monitor
Terminal=false
Categories=System;Monitor;
StartupNotify=false
EOF

INSTALLED_SIZE="$(du -sk "$APPDIR" | cut -f1)"
cat >"$STAGE/DEBIAN/control" <<EOF
Package: $PACKAGE
Version: $VERSION
Section: utils
Priority: optional
Architecture: $ARCH
Installed-Size: $INSTALLED_SIZE
Maintainer: Huabin1010 <Huabin1010@users.noreply.github.com>
Homepage: https://github.com/Huabin1010/mem-monitor
Depends: libgtk-3-0t64 | libgtk-3-0, libnss3, libasound2t64 | libasound2, libgbm1, libxkbcommon0, libatspi2.0-0t64 | libatspi2.0-0, libxtst6, libxss1, libdrm2, libsecret-1-0, xdg-utils
Description: always-on-top memory pressure monitor for Linux desktops
 Live memory usage, PSI pressure and the top memory consumers in a corner
 pill. Expanding the pill shows per-app rankings, a trend chart and system
 details. File cache can be reclaimed without closing any application.
EOF

cat >"$STAGE/DEBIAN/postinst" <<'EOF'
#!/bin/sh
set -e
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
exit 0
EOF

cat >"$STAGE/DEBIAN/postrm" <<'EOF'
#!/bin/sh
set -e
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
exit 0
EOF

chmod 755 "$STAGE/DEBIAN/postinst" "$STAGE/DEBIAN/postrm"

mkdir -p "$ROOT/dist"
dpkg-deb --build --root-owner-group "$STAGE" "$OUT" >/dev/null

echo "Built $OUT"
