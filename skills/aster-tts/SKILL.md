---
name: aster-tts
description: TTS Aster 3 mesin lokal via MCP — Arbo (default ultra ringan/HP, id/en, tercepat, cold ±2,79 MB), Tutur Nina/Omar v3 (VITS id/en 22,05 kHz, wanita/pria, INT8 19,3 MB/suara), Supertonic Plus (31 bahasa, preset F1-F5/M1-M5, tag emosi, 139 MiB); edge-tts hanya cadangan online berlabel bila model belum ada. Pakai saat user minta dibacakan teks, suara agent, export audio wav/mp3, atau ganti mesin/suara.
---

# Aster TTS (3 mesin)

MCP server lokal `~/workspace/aster-tts/mcp/server.py` (stdio). Bila tools
`tts_*` belum terdaftar, daftarkan sesuai `mcp/README.md`
(command = `.venv/bin/python mcp/server.py`; Capy/OpenCode/Kilo memakai
blok `mcpServers` yang sama).

## Pilih mesin (`tts_set_engine`)

| Mesin | Kapan | Sifat |
|---|---|---|
| **Arbo** (`arbo`, default, ultra ringan utama) | HP/perangkat lemah, teks Indonesia/Inggris, butuh tercepat | Arbo Nano Sam v3 Plus, 4,64M, ONNX INT8 `model-arbo/` 5,26 MB (cold HP ±2,79 MB), G2P `vendor/arbo`, 24 kHz, bilingual id/en, 1 suara `default` |
| **Tutur** (`tutur`) | Suara wanita/pria id/en | ArboTTS Nina v3.0/Omar v3.1 VITS 22,05 kHz, INT8 lokal 19,3 MB/suara (FP32 60,57 MB/suara), `model-tutur/`, suara `nina`/`omar` (voice ini otomatis memilih tutur) |
| **Supertonic** (`supertonic`, Plus) | Bahasa selain id/en, butuh preset suara/emosi | Supertonic 3 INT8 ±139 MiB sherpa-onnx (`model/`), 31 bahasa termasuk id, F1–F5/M1–M5, 44,1 kHz, tag `<laugh>` `<breath>` `<sigh>` |
| `auto` | Tidak peduli mesin | arbo (id/en) → supertonic; edge online **hanya** bila model lokal belum ada, hasil dilabeli fallback |

Mesin eksplisit yang modelnya belum ada = error jujur, bukan fallback
diam-diam. Laporkan `engine_used` apa adanya; hasil `edge` selalu sebut
sebagai cadangan online.

## Parameter

- `voice`: arbo `default`; tutur `nina`/`omar`; supertonic `F1`–`F5`/`M1`–`M5`
  (sid 0–4/5–9 asumsi urutan).
- `lang`: default `id`; arbo/tutur hanya `id`/`en` (selain itu pakai supertonic).
- `speed`: 1.0 normal. `steps`: difusi supertonic (5 cepat, 10 halus).
- Tag emosi hanya supertonic: `Halo <laugh> senang sekali!`

## Tools MCP (6)

- `tts_speak(text, voice?, lang?, speed?, steps?, engine?, play?)`
  — sintesis + putar bila player ada; kembali path/durasi/gen_time/engine.
- `tts_list_voices()` — suara per mesin. `tts_status()` — model/ukuran/
  mesin aktif; cek ini dulu bila sintesis gagal.
- `tts_set_engine(engine)` — arbo/tutur/supertonic/auto, persisten.
- `tts_set_voice(voice?, engine?, lang?, speed?)` — persisten ke
  `state.json` (voice per mesin); untuk sekali bicara cukup parameter
  `tts_speak`.
- `tts_export(text, format=wav|mp3, path?, ...)` — file untuk kirim ke
  HP/chat (MP3 via ffmpeg).

## Lisensi

Arbo + Tutur Nina/Omar Apache-2.0/MIT (G2P vendor MIT). Supertonic kode MIT, **bobot
OpenRAIL-M © Supertone Inc** (atribusi + batasan, termasuk larangan
meniru suara tanpa izin). edge-tts tunduk ketentuan Microsoft.
