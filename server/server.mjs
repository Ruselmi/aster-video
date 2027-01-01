// AsterVideo backend lokal: PWA + render Bloodmotion + Voice Gen + CC.
// Bind 127.0.0.1 saja. Bloodmotion bukan sandbox: hanya render HTML tepercaya.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(ROOT, 'public');
const RENDERS = path.join(ROOT, 'renders');
const DOWNLOADS = path.join(ROOT, 'downloads');
const TTS_DIR = process.env.ASTER_TTS_DIR || path.join(path.dirname(ROOT), 'aster-tts');
const PORT = +(process.env.PORT || 8799);
const BIN_CANDIDATES = [
  process.env.BLOODMOTION_BIN,
  path.join(ROOT, 'tools/bloodmotion/bloodmotion/bloodmotion'),
  path.join(process.env.HOME || '', '.local/bin/bloodmotion'),
  'bloodmotion',
].filter(Boolean);
const BIN = BIN_CANDIDATES.find(b => b === 'bloodmotion' ? spawnSync('which', [b]).status === 0 : fs.existsSync(b)) || null;
fs.mkdirSync(RENDERS, {recursive: true});
fs.mkdirSync(DOWNLOADS, {recursive: true});
const jobs = new Map();
let seq = 0;

const THEMES = {
  ungu: 'linear-gradient(165deg,#2b1055,#7597de)',
  koral: 'linear-gradient(165deg,#3d0c1e,#ff4d6d)',
  laut: 'linear-gradient(165deg,#04263b,#0891b2)',
  hitam: 'linear-gradient(165deg,#111111,#3f3f46)',
  sunset: 'linear-gradient(165deg,#431407,#f59e0b)',
};
const STICKER_SVG = {
  bintang: '<svg viewBox="0 0 100 100" width="190" height="190"><path d="M50 5l13 30 32 3-24 21 7 31-28-17-28 17 7-31L5 38l32-3z" fill="#fde68a" stroke="#f59e0b" stroke-width="4"/></svg>',
  hati: '<svg viewBox="0 0 100 100" width="190" height="190"><path d="M50 88C20 62 8 44 8 29 8 15 18 6 30 6c9 0 16 5 20 12C54 11 61 6 70 6c12 0 22 9 22 23 0 15-12 33-42 59z" fill="#fb7185"/></svg>',
  petir: '<svg viewBox="0 0 100 100" width="190" height="190"><path d="M55 4L18 56h24L34 96l42-56H50z" fill="#facc15" stroke="#eab308" stroke-width="3"/></svg>',
  musik: '<svg viewBox="0 0 100 100" width="190" height="190"><path d="M38 78V22l42-8v52" fill="none" stroke="#22d3ee" stroke-width="7"/><circle cx="28" cy="78" r="12" fill="#22d3ee"/><circle cx="70" cy="66" r="12" fill="#22d3ee"/></svg>',
  roket: '<svg viewBox="0 0 100 100" width="190" height="190"><path d="M50 4c16 12 24 30 24 50l-24 14L26 54C26 34 34 16 50 4z" fill="#e4e4e7"/><circle cx="50" cy="36" r="10" fill="#38bdf8"/><path d="M26 54L10 76l18-4M74 54l16 22-18-4M42 72c0 12 4 18 8 24 4-6 8-12 8-24z" fill="#fb7185"/></svg>',
};
// Resolusi ekspor nyata per rasio x kualitas (sisi pendek = label kualitas)
const RES = {
  '9:16': {'720p': [720, 1280], '1080p': [1080, 1920], '2k': [1440, 2560], '4k': [2160, 3840]},
  '16:9': {'720p': [1280, 720], '1080p': [1920, 1080], '2k': [2560, 1440], '4k': [3840, 2160]},
  '1:1': {'720p': [720, 720], '1080p': [1080, 1080], '2k': [1440, 1440], '4k': [2160, 2160]},
};
const TRANSITIONS = ['fade', 'slide', 'zoom', 'whip', 'glitch', 'blur', 'none'];
const FILTERS = {none: 'none', vivid: 'saturate(1.5) contrast(1.1)', hangat: 'sepia(.35) saturate(1.2)', dingin: 'hue-rotate(18deg) saturate(1.1)', mono: 'grayscale(1) contrast(1.1)', retro: 'sepia(.55) contrast(.95) brightness(1.05)'};
const esc = s => String(s ?? '').slice(0, 400).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const clampDur = d => Math.min(30, Math.max(2, +d || 4));

