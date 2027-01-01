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
./unduh-bloodmotion.sh   # Bloodmotion resmi v0.5.0 + verifikasi SHA-256 (tidak dibundel)
# pasang FFmpeg sistem terpisah, mis. sudo apt install ffmpeg
node server/server.mjs
# buka http://127.0.0.1:8799/
```

Di HP Android: buka alamat backend dari jaringan lokal yang sama
(backend saat ini bind 127.0.0.1; untuk akses LAN ubah bind dengan sadar —
endpoint render menjalankan HTML, jadi jangan dibuka ke internet),
lalu "Tambahkan ke layar utama" untuk memasang PWA. Shell PWA bekerja
offline; ekspor tetap butuh backend.

## Fitur

- Beranda proyek, 4 template, buat video dari prompt (generator template
  lokal — bukan AI cloud)
- Editor timeline: preview 9:16, track Video/Teks/Stiker/Audio, playhead
  bisa digeser, play/pause, toolbar Teks/Stiker/Efek/Audio/AI/Ekspor
- Panel AI: impor HTML/GSAP buatan agent (Capy/OpenCode/Kilo) untuk
  dirender apa adanya
- Ekspor MP4 720×1280 dengan progres render asli dari Bloodmotion,
  nada latar dibuat FFmpeg, hasil bisa diputar + diunduh
- PWA installable (manifest + service worker, offline shell),
  ikon SVG, animasi menghormati `prefers-reduced-motion`

## Bukti

- `examples/contoh-astervideo.mp4` — render asli 4 detik, 720×1280,
  H.264+AAC, 661.573 byte (ffprobe)
- `evidence/frame-contoh-2s.png` — frame detik ke-2 hasil render
- `evidence/pwa-hp-beranda.png`, `evidence/pwa-hp-editor.png` — 360×806
- `evidence/pwa-desktop-editor.png` — 1280×800

## Batas jujur

- Render di HP Android asli **belum teruji**. Bloodmotion tersedia untuk
  Linux/Windows/macOS; di Android render berjalan lewat backend di
  komputer lain, atau Termux yang belum dibuktikan.
- Prompt AI adalah generator template lokal, bukan model AI. Untuk video
  HTML/GSAP penuh, agent menulis kodenya lalu diimpor.
- Bloodmotion bukan sandbox: hanya render HTML yang dipercaya.
- Audio hanya nada buatan FFmpeg; tidak ada lagu berhak cipta.
- Klip video/foto dari galeri belum didukung; track media saat ini
  adalah latar tema + teks + stiker.

## Lisensi

Kode AsterVideo: **LGPL-3.0-or-later** (`LICENSE`). Bloodmotion
Apache-2.0 dan FFmpeg LGPL tidak dibundel — unduh/pasang resmi
terpisah. Rincian: `LICENSES.md`.
