// AsterVideo backend lokal: sajikan PWA + render Bloodmotion CLI.
// Bind 127.0.0.1 saja. Bloodmotion bukan sandbox: hanya render HTML tepercaya.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUB = path.join(ROOT, 'public');
const RENDERS = path.join(ROOT, 'renders');
const PORT = +(process.env.PORT || 8799);
const BIN_CANDIDATES = [
  process.env.BLOODMOTION_BIN,
  path.join(ROOT, 'tools/bloodmotion/bloodmotion/bloodmotion'),
  path.join(process.env.HOME || '', '.local/bin/bloodmotion'),
  'bloodmotion',
].filter(Boolean);
const BIN = BIN_CANDIDATES.find(b => b === 'bloodmotion' ? spawnSync('which', [b]).status === 0 : fs.existsSync(b)) || null;
fs.mkdirSync(RENDERS, {recursive: true});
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
const esc = s => String(s ?? '').slice(0, 200).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));

function filmHtml(p) {
  const dur = Math.min(15, Math.max(2, +p.duration || 4));
  const audio = p.audio && p.audio !== 'tanpa'
    ? `<audio src="nada.wav" data-start="0" data-duration="${dur}" data-track-index="5" data-volume="0.5"></audio>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#101014;font-family:sans-serif}
#root{position:relative;width:720px;height:1280px;overflow:hidden;background:${THEMES[p.theme] || THEMES.ungu};color:#fff;text-align:center}
.glow{position:absolute;width:520px;height:520px;border-radius:50%;background:rgba(255,255,255,.20);top:-170px;right:-170px}
.badge{position:absolute;top:150px;left:0;right:0}
.badge span{background:#fff;color:#111;font-weight:900;font-size:30px;letter-spacing:4px;padding:14px 34px;border-radius:999px;animation:pop .6s ease both}
.sticker{position:absolute;top:300px;left:265px;animation:bob 1.6s ease-in-out infinite}
h1{position:absolute;top:560px;left:60px;right:60px;margin:0;font-size:84px;line-height:1.08;animation:rise .7s .1s ease both}
p{position:absolute;top:820px;left:80px;right:80px;margin:0;font-size:40px;line-height:1.35;opacity:.94;animation:rise .7s .25s ease both}
.bar{position:absolute;top:1030px;left:140px;width:440px;height:14px;background:rgba(255,255,255,.3);border-radius:99px;overflow:hidden}
.bar span{display:block;height:100%;background:#fff;animation:fill ${dur}s linear both}
.foot{position:absolute;bottom:56px;left:0;right:0;font-size:30px;letter-spacing:3px;opacity:.85}
@keyframes rise{from{opacity:0;transform:translateY(60px)}}
@keyframes pop{from{opacity:0;transform:scale(.6)}}
@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-18px) rotate(-3deg)}}
@keyframes fill{from{width:0}to{width:100%}}
</style></head><body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${dur}" data-width="720" data-height="1280">
<div class="glow"></div>
<div class="badge"><span>${esc(p.badge || 'BARU')}</span></div>
<div class="sticker">${STICKER_SVG[p.sticker] || STICKER_SVG.bintang}</div>
<h1>${esc(p.title || 'Judul Video')}</h1>
<p>${esc(p.sub || '')}</p>
<div class="bar"><span></span></div>
<div class="foot">AsterVideo</div>
${audio}
</div></body></html>`;
}

function makeTone(file, kind, dur) {
  // Nada latar sederhana dibuat FFmpeg (bukan lagu berhak cipta).
  const freq = kind === 'tenang' ? '261.63+329.63+392' : '523.25+659.25+783.99';
  const expr = freq.split('+').map((f, i) => `0.16*sin(2*PI*${f}*t+${i})`).join('+');
  const r = spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', `aevalsrc='${expr}':s=44100:d=${dur}`,
    '-af', `afade=t=in:d=0.3,afade=t=out:st=${Math.max(0, dur - 0.6)}:d=0.6`, file], {encoding: 'utf8'});
  return r.status === 0;
}

async function renderJob(job, p) {
  const dir = path.join(RENDERS, job.id);
  fs.mkdirSync(dir, {recursive: true});
  const filmDir = path.join(dir, 'film');
  fs.mkdirSync(filmDir, {recursive: true});
  const dur = Math.min(15, Math.max(2, +p.duration || 4));
  if (p.customHtml && String(p.customHtml).length > 50) {
    if (String(p.customHtml).length > 500_000) throw new Error('HTML impor terlalu besar (maks 500 KB)');
    fs.writeFileSync(path.join(filmDir, 'index.html'), String(p.customHtml));
  } else {
    fs.writeFileSync(path.join(filmDir, 'index.html'), filmHtml(p));
    if (p.audio && p.audio !== 'tanpa') makeTone(path.join(filmDir, 'nada.wav'), p.audio, dur);
  }
  const out = path.join(dir, 'astervideo.mp4');
  job.message = 'Bloodmotion merender frame…';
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

const MIME = {'.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.mp4': 'video/mp4', '.json': 'application/json'};
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, {'content-type': type, 'cache-control': 'no-cache'});
  res.end(body);
}
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  try {
    if (u.pathname === '/api/health') {
      let version = null;
      if (BIN) { const r = spawnSync(BIN, ['doctor'], {encoding: 'utf8', timeout: 15000});
        version = (r.stdout.match(/bloodmotion ([\d.]+)/) || [])[1] || 'terpasang'; }
      return send(res, 200, JSON.stringify({ok: true, bloodmotion: !!BIN, version, ffmpeg: spawnSync('which', ['ffmpeg']).status === 0}));
    }
    if (u.pathname === '/api/render' && req.method === 'POST') {
      if (!BIN) return send(res, 503, JSON.stringify({error: 'Binary Bloodmotion tidak ditemukan. Lihat README.'}));
      let body = ''; for await (const c of req) { body += c; if (body.length > 600_000) throw new Error('Body terlalu besar'); }
      const p = JSON.parse(body || '{}');
      const job = {id: 'job-' + Date.now().toString(36) + '-' + (++seq), status: 'rendering', progress: 2, message: 'Antre…'};
      jobs.set(job.id, job);
      renderJob(job, p).catch(e => { job.status = 'error'; job.error = e.message; });
      return send(res, 202, JSON.stringify({id: job.id}));
    }
    const jm = u.pathname.match(/^\/api\/jobs\/([\w-]+)$/);
    if (jm) { const j = jobs.get(jm[1]); return j ? send(res, 200, JSON.stringify(j)) : send(res, 404, '{"error":"job tidak ada"}'); }
    // file statis + hasil render (anti path traversal)
    let file;
    if (u.pathname.startsWith('/renders/')) file = path.join(RENDERS, u.pathname.slice(9));
    else file = path.join(PUB, u.pathname === '/' ? 'index.html' : u.pathname);
    file = path.normalize(file);
    if (!file.startsWith(PUB) && !file.startsWith(RENDERS)) return send(res, 403, '{"error":"terlarang"}');
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, '{"error":"tidak ada"}');
    res.writeHead(200, {'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': u.pathname.startsWith('/renders/') ? 'no-cache' : 'no-cache'});
    fs.createReadStream(file).pipe(res);
  } catch (e) { send(res, 500, JSON.stringify({error: e.message})); }
});
server.listen(PORT, '127.0.0.1', () => console.log(`AsterVideo http://127.0.0.1:${PORT}/  bloodmotion=${BIN || 'TIDAK ADA'}`));