// ---------- CC / subtitle ----------
function makeCaptions(text, dur) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return [];
  const per = 5, chunks = [];
  for (let i = 0; i < words.length; i += per) chunks.push(words.slice(i, i + per).join(' '));
  const each = dur / chunks.length;
  return chunks.map((t, i) => ({start: +(i * each).toFixed(2), end: +((i + 1) * each).toFixed(2), text: t}));
}
const srtTime = s => {
  const ms = Math.round((s % 1) * 1000), sec = Math.floor(s) % 60, min = Math.floor(s / 60) % 60, hr = Math.floor(s / 3600);
  return `${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
};
const toSrt = caps => caps.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');

// ---------- Film HTML (scene + transisi + CC burn-in) ----------
function filmHtml(p, W, H, caps, hasVoice) {
  const dur = clampDur(p.duration) / (+p.speed || 1);
  const ratio = RES[p.ratio] ? p.ratio : '9:16';
  const [bw, bh] = RES[ratio]['720p']; // kanvas desain, diskala ke W x H
  const scale = W / bw;
  const trans = TRANSITIONS.includes(p.transition) ? p.transition : 'fade';
  const scenes = Array.isArray(p.scenes) && p.scenes.length
    ? p.scenes.slice(0, 6)
    : [{title: p.title, sub: p.sub, badge: p.badge},
       {title: p.title2 || 'Siap Dibagikan', sub: p.sub2 || 'Dibuat dengan AsterVideo', badge: 'SELESAI'}];
  const seg = dur / scenes.length;
  const land = ratio === '16:9';
  const sceneHtml = scenes.map((s, i) => {
    const start = i * seg, isLast = i === scenes.length - 1;
    const anims = [];
    if (i > 0 && trans !== 'none') anims.push(`tr-in-${trans} .55s ${(start - 0.55).toFixed(2)}s ease both`);
    if (!isLast && trans !== 'none') anims.push(`tr-out-${trans} .55s ${(start + seg - 0.55).toFixed(2)}s ease both`);
    if (isLast) anims.push(`hold-end .01s ${(dur - 0.01).toFixed(2)}s both`);
    return `<section class="scene" style="animation:${anims.join(',') || 'none'};z-index:${i + 1}">
<div class="glow"></div>
<div class="badge"><span>${esc(s.badge || p.badge || 'BARU')}</span></div>
<div class="sticker">${STICKER_SVG[p.sticker] || STICKER_SVG.bintang}</div>
<h1 class="txt-${esc(p.textAnim || 'rise')}">${esc(s.title || 'Judul Video')}</h1>
<p>${esc(s.sub || '')}</p>
<div class="bar"><span style="animation:fill ${dur}s linear both"></span></div>
<div class="foot">AsterVideo</div></section>`;
  }).join('\n');
  const ccStyle = p.ccStyle || 'pop';
  const ccHtml = p.cc === false ? '' : caps.map(c =>
    `<div class="cc cc-${ccStyle}" style="animation:cc-show ${(c.end - c.start).toFixed(2)}s ${c.start.toFixed(2)}s both"><span>${esc(c.text)}</span></div>`).join('\n');
  const audio = hasVoice
    ? `<audio src="narasi.wav" data-start="0" data-duration="${dur}" data-track-index="6" data-volume="1"></audio>`
    : (p.audio && p.audio !== 'tanpa'
      ? `<audio src="nada.wav" data-start="0" data-duration="${dur}" data-track-index="5" data-volume="0.5"></audio>` : '');
  const overlay = p.overlay === 'vignette'
    ? 'background:radial-gradient(ellipse at center,transparent 55%,rgba(0,0,0,.55) 100%)'
    : p.overlay === 'grain'
      ? 'background:repeating-conic-gradient(rgba(255,255,255,.05) 0 .0001turn,transparent .0002turn);background-size:7px 7px'
      : p.overlay === 'neon' ? 'box-shadow:inset 0 0 120px rgba(34,211,238,.55),inset 0 0 40px rgba(255,77,109,.5)' : '';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#101014;font-family:sans-serif}
#root{position:relative;width:${W}px;height:${H}px;overflow:hidden;background:#101014;color:#fff}
#stage{position:absolute;left:0;top:0;width:${bw}px;height:${bh}px;transform:scale(${scale});transform-origin:0 0;overflow:hidden;background:${THEMES[p.theme] || THEMES.ungu};filter:${FILTERS[p.filter] || 'none'};text-align:center}
.scene{position:absolute;inset:0}
.glow{position:absolute;width:520px;height:520px;border-radius:50%;background:rgba(255,255,255,.20);top:-170px;right:-170px}
.badge{position:absolute;top:${land ? 60 : 150}px;left:0;right:0}
.badge span{display:inline-block;background:#fff;color:#111;font-weight:900;font-size:30px;letter-spacing:4px;padding:14px 34px;border-radius:999px;animation:pop .6s ease both}
.sticker{position:absolute;top:${land ? 130 : 300}px;left:50%;margin-left:-95px;animation:bob 1.6s ease-in-out infinite}
h1{position:absolute;top:${land ? 340 : 560}px;left:60px;right:60px;margin:0;font-size:${land ? 72 : 84}px;line-height:1.08}
p{position:absolute;top:${land ? 500 : 820}px;left:80px;right:80px;margin:0;font-size:40px;line-height:1.35;opacity:.94;animation:rise .7s .25s ease both}
.bar{position:absolute;top:${land ? 620 : 1030}px;left:50%;margin-left:-220px;width:440px;height:14px;background:rgba(255,255,255,.3);border-radius:99px;overflow:hidden}
.bar span{display:block;height:100%;background:#fff}
.foot{position:absolute;bottom:56px;left:0;right:0;font-size:30px;letter-spacing:3px;opacity:.85}
#overlay{position:absolute;inset:0;z-index:20;pointer-events:none;${overlay}}
.cc{position:absolute;left:40px;right:40px;bottom:${land ? 46 : 150}px;z-index:30;text-align:center;opacity:0}
.cc span{display:inline-block;background:rgba(0,0,0,.78);color:#fff;font-weight:800;font-size:${land ? 34 : 42}px;line-height:1.25;padding:14px 26px;border-radius:18px}
.cc-karaoke span{background:#facc15;color:#111}
.cc-neon span{background:rgba(10,10,30,.85);color:#22d3ee;box-shadow:0 0 24px rgba(34,211,238,.8)}
.cc-minimal span{background:transparent;text-shadow:0 2px 10px #000}
@keyframes cc-show{0%{opacity:0;transform:translateY(24px) scale(.94)}12%{opacity:1;transform:none}88%{opacity:1}100%{opacity:0}}
@keyframes rise{from{opacity:0;transform:translateY(60px)}}
@keyframes pop{from{opacity:0;transform:scale(.6)}}
@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-18px) rotate(-3deg)}}
@keyframes fill{from{width:0}to{width:100%}}
@keyframes hold-end{to{opacity:1}}
.txt-rise{animation:rise .7s .1s ease both}
.txt-zoom{animation:txtzoom .7s .1s ease both}
.txt-slide{animation:txtslide .7s .1s ease both}
.txt-type{animation:rise .4s .1s ease both;letter-spacing:.02em}
.txt-bounce{animation:txtbounce .9s .1s ease both}
@keyframes txtzoom{from{opacity:0;transform:scale(1.8)}}
@keyframes txtslide{from{opacity:0;transform:translateX(-160px)}}
@keyframes txtbounce{0%{opacity:0;transform:translateY(-120px)}55%{opacity:1;transform:translateY(16px)}75%{transform:translateY(-8px)}100%{transform:none}}
@keyframes tr-in-fade{from{opacity:0}to{opacity:1}}
@keyframes tr-out-fade{to{opacity:0}}
@keyframes tr-in-slide{from{transform:translateX(100%)}to{transform:none}}
@keyframes tr-out-slide{to{transform:translateX(-100%)}}
@keyframes tr-in-zoom{from{opacity:0;transform:scale(1.35)}to{opacity:1;transform:none}}
@keyframes tr-out-zoom{to{opacity:0;transform:scale(.7)}}
@keyframes tr-in-whip{from{transform:translateX(110%) skewX(-14deg);filter:blur(14px)}to{transform:none;filter:none}}
@keyframes tr-out-whip{to{transform:translateX(-110%) skewX(14deg);filter:blur(14px)}}
@keyframes tr-in-glitch{0%{opacity:0;transform:translate(-26px,8px);filter:hue-rotate(90deg)}35%{opacity:1;transform:translate(18px,-6px)}65%{transform:translate(-8px,3px);filter:hue-rotate(-60deg)}100%{transform:none;filter:none}}
@keyframes tr-out-glitch{0%{transform:none}40%{transform:translate(22px,-8px);filter:hue-rotate(80deg)}100%{opacity:0;transform:translate(-30px,10px)}}
@keyframes tr-in-blur{from{opacity:0;filter:blur(26px);transform:scale(1.06)}to{opacity:1;filter:none;transform:none}}
@keyframes tr-out-blur{to{opacity:0;filter:blur(26px);transform:scale(.96)}}
</style></head><body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${dur}" data-width="${W}" data-height="${H}">
<div id="stage">${sceneHtml}<div id="overlay"></div>${ccHtml}</div>
${audio}
</div></body></html>`;
}

