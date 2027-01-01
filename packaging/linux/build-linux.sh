#!/usr/bin/env bash
# Build installer kecil Linux AsterVideo: .deb + portable tar.zst.
# Isi hanya shell PWA + backend + skrip (ramping). Bloodmotion/model/FFmpeg
# TIDAK dibundel: diunduh/dipasang resmi saat pertama jalan.
set -euo pipefail
cd "$(dirname "$0")/../.."
VERSION="${VERSION:-0.2.0}"
OUT="dist-linux"; rm -rf "$OUT"; mkdir -p "$OUT/stage/usr/lib/astervideo" "$OUT/stage/usr/bin" \
  "$OUT/stage/usr/share/applications" "$OUT/stage/usr/share/icons/hicolor/512x512/apps" "$OUT/stage/DEBIAN"
APP="$OUT/stage/usr/lib/astervideo"
cp -r public server "$APP/"
# Backend Rust dibundel bila sudah dibangun CI (tanpa Node wajib);
# server Node tetap fallback.
if [ -x backend-rust/target/release/astervideo-backend ]; then
  mkdir -p "$APP/backend-rust/target/release"
  cp backend-rust/target/release/astervideo-backend "$APP/backend-rust/target/release/"
  echo "backend Rust ikut installer: $(stat -c%s "$APP/backend-rust/target/release/astervideo-backend") byte"
else
  echo "PERINGATAN: binary Rust belum ada, installer fallback Node"
fi
cp package.json README.md LICENSE LICENSES.md unduh-bloodmotion.sh start-all.sh "$APP/"
mkdir -p "$APP/tools" "$APP/examples"
cp tools/SHA256SUMS "$APP/tools/" 2>/dev/null || true
cp examples/contoh-astervideo.mp4 "$APP/examples/" 2>/dev/null || true
cp public/icons/icon-512.png "$OUT/stage/usr/share/icons/hicolor/512x512/apps/astervideo.png"

cat > "$OUT/stage/usr/bin/astervideo" <<'LAUNCH'
#!/usr/bin/env bash
# Launcher AsterVideo: salin app ke data pengguna (writable), unduh
# Bloodmotion resmi saat pertama jalan, lalu start-all.
set -u
SRC=/usr/lib/astervideo
[ -d "$SRC" ] || SRC="$(cd "$(dirname "$0")/../lib/astervideo" && pwd)"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}/astervideo"
mkdir -p "$DATA"
if [ ! -f "$DATA/public/app.js" ] || [ "$SRC/public/app.js" -nt "$DATA/public/app.js" ]; then
  cp -r "$SRC"/. "$DATA"/
fi
cd "$DATA"
if [ ! -x backend-rust/target/release/astervideo-backend ] && ! command -v node >/dev/null 2>&1; then
  echo "Backend Rust tidak ada dan Node.js belum terpasang: sudo apt install nodejs ffmpeg"; exit 1
fi
exec ./start-all.sh
LAUNCH
chmod +x "$OUT/stage/usr/bin/astervideo" "$APP/start-all.sh" "$APP/unduh-bloodmotion.sh"

cat > "$OUT/stage/usr/share/applications/astervideo.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=AsterVideo
Comment=Chat AI + editor video, CC, transisi, Voice Gen, alat FFmpeg
Exec=astervideo
Icon=astervideo
Terminal=true
Categories=AudioVideo;Video;Graphics;
DESK

SIZE_KB=$(du -sk "$OUT/stage/usr" | cut -f1)
# Binary Rust x86_64 terbundel -> arsitektur amd64 jujur; tanpa binary = all (Node).
ARCH=all; [ -x "$APP/backend-rust/target/release/astervideo-backend" ] && ARCH=amd64
cat > "$OUT/stage/DEBIAN/control" <<CTRL
Package: astervideo
Version: $VERSION
Section: video
Priority: optional
Architecture: $ARCH
Depends: ffmpeg, curl, zstd, zip, tar
Recommends: nodejs (>= 18)
Installed-Size: $SIZE_KB
Maintainer: Ruselmi
Description: AsterVideo — chat AI + editor video ala CapCut
 PWA + backend lokal, render Bloodmotion (diunduh resmi saat pertama
 jalan), Voice Gen AsterTTS, alat FFmpeg lengkap. LGPL-3.0.
CTRL

chmod 0755 "$OUT/stage/DEBIAN"; chmod g-s "$OUT/stage/DEBIAN"
dpkg-deb --build --root-owner-group "$OUT/stage" "$OUT/astervideo_${VERSION}_all.deb" >/dev/null
tar -cf - -C "$OUT/stage" usr | zstd -19 --long=27 -q -o "$OUT/astervideo-${VERSION}-linux-portable.tar.zst" -f
rm -rf "$OUT/stage"
(cd "$OUT" && sha256sum * > SHA256SUMS.txt)
ls -l "$OUT"
