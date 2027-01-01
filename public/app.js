'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const THEMES={ungu:'Ungu Nebula',koral:'Koral Pop',laut:'Laut Dalam',hitam:'Hitam Elegan',sunset:'Senja Emas'};
const STICKERS={
 bintang:'<svg viewBox="0 0 100 100"><path d="M50 5l13 30 32 3-24 21 7 31-28-17-28 17 7-31L5 38l32-3z" fill="#fde68a" stroke="#f59e0b" stroke-width="4"/></svg>',
 hati:'<svg viewBox="0 0 100 100"><path d="M50 88C20 62 8 44 8 29 8 15 18 6 30 6c9 0 16 5 20 12C54 11 61 6 70 6c12 0 22 9 22 23 0 15-12 33-42 59z" fill="#fb7185"/></svg>',
 petir:'<svg viewBox="0 0 100 100"><path d="M55 4L18 56h24L34 96l42-56H50z" fill="#facc15" stroke="#eab308" stroke-width="3"/></svg>',
 musik:'<svg viewBox="0 0 100 100"><path d="M38 78V22l42-8v52" fill="none" stroke="#22d3ee" stroke-width="7" stroke-linejoin="round"/><circle cx="28" cy="78" r="12" fill="#22d3ee"/><circle cx="70" cy="66" r="12" fill="#22d3ee"/></svg>',
 roket:'<svg viewBox="0 0 100 100"><path d="M50 4c16 12 24 30 24 50l-24 14L26 54C26 34 34 16 50 4z" fill="#e4e4e7"/><circle cx="50" cy="36" r="10" fill="#38bdf8"/><path d="M26 54L10 76l18-4M74 54l16 22-18-4M42 72c0 12 4 18 8 24 4-6 8-12 8-24z" fill="#fb7185"/></svg>'};
const TEMPLATES=[
 {name:'Promo Produk',desc:'Diskon besar',theme:'koral',title:'DISKON 50%',sub:'Hari ini saja, jangan sampai kehabisan',badge:'PROMO',sticker:'petir',audio:'ceria'},
 {name:'Lirik Musik',desc:'Status lagu',theme:'ungu',title:'Lagu Favoritku',sub:'Putar terus, jangan berhenti',badge:'MUSIK',sticker:'musik',audio:'ceria'},
 {name:'Quotes',desc:'Kata motivasi',theme:'hitam',title:'Terus Melangkah',sub:'Sedikit demi sedikit, lama-lama jadi bukit',badge:'MOTIVASI',sticker:'bintang',audio:'tenang'},
 {name:'Info Baru',desc:'Kabar baru',theme:'laut',title:'Kabar Gembira',sub:'Ada yang baru untuk kamu semua',badge:'BARU',sticker:'roket',audio:'ceria'}];
