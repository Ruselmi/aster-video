# Aster TTS — MCP Server (3 mesin)

TTS lokal untuk agent dengan **3 mesin** + 1 cadangan online berlabel:

| Mesin | Kapan dipakai | Model | Ukuran | Bahasa/suara | Lisensi |
|---|---|---|---|---|---|
| **arbo** (default, ultra ringan utama) | HP/perangkat lemah, teks Indonesia/Inggris, butuh tercepat | Arbo Nano Sam v3 Plus, 4,64M param, ONNX INT8 di `model-arbo/`, G2P `vendor/arbo`, 24 kHz | file ONNX 5.261.101 B (5,26 MB) + tokenizer 2,2 KB; cold di HP ±2,79 MB | bilingual `id`/`en`, 1 suara `default` | Apache-2.0/MIT (G2P vendor MIT) |
| **tutur** | Suara wanita/pria id/en VITS | ArboTTS Nina v3.0/Omar v3.1, 23,66M param/suara, VITS Piper 22,05 kHz di `model-tutur/`, G2P `vendor/arbo` | INT8 lokal 19,3 MB/suara (FP32 resmi 60,57 MB/suara) | bilingual `id`/`en`, suara `nina`/`omar` | Apache-2.0/MIT |
| **supertonic** (Plus) | Bahasa selain id/en, butuh pilihan suara/emosi, kualitas lebih | Supertonic 3 INT8 via sherpa-onnx di `model/`, 44,1 kHz | ±139 MiB (138,3 MiB file model terukur) | 31 bahasa termasuk `id`, preset F1–F5/M1–M5, tag emosi `<laugh>` `<breath>` `<sigh>` | kode MIT, **bobot OpenRAIL-M © Supertone Inc** |
| edge (cadangan) | **Hanya** bila model lokal belum ada | edge-tts online, tanpa API key | 0 (online) | `id-ID-GadisNeural`/`id-ID-ArdiNeural` | ketentuan layanan Microsoft |

Pilih **Arbo** untuk pemakaian harian id/en di HP/laptop ringan: paling
kecil (cold ±2,79 MB) dan tercepat. Pilih **Tutur** untuk suara
wanita/pria id/en (Nina/Omar). Pilih **Supertonic** bila butuh 31
bahasa, preset suara F1–F5/M1–M5, atau tag emosi, dan perangkat sanggup
model 139 MiB.

`engine=auto`: arbo (id/en) → supertonic, hanya yang modelnya ada.
**edge hanya dipakai bila model lokal belum ada** (atau diminta eksplisit
`engine=edge` di `tts_speak`/`tts_export`), dan hasilnya selalu dilabeli
`engine_used="edge"` + `fallback_from`/`fallback_label`. Mesin eksplisit
yang modelnya belum ada = error jujur, tanpa fallback diam-diam.

Server MCP stdio murni stdlib Python (JSON-RPC 2.0, protokol 2024-11-05) —
tanpa paket `mcp`.

## Struktur

```
aster-tts/
├── model-arbo/     # arbo_nano_sam_plus_int8.onnx + tokenizer.json
├── model-tutur/    # Nina/Omar FP32 + INT8 lokal + SHA256SUMS.txt
├── vendor/arbo/    # G2P Python MIT (arbotts.frontend.arbo_g2p)
├── model/          # Supertonic 3 INT8 sherpa-onnx (~139 MiB) — jangan diubah
├── output/         # hasil sintesis .wav/.mp3
├── state.json      # persisten: engine, voice per mesin, lang, speed
├── .venv/          # sherpa-onnx + edge-tts + onnxruntime + numpy
└── mcp/
    ├── engine.py   # kelas AsterTTS 3 mesin (lazy-load, fallback berlabel)
    ├── server.py   # MCP stdio server, 6 tools
    └── requirements.txt
```

State lama yang menyebut mesin tak dikenal dimigrasi aman: engine jatuh
ke **arbo** dan voice mesin tak dikenal dibuang pada penyimpanan berikut.

## Pasang

```bash
cd ~/workspace/aster-tts
python3 -m venv .venv
.venv/bin/pip install -r mcp/requirements.txt   # sherpa-onnx, edge-tts, onnxruntime, numpy
# opsional: ffmpeg (export MP3) + ffplay (putar suara)
```

Uji manual:

```bash
printf '%s\n%s\n' \
 '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' \
 '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
 | .venv/bin/python mcp/server.py
```

