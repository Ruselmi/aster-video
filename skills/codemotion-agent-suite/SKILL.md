# CodeMotion-Agent-Suite
Skill master AI coding agent membuat motion video otomatis dari kode, hemat token, tanpa AI video generator. Engine utama **Bloodmotion** (bukan Blotmotion): render HTML/CSS/SVG/canvas/WebGL/GSAP ke MP4 tanpa Chrome, FFmpeg untuk encoding. Remotion cadangan React bila Bloodmotion mentok.

## Prinsip hemat token (wajib)
1. **Selective loading**: baca master ini saja dulu. Router memilih 3-6 sub-skill relevan; JANGAN muat 12 sekaligus.
2. **JSON Timeline dulu**: AI menghasilkan data scene/durasi/posisi/keyframe (schema/timeline.schema.json), bukan menulis ulang engine.
3. **Persistent component library**: pakai preset di presets/ apa adanya; hanya tulis kode baru bila preset tidak ada, lalu simpan sebagai preset baru.
4. **Incremental editing**: ubah komponen/scene bermasalah saja, jangan regenerasi proyek.
5. **Render-based review**: render draft 480p/15fps, periksa frame kunci, revisi terarah, baru render final.

## Router (brief -> skill)
| Tugas | Muat skill |
|---|---|
| Video baru dari nol | architect, timeline-json, bloodmotion-engine, director |
| Teks/lyric/intro logo | typography, motion, lighting-color |
| Produk 3D terasa | director, lighting-color, physics-particle, bloodmotion-engine |
| Explainer/diagram | architect, timeline-json, motion, typography |
| Lambat/berat render | render-optimizer, ffmpeg |
| Hasil glitch/jelek | frame-debugger, motion |
| React/complex UI | remotion, timeline-json, ffmpeg |
| Hemat token ekstrem | token-optimizer + 2 skill tugas |

Batas: maks 6 skill/tugas. Skill di skills/<nama>.md.

## Alur
Brief -> JSON timeline valid -> pilih preset -> generate scene code dari preset -> draft render -> review frame (frame-debugger) -> incremental fix -> final render FFmpeg -> lapor: durasi, resolusi, fps, ukuran file, waktu render terukur.

## Hasil tidak pasaran (ceklist wajib)
Kamera sungguhan (dolly/orbit/parallax berlapis/DOF), cahaya+ bayangan+refleksi bergerak, material (kaca/logam/neon), fisika (pegas/inersia/partikel bereaksi), tipografi masuk ruang 3D, color grading+grain+vignette, audio sync whoosh/impact/beat. Hindari: flat, easing sama semua, tanpa bayangan.

## Token budget
Lihat skills/token-optimizer.md. Target: brief->JSON <800 token output; per scene baru <400; revisi <200/scene.
