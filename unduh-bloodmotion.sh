#!/bin/sh
# Unduh Bloodmotion resmi v0.5.0 (Apache-2.0) + verifikasi SHA-256 resmi.
# Binary/font TIDAK dibundel di repo AsterVideo.
set -eu
cd "$(dirname "$0")"
VER=0.5.0
OS=$(uname -s); ARCH=$(uname -m)
case "$OS-$ARCH" in
  Linux-x86_64)  FILE=bloodmotion-$VER-linux-x86_64.tar.gz;  SHA=1089797b9d43df5fc242bb8ad3edf863209f16d5238208325377248e1626b206 ;;
  Linux-aarch64) FILE=bloodmotion-$VER-linux-arm64.tar.gz;   SHA=a422944e7c72cf60c61e78f0c7e318bc41b6d5dfcf22724cc1668d536788a8d0 ;;
  Darwin-arm64)  FILE=bloodmotion-$VER-macos-arm64.tar.gz;   SHA=1d1abf40f1056cdce9d413f9d39bedf86c0adf9c387e4d93b3314d3caa5c393b ;;
  *) echo "Platform $OS-$ARCH: unduh manual dari https://github.com/bikinmotion/bloodmotion/releases/tag/v$VER (Windows: bloodmotion-$VER-windows-x86_64.zip)"; exit 1 ;;
esac
mkdir -p tools
echo "Unduh $FILE dari rilis resmi bikinmotion/bloodmotion v$VER ..."
curl -fL -o "tools/$FILE.part" "https://github.com/bikinmotion/bloodmotion/releases/download/v$VER/$FILE"
echo "$SHA  tools/$FILE.part" | sha256sum -c -
mv "tools/$FILE.part" "tools/$FILE"
rm -rf tools/bloodmotion
mkdir -p tools/bloodmotion
tar xzf "tools/$FILE" -C tools/bloodmotion
chmod +x tools/bloodmotion/bloodmotion/bloodmotion 2>/dev/null || true
echo "OK: tools/bloodmotion/ siap. Butuh FFmpeg sistem terpisah (LGPL): mis. sudo apt install ffmpeg"
tools/bloodmotion/bloodmotion/bloodmotion --version || true
