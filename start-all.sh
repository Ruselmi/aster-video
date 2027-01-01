#!/usr/bin/env bash
# AsterVideo auto-start: backend + MCP AsterTTS + deteksi OpenCode/Capy.
# Satu perintah: ./start-all.sh   (Ctrl+C berhenti semua)
set -u
cd "$(dirname "$0")"
PORT="${PORT:-8799}"
TTS_DIR="${ASTER_TTS_DIR:-../aster-tts}"

echo "== AsterVideo auto-start =="
for tool in ffmpeg; do
  if command -v "$tool" >/dev/null 2>&1; then echo "✓ $tool: $(command -v "$tool")"
  else echo "✗ $tool belum terpasang — lihat tab Download di app"; fi
done
if command -v opencode >/dev/null 2>&1; then echo "✓ OpenCode: $(command -v opencode)"
else echo "○ OpenCode belum ada — unduh: https://opencode.ai (curl -fsSL https://opencode.ai/install | bash)"; fi
if command -v capy >/dev/null 2>&1 || command -v dock >/dev/null 2>&1; then echo "✓ Capy/Dock terdeteksi"
else echo "○ Capy belum ada — unduh resmi: https://capy.ai"; fi
if [ -x tools/bloodmotion/bloodmotion/bloodmotion ] || command -v bloodmotion >/dev/null 2>&1; then
  echo "✓ Bloodmotion siap"
else
  echo "○ Bloodmotion belum ada — mengunduh resmi + verifikasi SHA-256…"
  ./unduh-bloodmotion.sh || echo "✗ Unduh Bloodmotion gagal, editor tetap jalan tanpa ekspor"
fi

# MCP AsterTTS adalah server stdio untuk agent (OpenCode/Capy), bukan daemon:
# uji hidup sekali, lalu cetak konfigurasi siap tempel.
if [ -f "$TTS_DIR/mcp/server.py" ]; then
  PY="$TTS_DIR/.venv/bin/python3"; [ -x "$PY" ] || PY=python3
  if printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}\n' \
       | timeout 20 "$PY" "$TTS_DIR/mcp/server.py" 2>/dev/null | grep -q '"result"'; then
    echo "✓ MCP AsterTTS hidup (stdio). Konfigurasi agent:"
    echo "  {\"mcpServers\":{\"aster-tts\":{\"command\":\"$PY\",\"args\":[\"$(cd "$TTS_DIR" && pwd)/mcp/server.py\"]}}}"
  else
    echo "✗ MCP AsterTTS tidak menjawab initialize — cek $TTS_DIR"
  fi
else
  echo "○ AsterTTS tidak ditemukan di $TTS_DIR (set ASTER_TTS_DIR) — Voice Gen nonaktif"
fi

echo "→ Backend AsterVideo di http://127.0.0.1:$PORT/"
if [ -x backend-rust/target/release/astervideo-backend ]; then
  echo "✓ Backend Rust (tanpa Node)"
  PORT="$PORT" ASTER_TTS_DIR="$TTS_DIR" ./backend-rust/target/release/astervideo-backend &
elif command -v cargo >/dev/null 2>&1 || [ -x "$HOME/.cargo/bin/cargo" ]; then
  echo "○ Membangun backend Rust sekali…"
  (cd backend-rust && PATH="$HOME/.cargo/bin:$PATH" cargo build --release) \
    && PORT="$PORT" ASTER_TTS_DIR="$TTS_DIR" ./backend-rust/target/release/astervideo-backend &
else
  echo "○ Cargo tidak ada — fallback backend Node"
  PORT="$PORT" ASTER_TTS_DIR="$TTS_DIR" node server/server.mjs &
fi
BACKEND=$!
trap 'kill $BACKEND 2>/dev/null; exit 0' INT TERM
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
    echo "✓ Health OK: http://127.0.0.1:$PORT/  (Chat · Editor · Download · Voice · FFmpeg)"
    break
  fi
  sleep 0.5
  [ "$i" = 30 ] && echo "✗ Backend belum sehat setelah 15 detik"
done
wait $BACKEND
