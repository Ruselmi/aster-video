# AsterVideo

Editor video vertikal ala CapCut sebagai PWA Android (bukan tampilan OS),
dengan Bloodmotion sebagai mesin render.

## Bloodmotion: CLI atau GUI?

Bloodmotion resmi adalah **CLI saja** — tidak ada GUI/editor resmi.
README resminya: "Render HTML, CSS, SVG, canvas, WebGL and GSAP animations
to MP4 … from the command line. No Chrome, no Puppeteer, no GPU needed."
AsterVideo adalah GUI-nya: editor timeline di browser/PWA yang memanggil
`bloodmotion render` lewat backend lokal.

- Repo: github.com/bikinmotion/bloodmotion, lisensi Apache-2.0
- Versi dipakai: v0.5.0 Linux x86_64, checksum SHA-256 terverifikasi
  (`tools/SHA256SUMS`, hasil `OK`)
- Butuh FFmpeg sistem. `bloodmotion doctor` lolos di VM ini.

## Jalankan

```sh
./start-all.sh   # auto: backend + MCP AsterTTS + deteksi OpenCode/Capy + health check
# buka http://127.0.0.1:8799/
```

Linux kecil: unduh `astervideo_0.2.0_all.deb` (±640 KB) atau portable
`tar.zst` dari rilis `v0.2.0-linux`, pasang, jalankan `astervideo`.
Isinya hanya shell+backend; Bloodmotion/model diunduh resmi saat pertama
jalan, Node+FFmpeg dari sistem.

Di HP Android: buka alamat backend dari jaringan lokal yang sama
(backend saat ini bind 127.0.0.1; untuk akses LAN ubah bind dengan sadar —
endpoint render menjalankan HTML, jadi jangan dibuka ke internet),
lalu "Tambahkan ke layar utama" untuk memasang PWA. Shell PWA bekerja
offline; ekspor tetap butuh backend.

## Fitur

- **UI/UX Material 3 Expressive v2**: hierarki/spacing, mode terang/gelap
  (sidebar → Tampilan, tersimpan), dialog ekspor (resolusi + ringkasan
  transisi/CC/audio), empty state, skeleton loading, toast berikon,
  preview editor lebih besar, timeline scrub sentuh (seret playhead),
  target sentuh ≥44px, fokus keyboard terlihat, chip `aria-pressed`,
  animasi pegas hormat `prefers-reduced-motion`.

- **Chat Mode ala ChatGPT**: sidebar riwayat, saran prompt, composer membulat,
  streaming, banner **Download** menonjol di awal (OpenCode pertama), prompt →
  hasil generate dengan tombol **Export** / **Edit**,
  opsi video di bawah chat (rasio 9:16/16:9/1:1, durasi, gaya tema,
  transisi, template)
- **Editor Mode** ala CapCut: timeline track Video/Teks/Transisi/CC/
  Stiker/Audio, playhead, toolbar 8 alat
- **CC/subtitle**: caption otomatis dari teks/narasi, gaya Pop/Karaoke/
  Neon/Minimal, burn-in ke MP4 + file `.srt`
- **Transisi animasi**: fade, slide, zoom, whip pan, glitch, blur antar
  scene; animasi teks naik/zoom/geser/memantul/ketik; filter
  vivid/hangat/dingin/mono/retro; overlay vignette/grain/neon;
  kecepatan 0,5–2×; stiker SVG
- **Export 720p/1080p/2K/4K** nyata per rasio dengan progres render asli
- **Voice Gen**: narasi AsterTTS 3 mesin (Arbo/Tutur Nina-Omar/
  Supertonic) + API lokal `POST /api/voice`, `GET /api/voice/status`,
  `POST /api/captions`, `POST /api/chat`, `GET /api/ai/status`,
  `GET /api/downloads`
- **Mesin AI** dengan UI + status asli: generator lokal, OpenCode (MIT),
  Capy (unduh resmi, proprietari), Kilo, Puter.js, APIsFreeLLM,
  Gemma 3 270M, Wicara 56M; impor HTML/GSAP agent di editor
- **Download model** free-license: paket `.zip` berisi tar+zstd -19
  --long (terukur: Arbo 9,6 MB → 7,1 MB), bobot gated tidak dibundel
- **Alat FFmpeg lengkap**: potong/trim, gabung, kompres CRF, resolusi/fps/
  bitrate, ekstrak audio MP3, tambah musik, watermark teks, GIF, thumbnail,
  subtitle burn-in, normalisasi audio, kecepatan — endpoint nyata
  `POST /api/ffmpeg` + upload, progres asli (12 operasi teruji)
