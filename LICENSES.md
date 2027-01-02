# Lisensi & Atribusi

## Kode AsterVideo
LGPL-3.0-or-later — teks di `LICENSE` (LGPL-3.0) dan `COPYING.GPL-3.0`
(GPL-3.0 yang dirujuk LGPL). Boleh dipakai komersial; turunan kode ini
tetap terbuka dan pengguna boleh mengganti library LGPL.

## Bloodmotion (mesin render, TIDAK dibundel)
- © pembuat Bloodmotion, lisensi **Apache-2.0**.
- Repo resmi: https://github.com/bikinmotion/bloodmotion
- Binary + font bawaannya tidak ikut repo ini. Unduh resmi versi
  ter-pin v0.5.0 lewat `./unduh-bloodmotion.sh`, yang memverifikasi
  SHA-256 terhadap checksum resmi sebelum ekstrak ke `tools/bloodmotion/`
  (ter-gitignore). Lisensi font di dalam paket Bloodmotion sendiri
  (`licences/` di paketnya).

## FFmpeg (dibundel di APK sebagai program terpisah)
- APK membundel FFmpeg 7.1.1 yang dibangun sendiri di CI dari sumber
  resmi ffmpeg.org, konfigurasi **LGPL**: tanpa `--enable-gpl` dan
  tanpa `--enable-nonfree` (libx264/libmp3lame tidak ikut; encoder
  video mpeg4 + audio aac bawaan FFmpeg). CI memeriksa
  `CONFIG_GPL`/`CONFIG_NONFREE` tidak aktif.
- FFmpeg adalah program terpisah (`libffmpeg.so`/`libffprobe.so` di
  jniLibs, diekstrak Android) yang dipanggil backend sebagai proses,
  bukan ditaut ke kode AsterVideo; pengguna dapat menggantinya.
- FreeType 2.13.3 untuk drawtext/CC: lisensi FreeType License (FTL).
- Di PC, FFmpeg dipasang terpisah dari sistem (build LGPL distro). Di
  Windows, tombol **Opsi unduh FFmpeg** (LGPL) mengunduh build resmi
  BtbN/FFmpeg-Builds (tanpa GPL/nonfree) ke `tools/bin/` dengan verifikasi
  SHA-256 dari digest rilis GitHub — tidak dibundel di repo.

## Installer resmi dijalankan di terminal (bukan unduh binary sendiri)
- **OpenCode** (MIT), **Kilo** (MIT), **Capy** (proprietari),
  **Bloodmotion** (Apache-2.0), **Gemma** (Ollama, Gemma Terms), dan
  **Wicara** (Ollama) dipasang dengan menjalankan **installer resmi**
  masing-masing di shell/terminal perangkat atas klik pengguna
  (`curl … | bash`, `npm install -g @kilocode/cli`, `./unduh-bloodmotion.sh`,
  `ollama pull`). Backend tidak menyalin/membundel binary sendiri; lisensi,
  checksum, dan ketentuan masing-masing tetap dari sumber resminya dan
  output installer ditampilkan apa adanya.
- **FFmpeg**: di Linux/Alpine/Termux lewat package manager resmi
  (`apk add ffmpeg`, `apt-get install -y ffmpeg`, `pkg install -y`); di
  Windows (opsional) build LGPL resmi BtbN/FFmpeg-Builds ke `tools/bin/`
  dengan verifikasi SHA-256 bila digest rilis tersedia.
- **Model TTS AsterTTS** (Arbo Apache-2.0, Tutur Apache-2.0, Supertonic
  OpenRAIL-M) tetap murni opsi unduh dari sumber resmi (tautan di tab
  Download / `./unduh-model.sh` AsterTTS); tidak diunduh otomatis.
- Saat skill AsterTTS/CodeMotion disalin ke folder config OpenCode/Kilo/
  Capy (`~/.config/<app>/skills/`), salinan `LICENSE` (LGPL-3.0) dan
  `LICENSES.md` (atribusi pihak ketiga) ikut disalin ke tiap folder skill.

## Lainnya
- Tidak ada lagu/aset berhak cipta pihak ketiga di repo ini; audio
  contoh adalah nada buatan FFmpeg, gambar bukti hasil render sendiri.
- HTML/GSAP yang diimpor pengguna adalah tanggung jawab pengguna;
  Bloodmotion bukan sandbox, hanya render HTML tepercaya.

## AsterTTS / Voice Gen (tidak dibundel)
- Arbo Nano Sam v3 Plus + Tutur Nina/Omar: bobot **Apache-2.0** © ARBO-TEAM,
  kode MIT. Supertonic 3: bobot **OpenRAIL-M** © Supertone Inc.
- AsterVideo hanya memanggil AsterTTS lokal (repo terpisah
  github.com/Ruselmi/aster-tts, `ASTER_TTS_DIR`); bobot model tidak ikut
  repo ini. Paket download .zip dibuat backend dari model milik pengguna
  sendiri di mesinnya, lengkap dengan `LICENSE-MODEL.txt`.

## Mesin AI / model teks (tidak dibundel)
- OpenCode & Kilo: MIT. Capy: proprietari, hanya tautan unduh resmi.
  Puter.js: User-Pays. APIsFreeLLM: syarat penyedia, endpoint anonim.
- Gemma 3 270M: **Gemma Terms of Use** © Google (bukan Apache), gated,
  bobot tidak dibundel. Wicara 56M: Apache-2.0, unduh dari sumber resmi.