## Konfigurasi agent (Capy / OpenCode / Kilo)

Semua memakai format `mcpServers` yang sama; sesuaikan path absolutnya.
Gunakan python dari `.venv` agar sherpa-onnx/onnxruntime ketemu.

```json
{
  "mcpServers": {
    "aster-tts": {
      "command": "/home/USER/workspace/aster-tts/.venv/bin/python",
      "args": ["/home/USER/workspace/aster-tts/mcp/server.py"],
      "env": { "https_proxy": "http://127.0.0.1:7890" }
    }
  }
}
```

- **Capy / OpenCode**: taruh di file config MCP masing-masing
  (`opencode.json` memakai kunci `"mcp"` dengan `"type": "local"` +
  `"command": [python, server.py]`; isinya setara contoh di atas).
- **Kilo Code**: Settings → MCP Servers → tambah server stdio dengan
  command/args yang sama, atau edit `mcp_settings.json` dengan blok di atas.
- `env.https_proxy` hanya perlu bila edge-tts harus lewat proxy; ketiga
  mesin lokal full offline dan tidak butuh jaringan.

## Tools (6)

| Tool | Parameter | Keterangan |
|---|---|---|
| `tts_speak` | `text`*, `voice?`, `lang?`, `speed?`, `steps?` (supertonic), `engine?` arbo/tutur/supertonic/auto/edge, `play` (default true) | Sintesis + putar non-blocking (ffplay/aplay/paplay/afplay bila ada). Kembali path, durasi, ukuran, `gen_time_s`, `rtf`, engine yang benar-benar dipakai. |
| `tts_list_voices` | — | Suara per mesin (arbo `default` id/en; tutur nina/omar; supertonic F1–F5/M1–M5 sid asumsi urutan; edge cadangan). |
| `tts_set_voice` | `voice?`, `engine?` (pemilik voice), `lang?`, `speed?` | Simpan persisten ke `state.json`. nina/omar → tutur, F1–F5/M1–M5 → supertonic, `default` → arbo. |
| `tts_set_engine` | `engine`* arbo/tutur/supertonic/auto | Ganti mesin aktif persisten. Default awal: **arbo**. |
| `tts_export` | `text`*, `format` wav/mp3, `path?`, + parameter suara | Sintesis ke file tujuan; MP3 via ffmpeg. |
| `tts_status` | — | 3 mesin: model ada/ukuran, mesin aktif, voice per mesin, state, ffmpeg/edge tersedia. |

Catatan parameter:

- `voice`: arbo `default`; tutur `nina`/`omar` (menentukan mesin tutur
  bila engine arbo/auto); supertonic F1–F5/M1–M5 (sid 0–4/5–9 asumsi
  urutan). Voice lain ditolak sebagai tidak dikenal.
- `speed`: 1.0 normal. Arbo meneruskannya ke input `speed` ONNX; edge
  menerjemahkannya ke rate persen.
- `lang`: arbo/tutur hanya `id`/`en` (selain itu error jujur, pakai
  supertonic); supertonic mendeteksi bahasa dari teks; edge memilih
  suara dari `lang`.
- Tag emosi hanya supertonic; di mesin lain tag dibuang dari teks.

## Catatan HP

Arbo memang mesin kelas HP (model 5,26 MB, cold ±2,79 MB): server ini bisa
jalan di laptop, atau di Termux HP bila Python + onnxruntime tersedia di
sana. Supertonic (139 MiB) masih masuk akal di HP/laptop ringan. Agent
(Capy/OpenCode/Kilo) mengatur lewat tools: `tts_set_engine` untuk pindah
mesin, `tts_speak` untuk bicara, `tts_export` untuk file yang dikirim ke HP.

## Lisensi

- **Arbo**: Apache-2.0/MIT (model + G2P vendor MIT di `vendor/arbo`).
- **Tutur Nina/Omar**: bobot Apache-2.0, kode MIT © ARBO-TEAM.
- **Supertonic**: kode MIT; **bobot OpenRAIL-M © Supertone Inc** — patuhi
  batasan OpenRAIL-M (termasuk larangan peniruan suara orang lain tanpa
  izin) dan sertakan atribusi ke Supertone Inc. Repo upstream diarsipkan
  September 2026.
- edge-tts memakai layanan Microsoft Edge TTS online; patuhi ketentuan
  layanan Microsoft.