function makeTone(file, kind, dur) {
  const freq = kind === 'tenang' ? '261.63+329.63+392' : '523.25+659.25+783.99';
  const expr = freq.split('+').map((f, i) => `0.16*sin(2*PI*${f}*t+${i})`).join('+');
  const r = spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', `aevalsrc='${expr}':s=44100:d=${dur}`,
    '-af', `afade=t=in:d=0.3,afade=t=out:st=${Math.max(0, dur - 0.6)}:d=0.6`, file], {encoding: 'utf8'});
  return r.status === 0;
}

// ---------- Voice Gen (AsterTTS) ----------
function voiceSynth({text, engine = 'arbo', voice, speed = 1}, outFile) {
  return new Promise((resolve, reject) => {
    const helper = path.join(ROOT, 'server/voice.py');
    const venvPy = path.join(TTS_DIR, '.venv/bin/python3');
    const child = spawn(fs.existsSync(venvPy) ? venvPy : 'python3', [helper], {
      env: {...process.env, ASTER_TTS_DIR: TTS_DIR}, timeout: 300000});
    let out = '', err = '';
    child.stdout.on('data', d => out += d);
    child.stderr.on('data', d => err += d);
    child.on('error', reject);
    child.on('close', code => {
      try {
        const j = JSON.parse(out.trim().split('\n').pop());
        if (code !== 0 || j.error) return reject(new Error(j.error || err.slice(-400) || 'voice gagal'));
        resolve(j);
      } catch { reject(new Error('voice: ' + (err || out).slice(-400))); }
    });
    child.stdin.end(JSON.stringify({text, engine, voice, speed, out: outFile}));
  });
}
const voiceStatus = () => {
  const has = (...p) => fs.existsSync(path.join(TTS_DIR, ...p));
  return {
    asterTtsDir: TTS_DIR, terpasang: fs.existsSync(path.join(TTS_DIR, 'mcp/engine.py')),
    engines: {
      arbo: {label: 'Arbo Nano Sam v3 Plus', model: has('model-arbo/arbo_nano_sam_plus_int8.onnx'), voices: ['default'], license: 'Apache-2.0'},
      tutur: {label: 'Tutur Nina/Omar v3', model: has('model-tutur'), voices: ['nina', 'omar'], license: 'Apache-2.0'},
      supertonic: {label: 'Supertonic 3 Plus', model: has('model/tts.json'), voices: ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'], license: 'OpenRAIL-M'},
    },
  };
};

// ---------- Render job ----------
async function renderJob(job, p) {
  const dir = path.join(RENDERS, job.id);
  const filmDir = path.join(dir, 'film');
  fs.mkdirSync(filmDir, {recursive: true});
  const dur = clampDur(p.duration) / (+p.speed || 1);
  const ratio = RES[p.ratio] ? p.ratio : '9:16';
  const quality = RES[ratio][p.quality] ? p.quality : '720p';
  const [W, H] = RES[ratio][quality];
  job.width = W; job.height = H; job.quality = quality; job.ratio = ratio;
  const ccText = p.ccText || p.voiceText || `${p.title || ''}. ${p.sub || ''}`;
  const caps = makeCaptions(ccText, dur);
  fs.writeFileSync(path.join(dir, 'captions.srt'), toSrt(caps));
  job.srtUrl = `/renders/${job.id}/captions.srt`;
  job.captions = caps;
  let hasVoice = false;
  if (p.voiceText && String(p.voiceText).trim()) {
    job.message = 'Membuat narasi Voice Gen…'; job.progress = 6;
    const v = await voiceSynth({text: p.voiceText, engine: p.voiceEngine || 'arbo',
      voice: p.voiceName, speed: p.voiceSpeed || 1}, path.join(filmDir, 'narasi.wav'));
    hasVoice = true; job.voice = v;
  }
  if (p.customHtml && String(p.customHtml).length > 50) {
    if (String(p.customHtml).length > 500_000) throw new Error('HTML impor terlalu besar (maks 500 KB)');
    fs.writeFileSync(path.join(filmDir, 'index.html'), String(p.customHtml));
  } else {
    fs.writeFileSync(path.join(filmDir, 'index.html'), filmHtml(p, W, H, caps, hasVoice));
    if (!hasVoice && p.audio && p.audio !== 'tanpa') makeTone(path.join(filmDir, 'nada.wav'), p.audio, dur);
  }
  const out = path.join(dir, 'astervideo.mp4');
  job.message = `Bloodmotion merender ${W}×${H}…`;
  await new Promise((resolve, reject) => {
    const child = spawn(BIN, ['render', filmDir, '-o', out, '--quality', 'standard', '--progress'],
      {cwd: ROOT, env: process.env});
    let buf = '';
    const onData = d => {
      buf += d.toString();
      const m = [...buf.matchAll(/(\d+(?:\.\d+)?)\s*%/g)].pop();
      if (m) job.progress = Math.min(97, parseFloat(m[1]));
      const f = [...buf.matchAll(/drawn\s+(\d+)\s+of\s+(\d+)/gi)].pop()
        || [...buf.matchAll(/(\d+)\s*\/\s*(\d+)\s*frames?/gi)].pop();
      if (f && +f[2] > 0) job.progress = Math.min(97, +f[1] / +f[2] * 100);
      job.log = buf.slice(-2000);
    };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.on('error', reject);
    child.on('close', code => code === 0 && fs.existsSync(out) ? resolve() :
      reject(new Error(`Bloodmotion keluar kode ${code}: ${buf.slice(-600)}`)));
  });
  job.progress = 100; job.status = 'done';
  job.url = `/renders/${job.id}/astervideo.mp4`;
  job.bytes = fs.statSync(out).size;
}

// ---------- Download model free-license (.zip + zstd ekstrem) ----------
const PACKS = [
  {id: 'arbo', name: 'Arbo Nano Sam v3 Plus (Voice)', license: 'Apache-2.0', src: () => path.join(TTS_DIR, 'model-arbo'), note: 'TTS ultra ringan 4,64M param, bilingual id/en'},
  {id: 'tutur', name: 'Tutur Nina + Omar v3 (Voice)', license: 'Apache-2.0', src: () => path.join(TTS_DIR, 'model-tutur'), note: 'VITS Piper 23,66M param/suara'},
  {id: 'wicara', name: 'Wicara 56M Chat (Teks ID)', license: 'Apache-2.0', src: null, note: 'GGUF Q8 ±70,6 MB — unduh dari Hugging Face resmi, lalu Ollama/llama.cpp', url: 'https://huggingface.co/models?search=wicara'},
  {id: 'gemma', name: 'Gemma 3 270M IT (Teks)', license: 'Gemma Terms (bukan Apache)', src: null, note: 'Gated: terima ketentuan Google sendiri, bobot tidak dibundel', url: 'https://huggingface.co/google/gemma-3-270m-it'},
  {id: 'supertonic', name: 'Supertonic 3 Plus (Voice)', license: 'OpenRAIL-M', src: () => path.join(TTS_DIR, 'model'), note: '99M ONNX INT8, 10 suara + tag emosi'},
];
function dirBytes(d) {
  let n = 0;
  for (const e of fs.readdirSync(d, {withFileTypes: true})) {
    const f = path.join(d, e.name);
    n += e.isDirectory() ? dirBytes(f) : fs.statSync(f).size;
  }
  return n;
}
async function makePack(pack) {
  const src = pack.src && pack.src();
  if (!src || !fs.existsSync(src)) throw new Error('Sumber model belum ada di mesin ini — unduh dulu via AsterTTS unduh-model.sh');
  const name = `astervideo-model-${pack.id}.zip`;
  const zipPath = path.join(DOWNLOADS, name);
  const raw = dirBytes(src);
  if (fs.existsSync(zipPath)) {
    return {file: name, url: '/downloads/' + name, rawBytes: raw,
      zipBytes: fs.statSync(zipPath).size, cached: true,
      sha256: crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex')};
  }
  const tmp = fs.mkdtempSync(path.join(DOWNLOADS, '.pack-'));
  try {
    const tar = path.join(tmp, 'model.tar');
    let r = spawnSync('tar', ['-cf', tar, '-C', path.dirname(src), path.basename(src)], {encoding: 'utf8'});
    if (r.status !== 0) throw new Error('tar gagal: ' + r.stderr.slice(-300));
    const zst = tar + '.zst';
    r = spawnSync('zstd', ['-19', '--long=27', '-T0', '-f', '-q', tar, '-o', zst], {encoding: 'utf8', timeout: 600000});
    if (r.status !== 0) throw new Error('zstd gagal: ' + r.stderr.slice(-300));
    fs.writeFileSync(path.join(tmp, 'LICENSE-MODEL.txt'),
      `${pack.name}\nLisensi: ${pack.license}\nIsi: model.tar.zst (zstd -19 --long)\nBuka: unzip lalu zstd -d model.tar.zst && tar -xf model.tar\n`);
    r = spawnSync('zip', ['-9', '-j', zipPath, zst, path.join(tmp, 'LICENSE-MODEL.txt')], {encoding: 'utf8'});
    if (r.status !== 0) throw new Error('zip gagal: ' + r.stderr.slice(-300));
    return {file: name, url: '/downloads/' + name, rawBytes: raw,
      zstBytes: fs.statSync(zst).size, zipBytes: fs.statSync(zipPath).size, cached: false,
      sha256: crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex')};
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
}

// ---------- Status mesin AI ----------
const which = b => spawnSync('which', [b]).status === 0;
async function aiStatus() {
  let ollama = [];
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', {signal: AbortSignal.timeout(1500)});
    if (r.ok) ollama = ((await r.json()).models || []).map(m => m.name);
  } catch { /* Ollama tidak jalan */ }
  return {engines: [
    {id: 'lokal', name: 'Generator Lokal AsterVideo', kind: 'offline', status: 'siap', license: 'LGPL-3.0', note: 'Template + JSON timeline, tanpa internet'},
    {id: 'opencode', name: 'OpenCode CLI', kind: 'cli', status: which('opencode') ? 'terpasang' : 'belum terpasang', license: 'MIT', url: 'https://opencode.ai', note: 'Agent coding, provider bebas/Ollama'},
    {id: 'capy', name: 'Capy (Particle-1)', kind: 'cli', status: which('capy') || which('dock') ? 'terpasang' : 'unduh resmi', license: 'Proprietari — tidak dibundel', url: 'https://capy.ai', note: 'Desktop GUI / Dock CLI, login sendiri'},
    {id: 'kilo', name: 'Kilo Code', kind: 'cli', status: which('kilo') ? 'terpasang' : 'belum terpasang', license: 'MIT', url: 'https://kilo.ai', note: 'Auto Free tanpa key, prompt dapat dicatat provider'},
    {id: 'puter', name: 'Puter.js', kind: 'web', status: 'online (login Puter)', license: 'User-Pays', url: 'https://puter.com', note: '400+ model dari frontend, tanpa API key developer'},
    {id: 'apisfreellm', name: 'APIsFreeLLM', kind: 'api', status: 'online (anonim)', license: 'Syarat penyedia', url: 'https://apisfreellm.com', note: 'OpenAI-compatible tanpa key; klaim kuota belum terverifikasi, jangan kirim rahasia'},
    {id: 'gemma', name: 'Gemma 3 270M IT', kind: 'model', status: ollama.some(m => m.includes('gemma')) ? 'terpasang di Ollama' : 'belum diunduh', license: 'Gemma Terms', url: 'https://huggingface.co/google/gemma-3-270m-it', note: 'ollama pull gemma3:270m-it-qat'},
    {id: 'wicara', name: 'Wicara 56M Chat', kind: 'model', status: ollama.some(m => m.includes('wicara')) ? 'terpasang di Ollama' : 'belum diunduh', license: 'Apache-2.0', note: 'Bahasa Indonesia, GGUF Q8 ±70,6 MB'},
  ], ollamaModels: ollama};
}

// ---------- Chat generate (lokal, jujur) ----------
function chatGenerate({prompt = '', ratio = '9:16', duration = 6, style = 'ungu', template = '', transition = 'fade', cc = true, engine = 'lokal'}) {
  const p = String(prompt).trim(), low = p.toLowerCase();
  const theme = THEMES[style] ? style
    : low.includes('ungu') ? 'ungu' : low.includes('biru') || low.includes('laut') ? 'laut'
    : low.includes('hitam') ? 'hitam' : low.includes('senja') || low.includes('kuning') ? 'sunset' : 'koral';
  const sticker = low.includes('musik') || low.includes('lagu') ? 'musik'
    : low.includes('roket') ? 'roket' : low.includes('cinta') ? 'hati'
    : low.includes('promo') || low.includes('diskon') ? 'petir' : 'bintang';
  let title = p.replace(/^(buat|bikin|tolong)\s+(video\s+)?/i, '').split(/[,.;\n]/)[0].slice(0, 42).trim() || 'Video Baru';
  title = title.charAt(0).toUpperCase() + title.slice(1);
  const dur = clampDur(duration);
  const project = {
    name: title, title, sub: p.slice(0, 80), badge: template ? template.toUpperCase().slice(0, 12) : 'AI',
    theme, sticker, audio: 'ceria', duration: dur, ratio, transition, cc,
    ccText: p, voiceText: '', customHtml: '',
    scenes: [
      {title, sub: p.slice(0, 80), badge: 'AI'},
      {title: 'Tonton Sampai Habis', sub: 'Dibuat dengan AsterVideo + Bloodmotion', badge: 'SELESAI'},
    ],
  };
  return {project, engineUsed: 'lokal',
    note: engine === 'lokal' ? 'Generator template lokal (JSON timeline), bukan model cloud.'
      : `Mesin ${engine} dipilih di UI; hasil ini dari generator lokal sampai CLI/API mesin itu terhubung — impor HTML/GSAP agent di Editor untuk hasil penuh.`};
}


// ---------- Alat FFmpeg (sistem, LGPL terpisah) ----------
const UPLOADS = path.join(RENDERS, 'uploads');
fs.mkdirSync(UPLOADS, {recursive: true});
const ffprobeDur = f => {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
    '-of', 'csv=p=0', f], {encoding: 'utf8'});
  return parseFloat(r.stdout) || 0;
};
const safeUpload = name => {
  const base = path.basename(String(name || ''));
  const f = path.join(UPLOADS, base);
  return base && fs.existsSync(f) ? f : null;
};
const num = (v, d, lo, hi) => Math.min(hi, Math.max(lo, +v || d));
function ffmpegArgs(op, inp, inp2, pr, out, dir) {
  const vf = [], af = [];
  switch (op) {
    case 'trim': return ['-ss', String(num(pr.start, 0, 0, 36000)), '-i', inp,
      '-t', String(num(pr.duration, 5, 0.1, 36000)), '-c', 'copy', out];
    case 'concat': return ['-i', inp, '-i', inp2, '-filter_complex',
      '[0:v][0:a][1:v][1:a]concat=n=2:v=1:a=1[v][a]', '-map', '[v]', '-map', '[a]', out];
    case 'compress': return ['-i', inp, '-c:v', 'libx264', '-crf', String(num(pr.crf, 28, 0, 51)),
      '-preset', 'medium', '-c:a', 'aac', '-b:a', '96k', out];
    case 'resize': {
      const w = Math.round(num(pr.width, 720, 16, 7680) / 2) * 2;
      const h = Math.round(num(pr.height, 1280, 16, 7680) / 2) * 2;
      const args = ['-i', inp, '-vf', `scale=${w}:${h}`];
      if (pr.fps) args.push('-r', String(num(pr.fps, 30, 1, 240)));
      if (pr.bitrate) args.push('-b:v', `${num(pr.bitrate, 2000, 50, 100000)}k`);
      return [...args, '-c:a', 'copy', out];
    }
    case 'extract-audio': return ['-i', inp, '-vn', '-c:a', 'libmp3lame',
      '-b:a', `${num(pr.bitrate, 192, 32, 320)}k`, out];
    case 'add-music': return ['-i', inp, '-i', inp2, '-filter_complex',
      `[1:a]volume=${num(pr.volume, 0.5, 0, 2)}[m];[0:a][m]amix=inputs=2:duration=first[a]`,
      '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-shortest', out];
    case 'watermark': {
      const text = String(pr.text || 'AsterVideo').replace(/[':\\]/g, ' ').slice(0, 60);
      return ['-i', inp, '-vf',
        `drawtext=text='${text}':fontsize=${num(pr.size, 36, 10, 200)}:fontcolor=white@0.85:x=w-tw-24:y=h-th-24:shadowcolor=black@0.6:shadowx=2:shadowy=2`,
        '-c:a', 'copy', out];
    }
    case 'gif': return ['-i', inp, '-vf',
      `fps=${num(pr.fps, 12, 1, 30)},scale=${Math.round(num(pr.width, 480, 64, 1920))}:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`,
      '-loop', '0', out];
    case 'thumbnail': return ['-ss', String(num(pr.at, 1, 0, 36000)), '-i', inp,
      '-frames:v', '1', '-q:v', '2', out];
    case 'subtitle': {
      const caps = makeCaptions(pr.text || 'Caption AsterVideo', num(pr.duration, 6, 1, 3600));
      const srt = path.join(dir, 'burn.srt');
      fs.writeFileSync(srt, toSrt(caps));
      return ['-i', inp, '-vf', `subtitles=${srt.replace(/\\/g, '/').replace(/:/g, '\\:')}:force_style='FontSize=22,PrimaryColour=&Hffffff,Outline=2'`,
        '-c:a', 'copy', out];
    }
    case 'normalize': return ['-i', inp, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11',
      '-c:v', 'copy', out];
    case 'speed': {
      const sp = num(pr.speed, 1.5, 0.25, 4);
      let tempo = sp, chain = [];
      while (tempo > 2) { chain.push('atempo=2'); tempo /= 2; }
      while (tempo < 0.5) { chain.push('atempo=0.5'); tempo /= 0.5; }
      chain.push(`atempo=${tempo}`);
      return ['-i', inp, '-filter_complex',
        `[0:v]setpts=${(1 / sp).toFixed(4)}*PTS[v];[0:a]${chain.join(',')}[a]`,
        '-map', '[v]', '-map', '[a]', out];
    }
    default: throw new Error('Operasi FFmpeg tidak dikenal: ' + op);
  }
}
const FF_EXT = {'extract-audio': 'mp3', gif: 'gif', thumbnail: 'jpg'};
async function ffmpegJob(job, {op, input, input2, params = {}}) {
  if (!which('ffmpeg')) throw new Error('FFmpeg belum terpasang — lihat tab Download');
  const inp = safeUpload(input);
  if (!inp) throw new Error('File utama belum diunggah');
  const need2 = ['concat', 'add-music'].includes(op);
  const inp2 = input2 ? safeUpload(input2) : null;
  if (need2 && !inp2) throw new Error('Operasi ini butuh file kedua');
  const dir = path.join(RENDERS, job.id);
  fs.mkdirSync(dir, {recursive: true});
  const ext = FF_EXT[op] || 'mp4';
  const out = path.join(dir, `hasil-${op}.${ext}`);
  const args = ['-y', '-progress', 'pipe:1', '-nostats', ...ffmpegArgs(op, inp, inp2, params, out, dir)];
  const totalUs = ffprobeDur(inp) * 1e6;
  job.op = op; job.message = `FFmpeg ${op}…`;
  await new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, {cwd: dir});
    let err = '';
    child.stdout.on('data', d => {
      const m = [...d.toString().matchAll(/out_time_us=(\d+)/g)].pop();
      if (m && totalUs > 0) job.progress = Math.min(97, +m[1] / totalUs * 100);
    });
    child.stderr.on('data', d => err = (err + d).slice(-3000));
    child.on('error', reject);
    child.on('close', code => code === 0 && fs.existsSync(out) ? resolve()
      : reject(new Error(`FFmpeg keluar kode ${code}: ${err.slice(-500)}`)));
  });
  job.progress = 100; job.status = 'done';
  job.url = `/renders/${job.id}/hasil-${op}.${ext}`;
  job.bytes = fs.statSync(out).size;
  job.duration = ffprobeDur(out);
}