- PWA installable (manifest + service worker, offline shell),
  ikon SVG, animasi menghormati `prefers-reduced-motion`

## Bukti

- `examples/contoh-astervideo.mp4` — render asli 4 detik, 720×1280,
  H.264+AAC, 661.573 byte (ffprobe)
- `examples/contoh-cc-transisi-voice.mp4` — render asli 6 detik
  720×1280: transisi whip, CC karaoke burn-in, narasi Arbo;
  `examples/contoh-captions.srt` pasangannya. Render 1080×1920 yang
  sama terverifikasi ffprobe (6,000 dtk, 2.213.145 byte)
- `evidence/pwa-hp-chat.png`, `pwa-hp-editor.png`, `pwa-hp-download.png`,
  `pwa-hp-voice.png`, `pwa-hp-ai.png` — 360×806
- `evidence/frame-cc-transisi-*.png`, `frame-transisi-whip.png` —
  frame hasil render (CC + scene 2 + tengah transisi)
- `evidence/frame-contoh-2s.png` — frame detik ke-2 hasil render
- `evidence/pwa-hp-beranda.png`, `evidence/pwa-hp-editor.png` — 360×806
- `evidence/pwa-desktop-editor.png` — 1280×800

## Batas jujur

- Render di HP Android asli **belum teruji**. Bloodmotion tersedia untuk
  Linux/Windows/macOS; di Android render berjalan lewat backend di
  komputer lain, atau Termux yang belum dibuktikan.
- Prompt AI adalah generator template lokal (JSON timeline), bukan model
  cloud. Mesin AI eksternal dipilih di UI; CLI/API-nya belum dieksekusi
  backend — untuk video HTML/GSAP penuh, agent menulis kodenya lalu
  diimpor di editor.
- Voice Gen butuh AsterTTS terpasang di samping AsterVideo
  (`../aster-tts` atau `ASTER_TTS_DIR`) beserta modelnya.
- Bloodmotion bukan sandbox: hanya render HTML yang dipercaya.
- Audio hanya nada buatan FFmpeg; tidak ada lagu berhak cipta.
- Klip video/foto dari galeri belum didukung; track media saat ini
  adalah latar tema + teks + stiker.

## Lisensi

Kode AsterVideo: **LGPL-3.0-or-later** (`LICENSE`). Bloodmotion
Apache-2.0 dan FFmpeg LGPL tidak dibundel — unduh/pasang resmi
terpisah. Rincian: `LICENSES.md`.

## APK Android

APK arm64-v8a, armeabi-v7a (32-bit), dan universal ada di rilis `v0.1.0-apk` (debug/test-signed, LGPL-3.0). UI/editor/CC jalan lokal di WebView; render/voice/FFmpeg jalan di backend PC:
di PC jalankan `HOST=0.0.0.0 ./start-all.sh` (LAN tepercaya saja, backend
tanpa auth), lalu di APK tab Download isi **Alamat backend**
`http://<IP-LAN-PC>:8799` → Simpan & cek. Backend Rust/Node mengirim CORS
agar WebView `file://` boleh memanggil API lintas origin.

## PWA + Material 3 Expressive + Backend Rust

- **PWA penuh**: manifest lengkap (ikon maskable 192/512, screenshot,
  shortcut Chat/Editor/Download/Voice, `display: standalone`), service
  worker network-first dengan shell offline, prompt pasang di tab Download
  (dan ikon pasang di Chat bila browser menawarkannya).
- **Material 3 Expressive**: warna dinamis 4 seed (Ungu/Koral/Laut/Senja,
  tersimpan), bentuk membulat besar, tipografi ekspresif, FAB "Buat video",
  chip, navigation bar, card tonal, animasi pegas yang hormat
  `prefers-reduced-motion` — di Chat/Editor/Download/FFmpeg/Voice.
- **Backend Rust** (`backend-rust/`, std + serde_json saja): seluruh API
  yang sama tanpa Node wajib — health, chat, captions/CC+SRT, render
  Bloodmotion, 12 alat FFmpeg, Voice Gen (python helper AsterTTS sebagai
  proses), download pack .zip+zstd, status AI, file statis PWA.
  `./start-all.sh` memakai binary Rust bila ada, membangunnya bila ada
  cargo, dan hanya jatuh ke backend Node (`server/server.mjs`) bila
  keduanya tidak ada. Binary Linux x86_64 di rilis `v0.2.0-rust`.
  Jujur: Voice Gen tetap memanggil python AsterTTS (model ONNX), dan
  MCP AsterTTS adalah server stdio python untuk agent — keduanya proses
  terpisah, bukan di dalam binary Rust.
