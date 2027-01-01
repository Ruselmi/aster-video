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
- Di PC, FFmpeg dipasang terpisah dari sistem (build LGPL distro).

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