// ---------- HTTP ----------
const MIME = {'.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.mp4': 'video/mp4',
  '.json': 'application/json', '.srt': 'text/plain; charset=utf-8', '.wav': 'audio/wav', '.zip': 'application/zip', '.mp3': 'audio/mpeg', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webm': 'video/webm', '.mov': 'video/quicktime'};
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, {'content-type': type, 'cache-control': 'no-cache', 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'content-type,range'});
  res.end(body);
}
const readJson = async req => {
  let body = '';
  for await (const c of req) { body += c; if (body.length > 600_000) throw new Error('Body terlalu besar'); }
  return JSON.parse(body || '{}');
};
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204, {'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'content-type,range','access-control-max-age':'86400'}); return res.end(); }
    if (u.pathname === '/api/health') {
      let version = null;
      if (BIN) { const r = spawnSync(BIN, ['doctor'], {encoding: 'utf8', timeout: 15000});
        version = (r.stdout.match(/bloodmotion ([\d.]+)/) || [])[1] || 'terpasang'; }
      return send(res, 200, JSON.stringify({ok: true, bloodmotion: !!BIN, version,
        ffmpeg: which('ffmpeg'), opencode: which('opencode'), capy: which('capy') || which('dock'), voice: voiceStatus(),
        resolutions: RES, transitions: TRANSITIONS}));
    }
    if (u.pathname === '/api/chat' && req.method === 'POST')
      return send(res, 200, JSON.stringify(chatGenerate(await readJson(req))));
    if (u.pathname === '/api/captions' && req.method === 'POST') {
      const {text = '', duration = 6} = await readJson(req);
      const caps = makeCaptions(text, clampDur(duration));
      return send(res, 200, JSON.stringify({captions: caps, srt: toSrt(caps)}));
    }
    if (u.pathname === '/api/ai/status') return send(res, 200, JSON.stringify(await aiStatus()));
    if (u.pathname === '/api/voice/status') return send(res, 200, JSON.stringify(voiceStatus()));
    if (u.pathname === '/api/voice' && req.method === 'POST') {
      const {text, engine = 'arbo', voice, speed = 1} = await readJson(req);
      if (!text || !String(text).trim()) return send(res, 400, '{"error":"text kosong"}');
      const id = 'voice-' + Date.now().toString(36) + '-' + (++seq);
      const file = path.join(RENDERS, id + '.wav');
      const v = await voiceSynth({text, engine, voice, speed}, file);
      return send(res, 200, JSON.stringify({...v, url: `/renders/${id}.wav`,
        captions: makeCaptions(text, v.duration_s || 6)}));
    }
    if (u.pathname === '/api/downloads') {
      return send(res, 200, JSON.stringify({packs: PACKS.map(p => {
        const src = p.src && p.src();
        const zip = path.join(DOWNLOADS, `astervideo-model-${p.id}.zip`);
        return {id: p.id, name: p.name, license: p.license, note: p.note, url: p.url || null,
          sumberAda: !!(src && fs.existsSync(src)),
          rawBytes: src && fs.existsSync(src) ? dirBytes(src) : null,
          zipAda: fs.existsSync(zip), zipBytes: fs.existsSync(zip) ? fs.statSync(zip).size : null,
          zipUrl: fs.existsSync(zip) ? `/downloads/astervideo-model-${p.id}.zip` : null};
      })}));
    }
    if (u.pathname === '/api/downloads/pack' && req.method === 'POST') {
      const {id} = await readJson(req);
      const pack = PACKS.find(p => p.id === id);
      if (!pack) return send(res, 404, '{"error":"paket tidak ada"}');
      if (!pack.src) return send(res, 400, JSON.stringify({error: 'Model ini diunduh dari sumber resmi (lisensi/gated), tidak dipaketkan di sini.', url: pack.url}));
      return send(res, 200, JSON.stringify(await makePack(pack)));
    }

    if (u.pathname === '/api/ffmpeg/status')
      return send(res, 200, JSON.stringify({ffmpeg: which('ffmpeg'),
        version: which('ffmpeg') ? (spawnSync('ffmpeg', ['-version'], {encoding: 'utf8'}).stdout.split('\n')[0]) : null,
        ops: ['trim','concat','compress','resize','extract-audio','add-music','watermark','gif','thumbnail','subtitle','normalize','speed']}));
    if (u.pathname === '/api/ffmpeg/upload' && req.method === 'POST') {
      const name = path.basename(u.searchParams.get('name') || 'file.mp4').replace(/[^\w.\- ]/g, '_');
      const dest = path.join(UPLOADS, Date.now().toString(36) + '-' + name);
      let bytes = 0;
      await new Promise((resolve, reject) => {
        const ws = fs.createWriteStream(dest);
        req.on('data', c => { bytes += c.length; if (bytes > 500_000_000) { ws.destroy(); reject(new Error('File maks 500 MB')); } });
        req.pipe(ws); ws.on('finish', resolve); ws.on('error', reject); req.on('error', reject);
      });
      return send(res, 200, JSON.stringify({file: path.basename(dest), bytes, duration: ffprobeDur(dest)}));
    }
    if (u.pathname === '/api/ffmpeg/example' && req.method === 'POST') {
      const src = path.join(ROOT, 'examples/contoh-cc-transisi-voice.mp4');
      const alt = path.join(ROOT, 'examples/contoh-astervideo.mp4');
      const from = fs.existsSync(src) ? src : alt;
      if (!fs.existsSync(from)) return send(res, 404, '{"error":"contoh tidak ada di paket ini"}');
      const dest = path.join(UPLOADS, 'contoh-bawaan.mp4');
      fs.copyFileSync(from, dest);
      return send(res, 200, JSON.stringify({file: 'contoh-bawaan.mp4',
        bytes: fs.statSync(dest).size, duration: ffprobeDur(dest)}));
    }
    if (u.pathname === '/api/ffmpeg' && req.method === 'POST') {
      const body = await readJson(req);
      const job = {id: 'ff-' + Date.now().toString(36) + '-' + (++seq), status: 'rendering', progress: 2, message: 'Antre FFmpeg…'};
      jobs.set(job.id, job);
      ffmpegJob(job, body).catch(e => { job.status = 'error'; job.error = e.message; });
      return send(res, 202, JSON.stringify({id: job.id}));
    }
    if (u.pathname === '/api/render' && req.method === 'POST') {
      if (!BIN) return send(res, 503, JSON.stringify({error: 'Binary Bloodmotion tidak ditemukan. Lihat README.'}));
      const body = await readJson(req);
      const p = body.project && typeof body.project === 'object' ? {...body.project, ...body, project: undefined} : body;
      if (!p.quality && p.resolution) p.quality = p.resolution;
      const job = {id: 'job-' + Date.now().toString(36) + '-' + (++seq), status: 'rendering', progress: 2, message: 'Antre…'};
      jobs.set(job.id, job);
      renderJob(job, p).catch(e => { job.status = 'error'; job.error = e.message; });
      return send(res, 202, JSON.stringify({id: job.id}));
    }
    const jm = u.pathname.match(/^\/api\/jobs\/([\w-]+)$/);
    if (jm) { const j = jobs.get(jm[1]); return j ? send(res, 200, JSON.stringify(j)) : send(res, 404, '{"error":"job tidak ada"}'); }
    let file;
    if (u.pathname.startsWith('/renders/')) file = path.join(RENDERS, u.pathname.slice(9));
    else if (u.pathname.startsWith('/downloads/')) file = path.join(DOWNLOADS, u.pathname.slice(11));
    else file = path.join(PUB, u.pathname === '/' ? 'index.html' : u.pathname);
    file = path.normalize(file);
    if (!file.startsWith(PUB) && !file.startsWith(RENDERS) && !file.startsWith(DOWNLOADS))
      return send(res, 403, '{"error":"terlarang"}');
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, '{"error":"tidak ada"}');
    res.writeHead(200, {'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', 'access-control-allow-origin': '*'});
    fs.createReadStream(file).pipe(res);
  } catch (e) { send(res, 500, JSON.stringify({error: e.message})); }
});
const HOST = process.env.HOST || '127.0.0.1';
if (HOST !== '127.0.0.1' && HOST !== 'localhost') console.log(`PERINGATAN: HOST=${HOST} — backend tanpa auth terbuka ke LAN. Hanya jaringan tepercaya.`);
server.listen(PORT, HOST, () => console.log(`AsterVideo http://${HOST}:${PORT}/  bloodmotion=${BIN || 'TIDAK ADA'} tts=${TTS_DIR}`));