let proj=load()||{name:'Video pertamaku',title:'Judul Video',sub:'Subjudul yang menarik perhatian',badge:'BARU',theme:'ungu',sticker:'bintang',audio:'ceria',duration:4,customHtml:''};
let playing=false,t0=0,raf=0,curT=0,installEvt=null;
function load(){try{return JSON.parse(localStorage.getItem('astervideo-proj'))}catch{return null}}
function save(){proj.name=$('#proj-name').value;localStorage.setItem('astervideo-proj',JSON.stringify(proj));renderProjects()}
function toast(m){const t=$('#toast');t.textContent=m;t.hidden=false;setTimeout(()=>t.hidden=true,2600)}
function fmt(s){return '0:'+String(Math.floor(s)).padStart(2,'0')}
function show(view){$$('.view').forEach(v=>v.classList.toggle('active',v.id==='view-'+view));location.hash=view;if(view==='editor')requestAnimationFrame(()=>setTime(curT))}
function apply(){
  $('#proj-name').value=proj.name;$('#pv-title').textContent=proj.title;$('#pv-sub').textContent=proj.sub;
  $('#pv-badge').textContent=proj.badge;$('#pv-sticker').innerHTML=STICKERS[proj.sticker]||'';
  $('#preview').className='preview theme-'+proj.theme+(playing?' playing':'');
  $('#time-dur').textContent=fmt(proj.duration);
  $('#ruler').innerHTML=Array.from({length:proj.duration+1},(_,i)=>`<span>${i}s</span>`).join('');
  $('#tracks').innerHTML=`
   <div class="track"><label>Video</label><div class="lane"><div class="clip video" data-p="efek">${THEMES[proj.theme]}</div></div></div>
   <div class="track"><label>Teks</label><div class="lane"><div class="clip teks" data-p="teks">${esc(proj.title)}</div></div></div>
   <div class="track"><label>Stiker</label><div class="lane"><div class="clip stiker" data-p="stiker">${proj.sticker}</div></div></div>
   <div class="track"><label>Audio</label><div class="lane"><div class="clip audio" data-p="audio">${proj.audio==='tanpa'?'Tanpa audio':'Nada '+proj.audio+' (dibuat FFmpeg)'}</div></div></div>`;
  $$('.clip').forEach(c=>c.onclick=()=>openPanel(c.dataset.p));
  setTime(curT);save();
}
function esc(s){return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
function setTime(t){
  curT=Math.max(0,Math.min(proj.duration,t));
  $('#time-cur').textContent=fmt(curT);
  $('#pv-bar-fill').style.width=(curT/proj.duration*100)+'%';
  const tl=$('#timeline'),lane=tl.querySelector('.lane');
  if(lane){const r=lane.getBoundingClientRect(),tr=tl.getBoundingClientRect();
    $('#playhead').style.left=(r.left-tr.left+curT/proj.duration*r.width)+'px'}
}
function tick(now){if(!playing)return;const t=(now-t0)/1000;if(t>=proj.duration){setTime(proj.duration);pause();return}setTime(t);raf=requestAnimationFrame(tick)}
function play(){playing=true;$('#ic-play').hidden=true;$('#ic-pause').hidden=false;$('#preview').classList.add('playing');t0=performance.now()-curT*1000;raf=requestAnimationFrame(tick)}
function pause(){playing=false;$('#ic-play').hidden=false;$('#ic-pause').hidden=true;cancelAnimationFrame(raf)}
$('#btn-play').onclick=()=>{if(playing)pause();else{if(curT>=proj.duration)setTime(0);play()}};
$('#timeline').addEventListener('pointerdown',e=>{
  const lane=e.target.closest('.lane')||$('#timeline .lane');if(!lane)return;
  const r=lane.getBoundingClientRect();pause();setTime((e.clientX-r.left)/r.width*proj.duration)});
/* Beranda */
$('#templates').innerHTML=TEMPLATES.map((t,i)=>`<button class="tpl theme-${t.theme}" data-i="${i}">${t.name}<small>${t.desc}</small></button>`).join('');
$$('.tpl').forEach(b=>b.onclick=()=>{Object.assign(proj,TEMPLATES[b.dataset.i],{name:TEMPLATES[b.dataset.i].name,customHtml:''});curT=0;apply();show('editor')});
function renderProjects(){
  const list=[proj,...TEMPLATES.slice(0,3).map(t=>({...t,name:t.name}))];
  $('#projects').innerHTML=list.map((p,i)=>`<button class="proj" data-i="${i}"><span class="thumb theme-${p.theme}">${esc((p.title||'A')[0])}</span><strong>${esc(p.name)}</strong><small>9:16 · ${p.duration||4} detik</small></button>`).join('');
  $$('.proj').forEach(b=>b.onclick=()=>{if(+b.dataset.i>0)Object.assign(proj,TEMPLATES[b.dataset.i-1],{name:TEMPLATES[b.dataset.i-1].name,customHtml:''});curT=0;apply();show('editor')});
}
$('#btn-new').onclick=()=>{proj={name:'Proyek baru',title:'Judul Video',sub:'Subjudul yang menarik perhatian',badge:'BARU',theme:'ungu',sticker:'bintang',audio:'ceria',duration:4,customHtml:''};curT=0;apply();show('editor')};
$('#btn-ai').onclick=()=>{
  const p=$('#ai-prompt').value.trim();if(!p)return toast('Tulis prompt dulu');
  const low=p.toLowerCase();
  proj.theme=low.includes('ungu')?'ungu':low.includes('biru')||low.includes('laut')?'laut':low.includes('hitam')?'hitam':low.includes('kuning')||low.includes('senja')?'sunset':'koral';
  proj.sticker=low.includes('musik')||low.includes('lagu')?'musik':low.includes('roket')?'roket':low.includes('cinta')?'hati':'petir';
  proj.title=p.replace(/^(buat|bikin)\s+(video\s+)?/i,'').split(/[,.;]/)[0].slice(0,42);
  proj.title=proj.title.charAt(0).toUpperCase()+proj.title.slice(1);
  proj.sub='Dibuat dari prompt: '+p.slice(0,60);proj.badge='AI';proj.name=proj.title;proj.customHtml='';
  curT=0;apply();show('editor');toast('Video dibuat dari prompt')};
$('#btn-back').onclick=()=>{pause();save();show('home')};
$('#proj-name').onchange=save;
/* Panel */
const PANELS={
 teks:{title:'Teks',html:()=>`
   <div class="field"><label>Judul besar</label><input id="f-title" value="${esc(proj.title)}"></div>
   <div class="field"><label>Subjudul</label><input id="f-sub" value="${esc(proj.sub)}"></div>
   <div class="field"><label>Lencana</label><input id="f-badge" value="${esc(proj.badge)}"></div>`,
  bind:()=>{['title','sub','badge'].forEach(k=>$('#f-'+k).oninput=e=>{proj[k]=e.target.value;proj.customHtml='';apply()})}},
 stiker:{title:'Stiker',html:()=>`<div class="stickers">${Object.entries(STICKERS).map(([k,v])=>`<button data-k="${k}" class="${proj.sticker===k?'on':''}" aria-label="${k}">${v}</button>`).join('')}</div>`,
  bind:()=>$$('.stickers button').forEach(b=>b.onclick=()=>{proj.sticker=b.dataset.k;proj.customHtml='';apply();openPanel('stiker')})},
 efek:{title:'Efek & latar',html:()=>`<div class="swatches">${Object.keys(THEMES).map(k=>`<button class="swatch theme-${k} ${proj.theme===k?'on':''}" data-k="${k}" aria-label="${THEMES[k]}"></button>`).join('')}</div>
   <p class="muted small">Tema terpilih: <strong>${THEMES[proj.theme]}</strong>. Animasi teks, lencana, dan stiker ikut ter-render Bloodmotion.</p>`,
  bind:()=>$$('.swatch').forEach(b=>b.onclick=()=>{proj.theme=b.dataset.k;proj.customHtml='';apply();openPanel('efek')})},
 audio:{title:'Audio',html:()=>`<div class="chips">${[['ceria','Nada ceria'],['tenang','Nada tenang'],['tanpa','Tanpa audio']].map(([k,v])=>`<button class="chip ${proj.audio===k?'on':''}" data-k="${k}">${v}</button>`).join('')}</div>
   <p class="muted small">Nada latar dibuat backend dengan FFmpeg lalu dicampur Bloodmotion ke MP4. Lagu berhak cipta tidak dibundel.</p>`,
  bind:()=>$$('#sheet-body .chip').forEach(b=>b.onclick=()=>{proj.audio=b.dataset.k;apply();openPanel('audio')})},
 ai:{title:'AI & impor kode',html:()=>`
   <div class="field"><label>Prompt video</label><textarea id="f-prompt" rows="2" placeholder="Promo aplikasi musik, teks besar ungu"></textarea></div>
   <button class="btn primary" id="f-gen">Buat dari prompt</button>
   <div class="field"><label>Atau impor HTML/GSAP dari Capy / OpenCode / Kilo</label>
   <textarea id="f-html" rows="5" placeholder="Tempel index.html Bloodmotion (root data-width data-height data-duration)">${esc(proj.customHtml||'')}</textarea></div>
   <p class="muted small">HTML impor dirender apa adanya oleh Bloodmotion di backend lokal. Hanya render kode yang kamu percaya — Bloodmotion bukan sandbox.</p>`,
  bind:()=>{$('#f-gen').onclick=()=>{$('#ai-prompt').value=$('#f-prompt').value;$('#btn-ai').click();closeSheet()};
   $('#f-html').onchange=e=>{proj.customHtml=e.target.value.trim();save();toast(proj.customHtml?'HTML impor siap diekspor':'HTML impor dihapus')}}},
 ekspor:{title:'Ekspor',html:()=>`
   <div class="chips">${[3,4,5].map(d=>`<button class="chip ${proj.duration===d?'on':''}" data-d="${d}">${d} detik</button>`).join('')}
   <span class="chip on">720×1280</span><span class="chip on">MP4</span></div>
   <button class="btn primary" id="f-render" style="padding:14px">Render dengan Bloodmotion</button>
   <div class="progress" id="f-prog-wrap" hidden><span id="f-prog"></span></div>
   <p class="muted small" id="f-status">Render berjalan di backend lokal (Bloodmotion CLI + FFmpeg), bukan di HP.</p>
   <div id="f-result"></div>`,
  bind:()=>{$$('#sheet-body .chip[data-d]').forEach(b=>b.onclick=()=>{proj.duration=+b.dataset.d;curT=0;apply();openPanel('ekspor')});
   $('#f-render').onclick=render}}
};
function openPanel(name){
  const p=PANELS[name];if(!p)return;
  $$('.toolbar button').forEach(b=>b.classList.toggle('on',b.dataset.panel===name));
  $('#sheet-title').textContent=p.title;$('#sheet-body').innerHTML=p.html();$('#sheet').hidden=false;p.bind&&p.bind();
}
function closeSheet(){$('#sheet').hidden=true;$$('.toolbar button').forEach(b=>b.classList.remove('on'))}
$$('.toolbar button').forEach(b=>b.onclick=()=>openPanel(b.dataset.panel));
$('#sheet-close').onclick=closeSheet;
$('#btn-export-top').onclick=()=>openPanel('ekspor');
async function render(){
  const btn=$('#f-render'),st=$('#f-status'),wrap=$('#f-prog-wrap'),bar=$('#f-prog');
  btn.disabled=true;wrap.hidden=false;bar.style.width='4%';st.textContent='Mengirim proyek ke backend…';
  try{
    const r=await fetch('/api/render',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(proj)});
    const job=await r.json();if(!r.ok)throw new Error(job.error||('HTTP '+r.status));
    for(;;){
      await new Promise(s=>setTimeout(s,700));
      const j=await (await fetch('/api/jobs/'+job.id)).json();
      bar.style.width=Math.max(4,j.progress||0)+'%';
      st.textContent=j.status==='done'?'Selesai.':j.status==='error'?'Gagal: '+j.error:`Merender… ${Math.round(j.progress||0)}% ${j.message||''}`;
      if(j.status==='done'){
        $('#f-result').innerHTML=`<video class="result" controls playsinline src="${j.url}"></video>
          <a class="btn primary" href="${j.url}" download style="display:inline-block;margin-top:10px;text-decoration:none">Unduh MP4 (${(j.bytes/1024).toFixed(0)} KB)</a>`;
        toast('Ekspor selesai');break}
      if(j.status==='error')throw new Error(j.error);
    }
  }catch(e){st.textContent='Gagal: '+e.message+' — pastikan backend AsterVideo berjalan.'}
  btn.disabled=false;
}
/* PWA */
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installEvt=e;$('#btn-install').hidden=false});
$('#btn-install').onclick=async()=>{if(installEvt){installEvt.prompt();await installEvt.userChoice;$('#btn-install').hidden=true}};
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
fetch('/api/health').then(r=>r.json()).then(h=>{
  $('#engine-note').textContent=h.bloodmotion?`Mesin render siap: Bloodmotion ${h.version} + FFmpeg di backend lokal.`:'Backend jalan, tetapi binary Bloodmotion belum ditemukan — lihat README.';
}).catch(()=>{$('#engine-note').textContent='Mode offline / tanpa backend: editor tetap bisa dipakai, ekspor butuh backend lokal.'});
apply();renderProjects();
if(location.hash==='#editor')show('editor');
