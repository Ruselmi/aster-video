'use strict';
/* Backend: PWA dari server = relatif. APK file:// tidak punya origin server,
   jadi alamat backend PC/LAN disimpan pengguna (tab Download). */
const apiBase=()=>{const v=(localStorage.getItem('astervideo-backend')||'').trim().replace(/\/$/,'');
  return v||(location.protocol==='file:'?'http://127.0.0.1:8799':'')};
const api=u=>apiBase()+u;
const apiUrl=u=>u&&u.startsWith('/')?api(u):u;
/* Simpan berkas buatan JS. Di APK (WebView) blob: tidak bisa diunduh browser,
   jadi kirim ke bridge Android (AsterNative.saveBase64) bila tersedia. */
async function saveBlobFile(name, blob){
  if(window.AsterNative&&window.AsterNative.saveBase64){
    try{
      const u8=new Uint8Array(await blob.arrayBuffer());let bin='';
      for(let i=0;i<u8.length;i+=0x8000)bin+=String.fromCharCode.apply(null,u8.subarray(i,i+0x8000));
      const res=window.AsterNative.saveBase64(name, blob.type||'', btoa(bin));
      toast(res&&res.startsWith('ok')?'Tersimpan di folder Download: '+name:'Gagal simpan: '+res);
      return;
    }catch(e){toast('Gagal simpan: '+e.message);return}
  }
  const url=URL.createObjectURL(blob);const a=document.createElement('a');
  a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),8000);
}
document.addEventListener('click',ev=>{
  const a=ev.target&&ev.target.closest?ev.target.closest('a[download]'):null;
  if(!a)return;
  const href=a.getAttribute('href')||'';
  if(href.startsWith('blob:')||href.startsWith('data:')){
    ev.preventDefault();
    fetch(href).then(r=>r.blob()).then(b=>saveBlobFile(a.getAttribute('download')||'astervideo-file',b))
      .catch(e=>toast('Gagal menyimpan: '+e.message));
  }
},true);
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const THEMES={ungu:'Ungu Nebula',koral:'Koral Pop',laut:'Laut Dalam',hitam:'Hitam Elegan',sunset:'Senja Emas'};
const TRANSITIONS={fade:'Fade',slide:'Slide',zoom:'Zoom',whip:'Whip Pan',glitch:'Glitch',blur:'Blur',none:'Tanpa'};
const FILTERS={none:'Asli',vivid:'Vivid',hangat:'Hangat',dingin:'Dingin',mono:'Mono',retro:'Retro'};
const STICKERS={
 bintang:'<svg viewBox="0 0 100 100"><path d="M50 5l13 30 32 3-24 21 7 31-28-17-28 17 7-31L5 38l32-3z" fill="#fde68a" stroke="#f59e0b" stroke-width="4"/></svg>',
 hati:'<svg viewBox="0 0 100 100"><path d="M50 88C20 62 8 44 8 29 8 15 18 6 30 6c9 0 16 5 20 12C54 11 61 6 70 6c12 0 22 9 22 23 0 15-12 33-42 59z" fill="#fb7185"/></svg>',
 petir:'<svg viewBox="0 0 100 100"><path d="M55 4L18 56h24L34 96l42-56H50z" fill="#facc15" stroke="#eab308" stroke-width="3"/></svg>',
 musik:'<svg viewBox="0 0 100 100"><path d="M38 78V22l42-8v52" fill="none" stroke="#22d3ee" stroke-width="7" stroke-linejoin="round"/><circle cx="28" cy="78" r="12" fill="#22d3ee"/><circle cx="70" cy="66" r="12" fill="#22d3ee"/></svg>',
 roket:'<svg viewBox="0 0 100 100"><path d="M50 4c16 12 24 30 24 50l-24 14L26 54C26 34 34 16 50 4z" fill="#e4e4e7"/><circle cx="50" cy="36" r="10" fill="#38bdf8"/><path d="M26 54L10 76l18-4M74 54l16 22-18-4M42 72c0 12 4 18 8 24 4-6 8-12 8-24z" fill="#fb7185"/></svg>'};
const TEMPLATES=[
 {name:'Promo Produk',desc:'Diskon besar',theme:'koral',title:'DISKON 50%',sub:'Hari ini saja, jangan sampai kehabisan',badge:'PROMO',sticker:'petir',audio:'ceria',transition:'whip'},
 {name:'Lirik Musik',desc:'Status lagu',theme:'ungu',title:'Lagu Favoritku',sub:'Putar terus, jangan berhenti',badge:'MUSIK',sticker:'musik',audio:'ceria',transition:'zoom'},
 {name:'Quotes',desc:'Kata motivasi',theme:'hitam',title:'Terus Melangkah',sub:'Sedikit demi sedikit, lama-lama jadi bukit',badge:'MOTIVASI',sticker:'bintang',audio:'tenang',transition:'fade'},
 {name:'Info Baru',desc:'Kabar baru',theme:'laut',title:'Kabar Gembira',sub:'Ada yang baru untuk kamu semua',badge:'BARU',sticker:'roket',audio:'ceria',transition:'slide'}];
const DEFAULT={name:'Video pertamaku',title:'Judul Video',sub:'Subjudul yang menarik perhatian',badge:'BARU',theme:'ungu',sticker:'bintang',audio:'ceria',duration:6,ratio:'9:16',quality:'720p',transition:'fade',filter:'none',overlay:'none',speed:1,textAnim:'rise',cc:true,ccStyle:'pop',ccText:'',voiceText:'',voiceEngine:'arbo',voiceName:'',customHtml:'',scenes:null,media:'',autoUpload:null};
let proj={...DEFAULT,...(load()||{})};
let playing=false,t0=0,raf=0,curT=0,installEvt=null;
const chatOpt={ratio:'9:16',duration:6,style:'ungu',transition:'fade',template:''};
let aiEngine=localStorage.getItem('astervideo-ai')||'lokal';
const voiceOpt={engine:'arbo',voice:''};
function load(){try{return JSON.parse(localStorage.getItem('astervideo-proj'))}catch{return null}}
function save(){const n=$('#proj-name');if(n)proj.name=n.value;localStorage.setItem('astervideo-proj',JSON.stringify(proj));renderProjects()}
let saveTimer=0;function saveSoon(){clearTimeout(saveTimer);saveTimer=setTimeout(save,300)}
let toastTimer=0;function toast(m){const t=$('#toast');t.textContent=m;t.hidden=false;t.style.animation='none';void t.offsetWidth;t.style.animation='';clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.hidden=true,3200)}
function fmt(s){return '0:'+String(Math.floor(s)).padStart(2,'0')}
function esc(s){return String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
function show(view){$$('.view').forEach(v=>v.classList.toggle('active',v.id==='view-'+view));document.body.dataset.view=view;location.hash=view;$$('.mode-tabs button').forEach(b=>{const on=b.dataset.go===view;b.classList.toggle('on',on);if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
  if(view==='editor')requestAnimationFrame(()=>setTime(curT));
  const onTab=document.querySelector('#view-'+view+' .mode-tabs .on');
  if(onTab)onTab.scrollIntoView({block:'nearest',inline:'center'});
  if(view==='download'){loadDownloads();loadToolStatus()}if(view==='ai')loadAi();if(view==='voice')loadVoiceStatus();if(view==='ffmpeg')loadFfmpegStatus();if(view==='debug')loadDebug();closeSidebar()}
$$('[data-go]').forEach(b=>b.onclick=()=>show(b.dataset.go));
function chips(el,items,val,cb){el.innerHTML=items.map(([k,v])=>`<button class="chip ${String(val)===String(k)?'on':''}" data-k="${k}" aria-pressed="${String(val)===String(k)}">${v}</button>`).join('');
  el.querySelectorAll('.chip').forEach(b=>b.onclick=()=>cb(b.dataset.k))}
/* ===== Editor apply ===== */
function captionsLocal(text,dur){const w=String(text||'').replace(/\s+/g,' ').trim().split(' ').filter(Boolean);if(!w.length)return[];
  const ch=[];for(let i=0;i<w.length;i+=5)ch.push(w.slice(i,i+5).join(' '));const e=dur/ch.length;
  return ch.map((t,i)=>({start:i*e,end:(i+1)*e,text:t}))}
function apply(){
  $('#proj-name').value=proj.name;$('#pv-title').textContent=proj.title;$('#pv-sub').textContent=proj.sub;
  $('#pv-badge').textContent=proj.badge;$('#pv-sticker').innerHTML=STICKERS[proj.sticker]||'';
  const pv=$('#preview');
  pv.className='preview theme-'+proj.theme+(playing?' playing':'')+(proj.ratio==='16:9'?' wide':proj.ratio==='1:1'?' square':'');
  pv.dataset.filter=proj.filter;pv.dataset.overlay=proj.overlay;pv.dataset.anim=proj.textAnim||'rise';
  $('#pv-cc').style.display=proj.cc?'':'none';
  $('#pv-cc').className='pv-cc cc-'+proj.ccStyle;
  const mvid=$('#pv-media-vid'),mimg=$('#pv-media-img');
  if(mvid&&mimg){
    if(proj.media&&/\.(mp4|webm|mov|m4v)$/i.test(proj.media)){mimg.hidden=true;mvid.hidden=false;if(!mvid.src.includes(proj.media))mvid.src=apiUrl('/renders/uploads/'+proj.media);mvid.play().catch(()=>{})}
    else if(proj.media){mvid.hidden=true;mvid.removeAttribute('src');mimg.hidden=false;mimg.src=apiUrl('/renders/uploads/'+proj.media)}
    else {mvid.hidden=true;mvid.removeAttribute('src');mimg.hidden=true;mimg.removeAttribute('src')}
  }
  $('#time-dur').textContent=fmt(proj.duration);
  $('#ruler').innerHTML=Array.from({length:Math.round(proj.duration)+1},(_,i)=>`<span>${i}s</span>`).join('');
  $('#tracks').innerHTML=`
   <div class="track"><label>Video</label><div class="lane"><div class="clip video" data-p="media">${proj.media?'Klip: '+esc(proj.media):THEMES[proj.theme]+' · '+proj.ratio}</div></div></div>
   <div class="track"><label>Teks</label><div class="lane"><div class="clip teks" data-p="teks">${esc(proj.title)}</div></div></div>
   <div class="track"><label>Transisi</label><div class="lane"><div class="clip trans" data-p="transisi">${TRANSITIONS[proj.transition]}</div></div></div>
   <div class="track"><label>CC</label><div class="lane"><div class="clip ccclip" data-p="cc">${proj.cc?'CC '+proj.ccStyle:'CC mati'}</div></div></div>
   <div class="track"><label>Stiker</label><div class="lane"><div class="clip stiker" data-p="stiker">${proj.sticker}</div></div></div>
   <div class="track"><label>Audio</label><div class="lane"><div class="clip audio" data-p="audio">${proj.voiceText?'Narasi Voice Gen':proj.audio==='tanpa'?'Tanpa audio':'Nada '+proj.audio+' (FFmpeg)'}</div></div></div>`;
  $$('.clip').forEach(c=>c.onclick=()=>openPanel(c.dataset.p));
  setTime(curT);saveSoon();
}
function setTime(t){
  curT=Math.max(0,Math.min(proj.duration,t));
  $('#time-cur').textContent=fmt(curT);
  $('#pv-bar-fill').style.width=(curT/proj.duration*100)+'%';
  const caps=captionsLocal(proj.ccText||proj.voiceText||(proj.title+'. '+proj.sub),proj.duration);
  const cap=caps.find(c=>curT>=c.start&&curT<c.end)||caps[caps.length-1];
  if(cap)$('#pv-cc').innerHTML=`<span>${esc(cap.text)}</span>`;
  const tl=$('#timeline'),lane=tl.querySelector('.lane');
  if(lane){const r=lane.getBoundingClientRect(),tr=tl.getBoundingClientRect();
    $('#playhead').style.left=(r.left-tr.left+curT/proj.duration*r.width)+'px'}
}
function tick(now){if(!playing)return;const t=(now-t0)/1000*(proj.speed||1);if(t>=proj.duration){setTime(proj.duration);pause();return}setTime(t);raf=requestAnimationFrame(tick)}
function play(){playing=true;$('#ic-play').hidden=true;$('#ic-pause').hidden=false;$('#preview').classList.add('playing');t0=performance.now()-curT*1000/(proj.speed||1);raf=requestAnimationFrame(tick)}
function pause(){playing=false;$('#ic-play').hidden=false;$('#ic-pause').hidden=true;cancelAnimationFrame(raf)}
$('#btn-play').onclick=()=>{if(playing)pause();else{if(curT>=proj.duration)setTime(0);play()}};
let scrubbing=false;
function scrubTo(e){const lane=$('#timeline .lane');if(!lane)return;const r=lane.getBoundingClientRect();
  setTime((e.clientX-r.left)/r.width*proj.duration)}
$('#timeline').addEventListener('pointerdown',e=>{scrubbing=true;pause();
  try{e.currentTarget.setPointerCapture(e.pointerId)}catch{} scrubTo(e)});
$('#timeline').addEventListener('pointermove',e=>{if(scrubbing)scrubTo(e)});
['pointerup','pointercancel'].forEach(ev=>$('#timeline').addEventListener(ev,()=>scrubbing=false));
/* ===== Chat Mode ===== */
function renderChatOpts(){
  chips($('#opt-ratio'),[['9:16','9:16 Vertikal'],['16:9','16:9 Lebar'],['1:1','1:1 Kotak']],chatOpt.ratio,k=>{chatOpt.ratio=k;renderChatOpts()});
  chips($('#opt-dur'),[[4,'4 dtk'],[6,'6 dtk'],[10,'10 dtk'],[15,'15 dtk']],chatOpt.duration,k=>{chatOpt.duration=+k;renderChatOpts()});
  chips($('#opt-style'),Object.entries(THEMES),chatOpt.style,k=>{chatOpt.style=k;renderChatOpts()});
  chips($('#opt-trans'),Object.entries(TRANSITIONS).map(([k,v])=>[k,'Transisi '+v]),chatOpt.transition,k=>{chatOpt.transition=k;renderChatOpts()});
  chips($('#opt-template'),[['','Tanpa template'],...TEMPLATES.map(t=>[t.name,t.name])],chatOpt.template,k=>{chatOpt.template=k;renderChatOpts()});
}
function addMsg(html,cls='bot'){const d=document.createElement('div');d.className='msg '+cls;d.innerHTML=html;$('#chat-log').appendChild(d);d.scrollIntoView({behavior:'smooth',block:'end'});return d}
let chatSending=false,thinkMode=localStorage.getItem('astervideo-think')!=='0',skipPlan=false;
{const b=$('#btn-think');if(b){const paint=()=>{b.classList.toggle('on',thinkMode);b.setAttribute('aria-pressed',thinkMode)};paint();
 b.onclick=()=>{thinkMode=!thinkMode;localStorage.setItem('astervideo-think',thinkMode?'1':'0');paint();toast('Think Mode '+(thinkMode?'nyala':'mati'))}}}
async function planChat(prompt){
  const r=await fetch(api('/api/chat/plan'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({prompt})});
  const plan=await r.json();if(!r.ok)throw new Error(plan.error||r.status);
  const d=plan.draft;
  const field=(k,label,val)=>`<div class="field"><label>${label}</label><input data-draft="${k}" value="${esc(val??'')}"></div>`;
  const card=addMsg(`
    ${thinkMode?`<div class="think-box"><strong>Think Mode — rencana</strong>${plan.think.map(x=>`<div>${esc(x)}</div>`).join('')}</div>`:''}
    ${plan.questions.length?`<p><strong>Sebelum generate, lengkapi dulu ya:</strong></p>${plan.questions.map(q=>`<div class="muted small">• ${esc(q.tanya)}</div>`).join('')}`:'<p><strong>Draf lengkap.</strong> Cek lalu Generate.</p>'}
    <h3>Draf metadata (bisa diedit)</h3>
    ${field('tema','Tema',d.tema)}${field('judul','Judul',d.judul)}${field('isi','Isi / naskah',d.isi)}
    ${field('suara','Suara (narasi/musik/tanpa)',d.suara)}${field('ttsModel','Model TTS (arbo/tutur/supertonic)',d.ttsModel)}
    ${field('ttsVoice','Suara TTS (nina/omar/F1..M5)',d.ttsVoice)}${field('musik','Musik (ceria/tenang/tanpa)',d.musik)}
    ${field('ratio','Rasio (9:16/16:9/1:1)',d.ratio)}${field('duration','Durasi detik',d.duration)}
    ${field('gaya','Gaya (ungu/koral/laut/senja)',d.gaya)}${field('cc','CC (pop/karaoke/neon/minimal/tanpa)',d.cc)}
    ${field('transisi','Transisi (fade/slide/zoom/whip/glitch/blur)',d.transisi)}
    <button class="btn primary big" data-generate>Generate</button>`);
  card.querySelector('[data-generate]').onclick=()=>{
    const g={};card.querySelectorAll('[data-draft]').forEach(i=>g[i.dataset.draft]=i.value.trim());
    chatOpt.ratio=g.ratio||chatOpt.ratio;chatOpt.duration=+g.duration||6;chatOpt.style=g.gaya||chatOpt.style;chatOpt.transition=g.transisi||chatOpt.transition;
    proj={...proj,title:g.judul||proj.title,sub:g.isi||proj.sub,theme:g.gaya||proj.theme,
      ccText:g.cc==='tanpa'?'':(g.isi||''),cc:g.cc!=='tanpa',ccStyle:['pop','karaoke','neon','minimal'].includes(g.cc)?g.cc:'pop',
      voiceText:g.suara==='narasi'?(g.isi||''):'',voiceEngine:g.ttsModel||'arbo',voiceName:g.ttsVoice||'',
      audio:g.musik||'ceria',ratio:chatOpt.ratio,duration:chatOpt.duration,transition:chatOpt.transition};
    saveVersion('draf: '+(g.judul||prompt.slice(0,40)));
    skipPlan=true;$('#chat-prompt').value=(g.judul?g.judul+'. ':'')+(g.isi||prompt);$('#btn-chat-send').click();
  };
}
$('#btn-chat-send').onclick=async()=>{
  if(chatSending)return;
  const prompt=$('#chat-prompt').value.trim();if(!prompt)return toast('Tulis prompt dulu');
  chatSending=true;$('#btn-chat-send').disabled=true;
  addMsg(esc(prompt),'user');saveHistory(prompt);
  if(!skipPlan){chatSending=true;$('#btn-chat-send').disabled=true;
    try{await planChat(prompt)}catch(e){addMsg('Gagal membuat rencana: '+esc(e.message)+' — backend lokal belum jalan.')}
    chatSending=false;$('#btn-chat-send').disabled=false;$('#chat-prompt').value='';autoGrow();return}
  skipPlan=false;
  const greet=$('#chat-greet');if(greet)greet.hidden=true;
  $('#chat-prompt').value='';autoGrow();
  const wait=addMsg('<span class="typing">Membuat video</span>');
  try{
    const r=await fetch(api('/api/chat'),{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({prompt,...chatOpt,engine:aiEngine})});
    const j=await r.json();if(!r.ok)throw new Error(j.error||r.status);
    proj={...DEFAULT,...j.project,quality:proj.quality||'720p'};curT=0;apply();
    wait.innerHTML=`<div class="result-card theme-${proj.theme}">
      <div class="rc-badge">${esc(proj.badge)}</div><div class="rc-sticker">${STICKERS[proj.sticker]||''}</div>
      <strong>${esc(proj.title)}</strong><small>${esc(proj.sub)}</small>
      <small>${proj.ratio} · ${proj.duration} dtk · transisi ${TRANSITIONS[proj.transition]} · CC nyala</small></div>
      <p class="muted small typing" data-note="${esc(j.note)}"></p>
      <div class="row"><button class="btn primary" id="chat-export">Export</button>
      <button class="btn" id="chat-edit">Edit di Editor</button></div>
      <div class="chips" id="chat-quality"></div><div id="chat-result"></div>`;
    const drawQuality=()=>chips(wait.querySelector('#chat-quality'),
      [['720p','720p'],['1080p','1080p'],['2k','2K'],['4k','4K']],proj.quality,
      k=>{proj.quality=k;save();drawQuality()});
    drawQuality();
    typeNote(wait.querySelector('[data-note]'));
    wait.querySelector('#chat-edit').onclick=()=>show('editor');
    wait.querySelector('#chat-export').onclick=()=>openExportDialog();
  }catch(e){wait.innerHTML='Gagal: '+esc(e.message)+' — backend lokal belum jalan, editor tetap bisa dipakai.';
    proj={...DEFAULT,name:prompt.slice(0,30),title:prompt.slice(0,42),sub:prompt,ratio:chatOpt.ratio,duration:chatOpt.duration,theme:chatOpt.style,transition:chatOpt.transition,ccText:prompt};
    curT=0;apply()}
  chatSending=false;$('#btn-chat-send').disabled=false;
};
/* ===== Beranda template/proyek ===== */
$('#templates').innerHTML=TEMPLATES.map((t,i)=>`<button class="tpl theme-${t.theme}" data-i="${i}">${t.name}<small>${t.desc}</small></button>`).join('');
$$('.tpl').forEach(b=>b.onclick=()=>{proj={...DEFAULT,...proj,...TEMPLATES[b.dataset.i],name:TEMPLATES[b.dataset.i].name,customHtml:'',scenes:null};curT=0;apply();show('editor')});
function renderProjects(){
  const el=$('#projects');if(!el)return;
  const list=[proj,...TEMPLATES.slice(0,3).map(t=>({...t,name:t.name}))];
  el.innerHTML=list.map((p,i)=>`<button class="proj" data-i="${i}"><span class="thumb theme-${p.theme}">${esc((p.title||'A')[0])}</span><strong>${esc(p.name)}</strong><small>${p.ratio||'9:16'} · ${p.duration||6} detik</small></button>`).join('');
  el.querySelectorAll('.proj').forEach(b=>b.onclick=()=>{if(+b.dataset.i>0)proj={...DEFAULT,...proj,...TEMPLATES[b.dataset.i-1],name:TEMPLATES[b.dataset.i-1].name,customHtml:'',scenes:null};curT=0;apply();show('editor')});
}
$('#btn-back').onclick=()=>{pause();save();show('chat')};
$('#proj-name').onchange=save;
/* ===== Panel editor ===== */
const PANELS={
 teks:{title:'Teks & animasi',html:()=>`
   <div class="field"><label>Judul besar</label><input id="f-title" value="${esc(proj.title)}"></div>
   <div class="field"><label>Subjudul</label><input id="f-sub" value="${esc(proj.sub)}"></div>
   <div class="field"><label>Lencana</label><input id="f-badge" value="${esc(proj.badge)}"></div>
   <label class="muted small">Animasi teks masuk</label><div class="chips" id="f-textanim"></div>`,
  bind:()=>{['title','sub','badge'].forEach(k=>$('#f-'+k).oninput=e=>{proj[k]=e.target.value;proj.customHtml='';proj.scenes=null;apply()});
   chips($('#f-textanim'),[['rise','Naik'],['zoom','Zoom'],['slide','Geser'],['bounce','Memantul'],['type','Ketik']],proj.textAnim,k=>{proj.textAnim=k;apply();openPanel('teks')})}},
 cc:{title:'CC / Subtitle',html:()=>`
   <div class="chips" id="f-cc-on"></div>
   <div class="field"><label>Teks caption (kosong = dari judul/narasi)</label>
   <textarea id="f-cctext" rows="3" placeholder="${esc(proj.title)}. ${esc(proj.sub)}">${esc(proj.ccText)}</textarea></div>
   <label class="muted small">Gaya caption</label><div class="chips" id="f-ccstyle"></div>
   <div id="f-cc-list" class="cc-list"></div>
   <button class="btn" id="f-srt">Unduh file SRT</button>
   <p class="muted small">CC di-burn-in ke MP4 saat ekspor dan file .srt ikut dibuat backend.</p>`,
  bind:()=>{const draw=()=>{const caps=captionsLocal(proj.ccText||proj.voiceText||(proj.title+'. '+proj.sub),proj.duration);
     $('#f-cc-list').innerHTML=caps.map(c=>`<div><span>${c.start.toFixed(1)}–${c.end.toFixed(1)}s</span>${esc(c.text)}</div>`).join('')||'<p class="muted small">Belum ada teks caption.</p>'};
   chips($('#f-cc-on'),[['1','CC Nyala'],['0','CC Mati']],proj.cc?'1':'0',k=>{proj.cc=k==='1';apply();openPanel('cc')});
   chips($('#f-ccstyle'),[['pop','Pop'],['karaoke','Karaoke kuning'],['neon','Neon'],['minimal','Minimal']],proj.ccStyle,k=>{proj.ccStyle=k;apply();openPanel('cc')});
   $('#f-cctext').oninput=e=>{proj.ccText=e.target.value;apply();draw()};draw();
   $('#f-srt').onclick=async()=>{try{const j=await (await fetch(api('/api/captions'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:proj.ccText||proj.voiceText||(proj.title+'. '+proj.sub),duration:proj.duration})})).json();
     await saveBlobFile('captions.srt', new Blob([j.srt],{type:'text/plain'}))}catch{toast('Backend belum jalan')}}}},
 transisi:{title:'Transisi antar-scene',html:()=>`
   <div class="trans-grid">${Object.entries(TRANSITIONS).map(([k,v])=>`<button class="trans-card ${proj.transition===k?'on':''}" data-k="${k}"><span class="trans-demo tr-${k}"></span>${v}</button>`).join('')}</div>
   <p class="muted small">Transisi ala CapCut diterapkan di tengah video (scene 1 → scene 2) dan ikut ter-render Bloodmotion: fade, slide, zoom, whip pan, glitch, blur.</p>`,
  bind:()=>$$('.trans-card').forEach(b=>b.onclick=()=>{proj.transition=b.dataset.k;apply();openPanel('transisi');toast('Transisi '+TRANSITIONS[proj.transition])})},
 stiker:{title:'Stiker SVG',html:()=>`<div class="stickers">${Object.entries(STICKERS).map(([k,v])=>`<button data-k="${k}" class="${proj.sticker===k?'on':''}" aria-label="${k}">${v}</button>`).join('')}</div>`,
  bind:()=>$$('.stickers button').forEach(b=>b.onclick=()=>{proj.sticker=b.dataset.k;proj.customHtml='';apply();openPanel('stiker')})},
 efek:{title:'Efek, filter, overlay, kecepatan',html:()=>`
   <label class="muted small">Latar tema</label>
   <div class="swatches">${Object.keys(THEMES).map(k=>`<button class="swatch theme-${k} ${proj.theme===k?'on':''}" data-k="${k}" aria-label="${THEMES[k]}"></button>`).join('')}</div>
   <label class="muted small">Filter</label><div class="chips" id="f-filter"></div>
   <label class="muted small">Overlay</label><div class="chips" id="f-overlay"></div>
   <label class="muted small">Kecepatan</label><div class="chips" id="f-speed"></div>
   <label class="muted small">Rasio</label><div class="chips" id="f-ratio"></div>`,
  bind:()=>{$$('.swatch').forEach(b=>b.onclick=()=>{proj.theme=b.dataset.k;proj.customHtml='';apply();openPanel('efek')});
   chips($('#f-filter'),Object.entries(FILTERS),proj.filter,k=>{proj.filter=k;apply();openPanel('efek')});
   chips($('#f-overlay'),[['none','Tanpa'],['vignette','Vignette'],['grain','Grain film'],['neon','Neon glow']],proj.overlay,k=>{proj.overlay=k;apply();openPanel('efek')});
   chips($('#f-speed'),[[0.5,'0.5× lambat'],[1,'1× normal'],[1.5,'1.5×'],[2,'2× cepat']],proj.speed,k=>{proj.speed=+k;apply();openPanel('efek')});
   chips($('#f-ratio'),[['9:16','9:16'],['16:9','16:9'],['1:1','1:1']],proj.ratio,k=>{proj.ratio=k;apply();openPanel('efek')})}},
 audio:{title:'Audio & Voice Gen',html:()=>`
   <div class="chips" id="f-audio"></div>
   <div class="field"><label>Narasi Voice Gen (kosong = nada FFmpeg)</label>
   <textarea id="f-voice" rows="2" placeholder="Teks yang dibacakan AsterTTS, sekaligus jadi CC">${esc(proj.voiceText)}</textarea></div>
   <div class="chips" id="f-vengine"></div>
   <button class="btn" id="f-voice-go">Buka Voice Gen</button>
   <p class="muted small">Narasi dibuat AsterTTS lokal (Arbo/Tutur/Supertonic) saat ekspor, dicampur ke MP4.</p>`,
  bind:()=>{chips($('#f-audio'),[['ceria','Nada ceria'],['tenang','Nada tenang'],['tanpa','Tanpa audio']],proj.audio,k=>{proj.audio=k;apply();openPanel('audio')});
   chips($('#f-vengine'),[['arbo','Arbo'],['tutur','Tutur Nina'],['supertonic','Supertonic F1']],proj.voiceEngine,k=>{proj.voiceEngine=k;proj.voiceName=k==='tutur'?'nina':k==='supertonic'?'F1':'';apply();openPanel('audio')});
   $('#f-voice').oninput=e=>{proj.voiceText=e.target.value;apply()};
   $('#f-voice-go').onclick=()=>{closeSheet();show('voice')}}},
 ai:{title:'AI & impor kode',html:()=>`
   <p class="muted small">Mesin terpilih: <strong>${esc(aiEngine)}</strong>. Ganti di tab Mesin AI.</p>
   <button class="btn" id="f-ai-go">Pilih Mesin AI</button>
   <div class="field"><label>Impor HTML/GSAP dari Capy / OpenCode / Kilo</label>
   <textarea id="f-html" rows="5" placeholder="Tempel index.html Bloodmotion (root data-width data-height data-duration)">${esc(proj.customHtml||'')}</textarea></div>
   <p class="muted small">HTML impor dirender apa adanya. Hanya render kode yang kamu percaya — Bloodmotion bukan sandbox.</p>`,
  bind:()=>{$('#f-ai-go').onclick=()=>{closeSheet();show('ai')};
   $('#f-html').onchange=e=>{proj.customHtml=e.target.value.trim();save();toast(proj.customHtml?'HTML impor siap diekspor':'HTML impor dihapus')}}},
 media:{title:'Klip media (video/foto dari galeri)',html:()=>`
   <p class="muted small">Pilih video/foto dari galeri — dipakai sebagai latar render lokal FFmpeg (cover penuh W×H). Bloodmotion mengabaikan klip ini dan tetap memakai template HTML.</p>
   <div class="field"><label>File video/foto</label><input type="file" id="f-media-file" accept="video/*,image/*"></div>
   <p class="muted small" id="f-media-name">${proj.media?esc(proj.media):'Belum ada klip media.'}</p>
   ${proj.media?'<button class="btn" id="f-media-clear">Hapus klip media</button>':''}`,
  bind:()=>{
   const inp=$('#f-media-file');
   inp.onchange=async()=>{const file=inp.files[0];if(!file)return;
     $('#f-media-name').textContent='Mengunggah '+file.name+'…';
     try{const j=await (await fetch(api('/api/ffmpeg/upload?name='+encodeURIComponent(file.name)),{method:'POST',body:file})).json();
       if(j.error)throw new Error(j.error);
       proj.media=j.file;apply();openPanel('media');toast('Klip media dipasang: '+file.name);
     }catch(e){$('#f-media-name').textContent='Gagal: '+e.message}};
   const clr=$('#f-media-clear');if(clr)clr.onclick=()=>{proj.media='';apply();openPanel('media');toast('Klip media dihapus')};
  }},
 ekspor:{title:'Ekspor',html:()=>`
   <label class="muted small">Resolusi (nyata, diteruskan ke Bloodmotion)</label>
   <div class="chips" id="f-quality"></div>
   <label class="muted small">Durasi</label><div class="chips" id="f-dur"></div>
   <button class="btn primary big" id="f-render">Render dengan Bloodmotion</button>
   <div id="f-result"></div>
   <p class="muted small">720p/1080p/2K/4K sesuai rasio ${proj.ratio}. CC burn-in + file SRT ikut. Render di backend lokal, bukan di HP.</p>`,
  bind:()=>{chips($('#f-quality'),[['720p','720p'],['1080p','1080p'],['2k','2K'],['4k','4K']],proj.quality,k=>{proj.quality=k;apply();openPanel('ekspor')});
   chips($('#f-dur'),[4,6,10,15].map(d=>[d,d+' detik']),proj.duration,k=>{proj.duration=+k;curT=0;apply();openPanel('ekspor')});
   $('#f-render').onclick=e=>renderInto($('#f-result'),e.target)}}
};
function openPanel(name){
  const p=PANELS[name];if(!p)return;
  $$('.toolbar button').forEach(b=>b.classList.toggle('on',b.dataset.panel===name));
  $('#sheet-title').textContent=p.title;$('#sheet-body').innerHTML=p.html();$('#sheet').hidden=false;p.bind&&p.bind();
}
function closeSheet(){$('#sheet').hidden=true;$$('.toolbar button').forEach(b=>b.classList.remove('on'))}
$$('.toolbar button').forEach(b=>b.onclick=()=>openPanel(b.dataset.panel));
$('#sheet-close').onclick=closeSheet;
$('#btn-export-top').onclick=()=>openExportDialog();
async function renderInto(box,btn){
  btn.disabled=true;
  box.innerHTML=`<div class="progress"><span style="width:4%"></span></div><p class="muted small">Mengirim proyek ${proj.quality} ke backend…</p>`;
  const bar=box.querySelector('.progress span'),st=box.querySelector('p');
  try{
    const r=await fetch(api('/api/render'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(proj)});
    const job=await r.json();if(!r.ok)throw new Error(job.error||('HTTP '+r.status));
    for(let poll=0;;poll++){
      if(poll>900)throw new Error('Render terlalu lama (timeout 10 menit)');
      await new Promise(s=>setTimeout(s,700));
      const jr=await fetch(api('/api/jobs/'+job.id));
      const j=await jr.json();if(!jr.ok)throw new Error(j.error||('HTTP '+jr.status));
      bar.style.width=Math.max(4,j.progress||0)+'%';
      st.textContent=j.status==='done'?'Selesai.':j.status==='error'?'Gagal: '+j.error:`Merender ${j.width||''}×${j.height||''}… ${Math.round(j.progress||0)}% ${j.message||''}`;
      if(j.status==='done'){
        const up=j.upload?(j.upload.ok?`<p class="muted small">Auto upload: ✓ ${esc(j.upload.url)} (HTTP ${j.upload.status})</p>`:j.upload.error?`<p class="muted small">Auto upload gagal: ${esc(j.upload.error)}</p>`:`<p class="muted small">Auto upload gagal: HTTP ${j.upload.status} ${esc((j.upload.response||'').slice(0,120))}</p>`):'';
        box.innerHTML=`<video class="result" controls playsinline src="${apiUrl(j.url)}"></video>
          <p class="muted small">${j.width}×${j.height} · ${(j.bytes/1024).toFixed(0)} KB · transisi ${TRANSITIONS[proj.transition]} · CC ${proj.cc?'burn-in':'mati'}${j.engine?' · engine '+j.engine:''}</p>
          ${up}
          <div class="row"><a class="btn primary" href="${apiUrl(j.url)}" download style="text-decoration:none">Unduh MP4</a>
          <a class="btn" href="${apiUrl(j.srtUrl)}" download style="text-decoration:none">Unduh SRT</a></div>`;
        toast(j.upload?'Ekspor + upload selesai':'Ekspor selesai');break}
      if(j.status==='error')throw new Error(j.error);
    }
  }catch(e){st.textContent='Gagal: '+e.message+' — pastikan backend AsterVideo berjalan.'}
  btn.disabled=false;
}
/* ===== Download ===== */
const mb=b=>b==null?'—':(b/1048576).toFixed(1)+' MB';
async function loadDownloads(){
  const el=$('#download-list');el.innerHTML='<div class="skeleton" aria-label="Memuat katalog"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>';
  try{
    const j=await (await fetch(api('/api/downloads'))).json();
    el.innerHTML=j.packs.map(p=>`<div class="card"><strong>${esc(p.name)}</strong>
      <small>${esc(p.note)}</small><small>Lisensi: ${esc(p.license)}${p.rawBytes?` · sumber ${mb(p.rawBytes)}`:''}${p.zipBytes?` · .zip ${mb(p.zipBytes)}`:''}</small>
      <div class="row">${p.zipUrl?`<a class="btn primary" href="${apiUrl(p.zipUrl)}" download style="text-decoration:none">Unduh .zip</a>`:''}
      ${p.sumberAda&&!p.zipUrl?`<button class="btn primary" data-pack="${p.id}">Buat .zip zstd ekstrem</button>`:''}
      ${p.url?`<button class="btn primary" data-install="${p.id}">Install di app ini</button><a class="muted small" href="${p.url}" target="_blank" rel="noopener">sumber resmi ↗</a>`:''}
      ${!p.sumberAda&&!p.url?'<small class="muted">Model belum ada di mesin ini</small>':''}</div>
      <small class="muted" id="pack-${p.id}"></small></div>`).join('');
    bindInstallButtons(el);
    el.querySelectorAll('[data-pack]').forEach(b=>b.onclick=async()=>{
      b.disabled=true;b.textContent='Mengompres zstd -19…';
      try{const r=await fetch(api('/api/downloads/pack'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:b.dataset.pack})});
        const j=await r.json();if(!r.ok)throw new Error(j.error);
        document.querySelector('#pack-'+b.dataset.pack).textContent=`Selesai: ${mb(j.rawBytes)} → .zip ${mb(j.zipBytes)} · SHA-256 ${j.sha256.slice(0,16)}…`;
        loadDownloads();
      }catch(e){b.disabled=false;b.textContent='Gagal: '+e.message}});
  }catch{el.innerHTML='<p class="muted small">Backend belum jalan — katalog download butuh backend lokal.</p>'}
}
/* ===== Voice Gen ===== */
const VOICES={arbo:[['','Arbo bawaan']],tutur:[['nina','Nina wanita'],['omar','Omar pria']],
  supertonic:['F1','F2','F3','F4','F5','M1','M2','M3','M4','M5'].map(v=>[v,'Suara '+v])};
function renderVoiceOpts(){
  chips($('#voice-engine'),[['arbo','Arbo Nano Plus'],['tutur','Tutur Nina/Omar'],['supertonic','Supertonic 3']],voiceOpt.engine,
    k=>{voiceOpt.engine=k;voiceOpt.voice=VOICES[k][0][0];renderVoiceOpts()});
  chips($('#voice-name'),VOICES[voiceOpt.engine],voiceOpt.voice,k=>{voiceOpt.voice=k;renderVoiceOpts()});
}
async function loadVoiceStatus(){
  try{const j=await (await fetch(api('/api/voice/status'))).json();
    $('#voice-status').textContent=j.terpasang
      ?Object.values(j.engines).map(e=>`${e.label}: ${e.model?'model ada':'model belum ada'}`).join(' · ')
      :'AsterTTS belum terpasang di samping AsterVideo (set ASTER_TTS_DIR).';
  }catch{$('#voice-status').textContent='Backend belum jalan.'}
}
$('#voice-speed').oninput=e=>$('#voice-speed-val').textContent=(+e.target.value).toFixed(1)+'×';
$('#btn-voice-gen').onclick=async e=>{
  const text=$('#voice-text').value.trim();if(!text)return toast('Tulis teks narasi dulu');
  e.target.disabled=true;$('#voice-result').innerHTML='<p class="muted small">Membuat suara…</p>';
  try{
    const r=await fetch(api('/api/voice'),{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({text,engine:voiceOpt.engine,voice:voiceOpt.voice||undefined,speed:+$('#voice-speed').value})});
    const j=await r.json();if(!r.ok)throw new Error(j.error);
    $('#voice-result').innerHTML=`<audio controls src="${apiUrl(j.url)}" style="width:100%"></audio>
      <p class="muted small">${j.engine_used} · ${j.duration_s} detik · dibuat ${j.gen_time_s} detik · CC ${j.captions.length} baris</p>
      <div class="cc-list">${j.captions.map(c=>`<div><span>${c.start.toFixed(1)}–${c.end.toFixed(1)}s</span>${esc(c.text)}</div>`).join('')}</div>`;
  }catch(err){$('#voice-result').innerHTML='<p class="muted small">Gagal: '+esc(err.message)+'</p>'}
  e.target.disabled=false;
};
$('#btn-voice-use').onclick=()=>{proj.voiceText=$('#voice-text').value.trim();proj.ccText=proj.voiceText;
  proj.voiceEngine=voiceOpt.engine;proj.voiceName=voiceOpt.voice;proj.cc=true;apply();toast('Narasi + CC dipasang ke proyek');show('editor')};
/* ===== Mesin AI ===== */
async function loadAi(){
  const el=$('#ai-list');el.innerHTML='<div class="skeleton" aria-label="Memeriksa mesin AI"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>';
  try{
    const j=await (await fetch(api('/api/ai/status'))).json();
    el.innerHTML=j.engines.map(e=>`<div class="card ${aiEngine===e.id?'sel':''}"><strong>${esc(e.name)}</strong>
      <small>${esc(e.note)}</small><small>Status: ${esc(e.status)} · Lisensi: ${esc(e.license)}</small>
      <div class="row"><button class="btn ${aiEngine===e.id?'primary':''}" data-ai="${e.id}">${aiEngine===e.id?'Terpilih':'Pilih mesin ini'}</button>
      ${['opencode','capy','kilo','gemma','wicara'].includes(e.id)?`<button class="btn primary" data-install="${e.id}">Install di app ini</button>`:''}
      ${e.url?`<a class="muted small" href="${e.url}" target="_blank" rel="noopener">situs resmi ↗</a>`:''}</div>
      <small class="muted" data-install-result="${e.id}"></small></div>`).join('');
    bindInstallButtons(el);
    el.querySelectorAll('[data-ai]').forEach(b=>b.onclick=()=>{aiEngine=b.dataset.ai;localStorage.setItem('astervideo-ai',aiEngine);loadAi();toast('Mesin AI: '+aiEngine)});
  }catch{el.innerHTML='<p class="muted small">Backend belum jalan — status mesin butuh backend lokal.</p>'}
}
/* PWA penuh: install prompt, standalone, service worker network-first */
const isStandalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
function paintInstall(){
  const card=$('#install-card'),btn=$('#btn-install-2'),st=$('#install-status');
  if(isStandalone()){if(st)st.textContent='AsterVideo sudah terpasang dan berjalan standalone.';if(btn)btn.hidden=true;$('#btn-install').hidden=true;return}
  if(installEvt){$('#btn-install').hidden=false;if(btn){btn.hidden=false;btn.textContent='Pasang aplikasi'}}
  else if(btn){btn.textContent='Cara pasang';if(st)st.textContent='Di Chrome Android: menu ⋮ → "Pasang aplikasi" / "Tambahkan ke layar utama". Di iPhone Safari: Bagikan → "Tambah ke Layar Utama".'}
}
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installEvt=e;paintInstall()});
window.addEventListener('appinstalled',()=>{installEvt=null;paintInstall();toast('AsterVideo terpasang')});
async function doInstall(){
  if(!installEvt){show('download');toast('Ikuti petunjuk pasang di kartu PWA');return}
  installEvt.prompt();const c=await installEvt.userChoice;
  if(c.outcome==='accepted')installEvt=null;
  paintInstall();
}
$('#btn-install').onclick=doInstall;
const btnInstall2=$('#btn-install-2');if(btnInstall2)btnInstall2.onclick=doInstall;
paintInstall();
if('serviceWorker' in navigator){
  navigator.serviceWorker.register('sw.js').then(reg=>{
    reg.addEventListener('updatefound',()=>{
      const nw=reg.installing;if(!nw)return;
      nw.addEventListener('statechange',()=>{
        if(nw.state==='installed'&&navigator.serviceWorker.controller)toast('Versi baru siap — muat ulang untuk memakai');
      });
    });
  }).catch(()=>{});
}
/* Material 3 Expressive: warna dinamis + FAB */
function paintSeed(seed){
  document.documentElement.dataset.seed=seed;
  $$('#seed-row .seed').forEach(b=>b.classList.toggle('on',b.dataset.seed===seed));
  const colors={ungu:'#17121f',koral:'#1f1210',laut:'#0f141c',senja:'#1c140d'};
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta)meta.content=colors[seed]||colors.ungu;
}
paintSeed(localStorage.getItem('astervideo-seed')||'ungu');
$$('#seed-row .seed').forEach(b=>b.onclick=()=>{
  localStorage.setItem('astervideo-seed',b.dataset.seed);paintSeed(b.dataset.seed);
  toast('Warna dinamis: '+b.textContent.trim());
});
$('#fab-create').onclick=()=>{show('chat');const p=$('#chat-prompt');if(p)p.focus()};
let healthCache=null;
fetch(api('/api/health')).then(r=>r.json()).then(h=>{healthCache=h;
  $('#engine-note').textContent='AsterVideo AI · '+(h.bloodmotion?`Bloodmotion ${h.version}`:h.android?'render lokal HP (FFmpeg)':'render lokal FFmpeg');
  paintToolStatus();
}).catch(()=>{$('#engine-note').textContent='AsterVideo AI · offline'});
renderChatOpts();renderVoiceOpts();apply();renderProjects();
const start=new URLSearchParams(location.search).get('view')||(location.hash||'#chat').slice(1);
if(['chat','editor','download','voice','ai','ffmpeg','terminal','upgrade','debug'].includes(start))show(start);

/* ===== Chat ala ChatGPT: sidebar, riwayat, saran, streaming ===== */
function openSidebar(){$('#sidebar').classList.add('open');$('#side-overlay').hidden=false;renderHistory()}
function closeSidebar(){const sb=$('#sidebar');if(sb)sb.classList.remove('open');const ov=$('#side-overlay');if(ov)ov.hidden=true}
$('#btn-sidebar').onclick=openSidebar;
$('#btn-side-close').onclick=closeSidebar;
$('#side-overlay').onclick=closeSidebar;
function newChat(){$('#chat-log').innerHTML='';const g=$('#chat-greet');if(g)g.hidden=false;
  $('#chat-prompt').value='';closeSidebar();show('chat');$('#chat-prompt').focus()}
$('#btn-new-chat').onclick=newChat;
$('#btn-new-chat2').onclick=newChat;
function historyList(){try{return JSON.parse(localStorage.getItem('astervideo-history'))||[]}catch{return[]}}
function saveHistory(prompt){
  const list=[prompt,...historyList().filter(x=>x!==prompt)].slice(0,30);
  localStorage.setItem('astervideo-history',JSON.stringify(list));renderHistory();
}
function renderHistory(){
  const el=$('#chat-history');if(!el)return;
  const list=historyList();
  el.innerHTML=list.length?list.map(h=>`<button class="hist-item">${esc(h)}</button>`).join('')
    :'<p class="muted small">Belum ada riwayat chat.</p>';
  el.querySelectorAll('.hist-item').forEach(b=>b.onclick=()=>{
    $('#chat-prompt').value=b.textContent;closeSidebar();show('chat');autoGrow()});
}
const SUGGESTIONS=[
  'Promo RushTune musik kencang teks besar ungu',
  'Quotes motivasi hitam elegan CC karaoke',
  'Info produk baru biru laut transisi slide',
  'Lirik musik senja emas untuk status WA'];
$('#suggestions').innerHTML=SUGGESTIONS.map(t=>`<button class="sugg">${esc(t)}</button>`).join('');
$$('.sugg').forEach(b=>b.onclick=()=>{$('#chat-prompt').value=b.textContent;$('#btn-chat-send').click()});
function autoGrow(){const t=$('#chat-prompt');t.style.height='auto';t.style.height=Math.min(120,t.scrollHeight)+'px'}
$('#chat-prompt').addEventListener('input',autoGrow);
$('#chat-prompt').addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('#btn-chat-send').click()}});
$('#btn-opts').onclick=()=>{const o=$('#chat-opts');o.hidden=!o.hidden};
function typeNote(el){
  if(!el)return;const text=el.dataset.note||'';let i=0;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(reduced){el.textContent=text;el.classList.remove('typing');return}
  const iv=setInterval(()=>{el.textContent=text.slice(0,++i);
    if(i>=text.length){clearInterval(iv);el.classList.remove('typing')}},14);
}
renderHistory();

/* ===== Status alat di Download (asli dari backend) ===== */
function paintToolStatus(){
  if(!healthCache)return;
  const map={opencode:healthCache.opencode,capy:healthCache.capy,
    bloodmotion:healthCache.bloodmotion,ffmpeg:healthCache.ffmpeg,kilo:healthCache.kilo};
  $$('[data-tool-status]').forEach(el=>{
    const ok=map[el.dataset.toolStatus];
    if(el.dataset.toolStatus==='astervideo-linux')return; el.textContent=ok?'✓ terpasang di mesin ini':'belum terpasang — klik Install';
  });
}

/* Install alat DI DALAM app lewat backend — bukan membuka situs */
async function installTool(id,btn){
  const label=btn.textContent;btn.disabled=true;btn.textContent='Menjalankan installer resmi di terminal…';
  const slot=document.querySelector(`[data-install-result="${id}"]`)||document.querySelector(`[data-tool-status="${id}"]`);
  try{
    const r=await fetch(api('/api/tools/install'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id})});
    const j=await r.json();if(!r.ok)throw new Error(j.error||('HTTP '+r.status));
    const out=(j.output||'').trim().split('\n').slice(-3).join(' · ').slice(-200);
    const msg=(j.sudahAda?'✓ Sudah terpasang':j.jalan===false?'Installer resmi selesai, binary belum terdeteksi di PATH':'✓ Installer resmi selesai')+(j.versiOutput?' · '+j.versiOutput:'')+(out?' — '+out:'');
    if(slot)slot.textContent=msg;
    toast(msg);btn.textContent='✓ Installer resmi sudah dijalankan — klik lagi untuk ulang';
    loadToolStatus();
  }catch(e){
    if(slot)slot.textContent='Gagal install: '+e.message;
    toast('Gagal install '+id+': '+e.message);btn.textContent=label;
  }
  btn.disabled=false;
}
function bindInstallButtons(scope){
  (scope||document).querySelectorAll('[data-install]').forEach(b=>{
    if(b.dataset.bound)return;b.dataset.bound='1';
    b.onclick=()=>installTool(b.dataset.install,b);
  });
}
bindInstallButtons(document);
async function loadToolStatus(){
  try{healthCache=await (await fetch(api('/api/health'))).json();paintToolStatus()}
  catch{$$('[data-tool-status]').forEach(el=>el.textContent='backend belum jalan — status tidak diketahui')}
}

/* ===== Alat FFmpeg ===== */
const FF_OPS=[
  ['trim','Potong','trim'],['concat','Gabung','2 video'],['compress','Kompres','CRF'],
  ['resize','Resolusi','fps/bitrate'],['extract-audio','Ekstrak Audio','MP3'],
  ['add-music','Tambah Musik','file ke-2'],['watermark','Watermark','teks'],
  ['gif','Buat GIF','animasi'],['thumbnail','Thumbnail','JPG'],
  ['subtitle','Subtitle','burn-in CC'],['normalize','Normalisasi','audio'],
  ['speed','Kecepatan','0.25–4×']];
const FF_PARAMS={
  trim:[['start','Mulai (detik)','number',0],['duration','Durasi (detik)','number',5]],
  concat:[],compress:[['crf','CRF 0–51 (kecil=jernih)','number',28]],
  resize:[['width','Lebar px','number',720],['height','Tinggi px','number',1280],['fps','FPS','number',30],['bitrate','Bitrate kbps','number',2000]],
  'extract-audio':[['bitrate','Bitrate MP3 kbps','number',192]],
  'add-music':[['volume','Volume musik 0–2','number',0.5]],
  watermark:[['text','Teks watermark','text','AsterVideo'],['size','Ukuran font','number',36]],
  gif:[['fps','FPS GIF','number',12],['width','Lebar px','number',480]],
  thumbnail:[['at','Detik ke-','number',1]],
  subtitle:[['text','Teks caption','text','Halo ini caption AsterVideo'],['duration','Durasi caption (detik)','number',6]],
  normalize:[],speed:[['speed','Kecepatan ×','number',1.5]]};
let ffOp='trim',ffFile=null,ffFile2=null;
function renderFfOps(){
  $('#ff-ops').innerHTML=FF_OPS.map(([k,v,d])=>
    `<button class="ff-op ${ffOp===k?'on':''}" data-op="${k}">${v}<small>${d}</small></button>`).join('');
  $$('.ff-op').forEach(b=>b.onclick=()=>{ffOp=b.dataset.op;renderFfOps()});
  $('#ff-params').innerHTML=(FF_PARAMS[ffOp]||[]).map(([k,label,type,val])=>
    `<div class="field"><label>${label}</label><input data-ffp="${k}" type="${type}" value="${val}" ${type==='number'?'step="any"':''}></div>`).join('')
    ||'<p class="muted small">Tanpa parameter tambahan.</p>';
}
renderFfOps();
async function loadFfmpegStatus(){
  try{const j=await (await fetch(api('/api/ffmpeg/status'))).json();
    $('#ffmpeg-status').textContent=j.ffmpeg?('✓ '+j.version):'FFmpeg belum terpasang — buka tab Download.';
  }catch{$('#ffmpeg-status').textContent='Backend belum jalan — alat FFmpeg butuh backend lokal.'}
}
async function ffUpload(file){
  const r=await fetch(api('/api/ffmpeg/upload?name='+encodeURIComponent(file.name)),
    {method:'POST',body:file});
  const j=await r.json();if(!r.ok)throw new Error(j.error||r.status);return j;
}
$('#ff-input').addEventListener('change',e=>{if(!e.target.files[0])ffFile=null});
$('#ff-input2').addEventListener('change',e=>{if(!e.target.files[0])ffFile2=null});
$('#ff-use-example').onclick=async()=>{
  try{const j=await (await fetch(api('/api/ffmpeg/example'),{method:'POST'})).json();
    if(j.error)throw new Error(j.error);
    ffFile=j.file;ffFile2=null;$('#ff-input').value='';$('#ff-input2').value='';toast(`Contoh siap: ${j.duration.toFixed(1)} detik`);
  }catch(e){toast('Gagal: '+e.message)}
};
$('#ff-run').onclick=async e=>{
  const box=$('#ff-result');e.target.disabled=true;
  box.innerHTML='<p class="muted small">Mengunggah file…</p>';
  try{
    const f1=$('#ff-input').files[0],f2=$('#ff-input2').files[0];
    if(f1)ffFile=(await ffUpload(f1)).file;
    if(f2)ffFile2=(await ffUpload(f2)).file;
    if(!ffFile)throw new Error('Pilih file video utama atau pakai contoh bawaan');
    const params={};
    $$('[data-ffp]').forEach(i=>params[i.dataset.ffp]=i.type==='number'?+i.value:i.value);
    const r=await fetch(api('/api/ffmpeg'),{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({op:ffOp,input:ffFile,input2:ffFile2,params})});
    const job=await r.json();if(!r.ok)throw new Error(job.error||r.status);
    box.innerHTML=`<div class="progress"><span style="width:4%"></span></div><p class="muted small">FFmpeg ${ffOp}…</p>`;
    const bar=box.querySelector('.progress span'),st=box.querySelector('p');
    for(let poll=0;;poll++){
      if(poll>1000)throw new Error('FFmpeg terlalu lama (timeout 10 menit)');
      await new Promise(s=>setTimeout(s,600));
      const jr=await fetch(api('/api/jobs/'+job.id));
      const j=await jr.json();if(!jr.ok)throw new Error(j.error||('HTTP '+jr.status));
      bar.style.width=Math.max(4,j.progress||0)+'%';
      if(j.status==='done'){
        const media=apiUrl(j.url).endsWith('.mp3')?`<audio controls src="${apiUrl(j.url)}" style="width:100%"></audio>`
          :/\.(gif|jpg)$/.test(j.url)?`<img src="${apiUrl(j.url)}" style="width:100%;border-radius:14px" alt="Hasil FFmpeg">`
          :`<video class="result" controls playsinline src="${apiUrl(j.url)}"></video>`;
        box.innerHTML=`${media}<p class="muted small">Selesai: ${j.op} · ${(j.bytes/1024).toFixed(0)} KB${j.duration?` · ${j.duration.toFixed(1)} detik`:''}</p>
          <a class="btn primary" href="${apiUrl(j.url)}" download style="text-decoration:none">Unduh hasil</a>`;
        toast('FFmpeg selesai');break}
      if(j.status==='error')throw new Error(j.error);
      st.textContent=`FFmpeg ${ffOp}… ${Math.round(j.progress||0)}%`;
    }
  }catch(err){box.innerHTML='<p class="muted small">Gagal: '+esc(err.message)+'</p>'}
  e.target.disabled=false;
};

/* ===== UI/UX v2: mode terang/gelap + dialog ekspor ===== */
function paintMode(mode){
  document.documentElement.dataset.mode=mode;
  const b=$('#btn-mode');
  if(b){b.textContent=mode==='light'?'☾ Mode gelap':'☀ Mode terang';b.setAttribute('aria-pressed',mode==='light')}
  const colors={ungu:'#17121f',koral:'#1f1210',laut:'#0f141c',senja:'#1c140d'};
  const light={ungu:'#fef7ff',koral:'#fff8f6',laut:'#f8faff',senja:'#fffaf3'};
  const seed=document.documentElement.dataset.seed||'ungu';
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta)meta.content=(mode==='light'?light:colors)[seed]||colors.ungu;
}
paintMode(new URLSearchParams(location.search).get('mode')||localStorage.getItem('astervideo-mode')||'dark');
const btnMode=$('#btn-mode');
if(btnMode)btnMode.onclick=()=>{
  const next=document.documentElement.dataset.mode==='light'?'dark':'light';
  localStorage.setItem('astervideo-mode',next);paintMode(next);
  toast(next==='light'?'Mode terang aktif':'Mode gelap aktif');
};
const RES={'720p':[720,1280],'1080p':[1080,1920],'2k':[1440,2560],'4k':[2160,3840]};
function exportDims(){
  let [w,h]=RES[proj.quality]||RES['720p'];
  if(proj.ratio==='16:9')[w,h]=[h,w];
  if(proj.ratio==='1:1')w=h=Math.min(w,h);
  return [w,h];
}
function paintExportDialog(){
  const [w,h]=exportDims();
  $('#export-summary').textContent=`${proj.name} · ${proj.ratio} · ${proj.duration} detik`;
  $('#export-meta').innerHTML=
    `<div><small>Resolusi</small><strong>${w}×${h}</strong></div>`+
    `<div><small>Transisi</small><strong>${TRANSITIONS[proj.transition]}</strong></div>`+
    `<div><small>CC</small><strong>${proj.cc?'Burn-in + SRT':'Mati'}</strong></div>`+
    `<div><small>Audio</small><strong>${proj.voiceText?'Narasi Voice Gen':proj.audio}</strong></div>`+
    `<div><small>Auto upload</small><strong>${proj.autoUpload&&proj.autoUpload.url?esc(proj.autoUpload.url):'Mati'}</strong></div>`;
  const uu=$('#export-upload-url'),ut=$('#export-upload-token');
  if(uu)uu.value=(proj.autoUpload&&proj.autoUpload.url)||'';
  if(ut)ut.value=(proj.autoUpload&&proj.autoUpload.token)||'';
  chips($('#export-quality'),[['720p','720p'],['1080p','1080p'],['2k','2K'],['4k','4K']],
    proj.quality,k=>{proj.quality=k;save();paintExportDialog()});
}
function openExportDialog(){
  paintExportDialog();$('#export-result').innerHTML='';
  const d=$('#export-dialog');
  if(typeof d.showModal==='function'){if(!d.open)d.showModal()}else d.setAttribute('open','');
}
$('#export-close').onclick=()=>$('#export-dialog').close();
$('#export-dialog').addEventListener('click',e=>{
  const d=e.currentTarget,r=d.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();
});
$('#export-render').onclick=e=>renderInto($('#export-result'),e.target);
for(const [id,key] of [['export-upload-url','url'],['export-upload-token','token']]){
  const el=$('#'+id);if(el)el.oninput=()=>{proj.autoUpload={...(proj.autoUpload||{}),[key]:el.value.trim()};saveSoon()};
}

if(new URLSearchParams(location.search).get('dialog')==='export')openExportDialog();

/* ===== Alamat backend (APK -> PC/LAN) ===== */
{const inp=$('#backend-url'),btn=$('#backend-save'),st=$('#backend-status');
 if(inp){inp.value=localStorage.getItem('astervideo-backend')||'';
  const cek=async()=>{try{const h=await (await fetch(api('/api/health'))).json();
    st.textContent='✓ Terhubung: backend '+h.backend+(h.android?' di HP ini':'')+' · render '+(h.renderEngine||'-')+' · FFmpeg '+(h.ffmpeg?'ada':'belum ada')+' · terminal '+(h.terminal?'ada':'-');
  }catch{st.textContent='Belum terhubung ke '+(apiBase()||location.origin)+' — di APK backend HP menyala otomatis; bila memakai PC, jalankan HOST=0.0.0.0 ./start-all.sh di PC.'}};
  btn.onclick=()=>{const v=inp.value.trim().replace(/\/$/,'');
    if(v&&!/^https?:\/\//.test(v)){toast('Alamat harus mulai http://');return}
    if(v)localStorage.setItem('astervideo-backend',v);else localStorage.removeItem('astervideo-backend');
    toast('Alamat backend disimpan');cek()};
  cek();}}

/* ===== Terminal shell asli perangkat ===== */
{const out=$('#term-out'),inp=$('#term-cmd'),btn=$('#term-run');
 async function runTerm(cmd){
   if(!cmd.trim())return;
   out.textContent+='\n$ '+cmd+'\n'; out.scrollTop=out.scrollHeight;
   btn.disabled=true;
   try{
     const r=await fetch(api('/api/terminal'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({cmd})});
     const d=await r.json();
     out.textContent+=(d.output||d.error||'(tanpa output)')+'\n[kode '+(d.code??'-')+']\n';
   }catch(e){out.textContent+='Gagal: '+e.message+' — backend lokal belum jalan.\n'}
   btn.disabled=false; out.scrollTop=out.scrollHeight;
 }
 if(btn){btn.onclick=()=>{runTerm(inp.value);inp.value=''};
   inp.addEventListener('keydown',e=>{if(e.key==='Enter'){runTerm(inp.value);inp.value=''}});
   $$('#term-quick [data-cmd]').forEach(b=>b.onclick=()=>runTerm(b.dataset.cmd));}
}

/* ===== Riwayat versi proyek ===== */
function saveVersion(label){
  const list=JSON.parse(localStorage.getItem('astervideo-versions')||'[]');
  list.unshift({label,at:new Date().toISOString(),proj:{...proj}});
  localStorage.setItem('astervideo-versions',JSON.stringify(list.slice(0,30)));
  renderVersions();
}
function renderVersions(){
  const el=$('#version-list');if(!el)return;
  const list=JSON.parse(localStorage.getItem('astervideo-versions')||'[]');
  el.innerHTML=list.length?list.map((v,i)=>`<div class="card"><strong>${esc(v.label)}</strong>
    <small>${new Date(v.at).toLocaleString('id-ID')} · ${esc(v.proj.title||'')}</small>
    <div class="row"><button class="btn" data-restore="${i}">Pulihkan versi ini</button></div></div>`).join('')
    :'<p class="muted small">Belum ada versi tersimpan. Versi tersimpan tiap Generate dari draf.</p>';
  el.querySelectorAll('[data-restore]').forEach(b=>b.onclick=()=>{
    proj={...DEFAULT,...list[+b.dataset.restore].proj};curT=0;apply();show('editor');toast('Versi dipulihkan')});
}
/* ===== Package Upgrader + antrean ===== */
async function loadUpgrade(){
  const el=$('#upgrade-list');el.innerHTML='<p class="muted small">Mengecek versi semua komponen…</p>';
  try{
    const j=await (await fetch(api('/api/upgrader/status'))).json();
    el.innerHTML=j.komponen.map(c=>`<div class="card"><strong>${esc(c.nama)}</strong>
      <small>Terpasang: ${esc(String(c.versi??'belum ada'))}</small>
      <small>Terbaru: ${esc(String(c.terbaru??'tidak diketahui (offline/gated)'))}</small>
      <small>${esc(c.cara)}</small></div>`).join('');
  }catch(e){el.innerHTML='<p class="muted small">Backend belum jalan: '+esc(e.message)+'</p>'}
  loadQueue();renderVersions();
}
async function loadQueue(){
  const el=$('#queue-list');if(!el)return;
  try{
    const j=await (await fetch(api('/api/queue'))).json();
    el.innerHTML=j.queue.length?j.queue.slice(0,10).map(q=>`<div class="card"><strong>${esc(q.id)}</strong>
      <small>${esc(q.status)} · ${Math.round(q.progress||0)}% · ${esc(q.engine||q.op||'')} ${esc(q.message||q.error||'')}</small></div>`).join('')
      :'<p class="muted small">Antrean kosong.</p>';
  }catch{el.innerHTML='<p class="muted small">Backend belum jalan.</p>'}
}
{const all=$('#btn-upgrade-all'),check=$('#btn-upgrade-check'),rb=$('#btn-upgrade-rollback'),ai=$('#btn-ai-integrate');
 if(check)check.onclick=loadUpgrade;
 if(all)all.onclick=async()=>{all.disabled=true;$('#upgrade-result').innerHTML='<p class="muted small">Upgrade semua: backup → pasang skill/MCP → checksum…</p>';
   try{const j=await (await fetch(api('/api/upgrader/run'),{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).json();
     $('#upgrade-result').innerHTML=`<div class="card"><strong>Upgrade selesai</strong>
       <small>Backup: ${esc(j.backup)} (${j.backupFiles} file) — rollback tersedia.</small>
       ${j.integrasi.apps.map(a=>`<small>${esc(a.app)}: ${a.terdeteksi?('skill '+a.skillFiles+' file · MCP '+(a.mcpTertulis?'tertulis':'gagal')+' · checksum '+esc(a.checksumSkill||'')):esc(a.catatan||'belum terinstall')}</small>`).join('')}
       <small>${esc(j.catatan)}</small></div>`;
     loadUpgrade();
   }catch(e){$('#upgrade-result').innerHTML='<p class="muted small">Gagal: '+esc(e.message)+'</p>'}
   all.disabled=false};
 if(rb)rb.onclick=async()=>{try{const j=await (await fetch(api('/api/upgrader/rollback'),{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).json();
   toast(j.error||('Rollback dari '+j.dariBackup+' ('+j.files+' file)'))}catch(e){toast('Rollback gagal: '+e.message)}};
 if(ai)ai.onclick=async()=>{try{const j=await (await fetch(api('/api/ai/install-integrations'),{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).json();
   $('#upgrade-result').innerHTML='<div class="card"><strong>Skill+MCP dipasang</strong>'+j.apps.map(a=>`<small>${esc(a.app)}: ${a.terdeteksi?('skill '+a.skillFiles+' file, MCP '+(a.mcpTertulis?'tertulis':'gagal')):esc(a.catatan||'belum terinstall')}</small>`).join('')+'</div>';
 }catch(e){toast('Gagal: '+e.message)}};
 document.querySelectorAll('[data-go="upgrade"]').forEach(b=>b.addEventListener('click',loadUpgrade));
 renderVersions();
}

/* ===== Debug (TinyDebug: DB JSON lokal debug/tinydb.json) ===== */
async function loadDebug(){
  const el=$('#debug-list');if(!el)return;
  const scope=$('#debug-scope')?$('#debug-scope').value:'';
  try{
    const j=await (await fetch(api('/api/debug?limit=200'+(scope?'&scope='+encodeURIComponent(scope):'')))).json();
    const ev=(j.events||[]).slice().reverse();
    el.innerHTML=ev.length?ev.map(e=>`<div class="card"><strong>${esc(e.scope)} · ${esc(e.level)} · ${esc(e.t)}</strong>
      <small>#${e.id} ${esc(e.msg)}</small>${e.data?`<code style="white-space:pre-wrap;word-break:break-all">${esc(JSON.stringify(e.data))}</code>`:''}</div>`).join('')
      :'<p class="muted small">Belum ada log debug.</p>';
  }catch(e){el.innerHTML='<p class="muted small">Gagal memuat debug: '+esc(e.message)+'</p>'}
}
{const r=$('#btn-debug-refresh'),c=$('#btn-debug-clear'),s=$('#debug-scope');
 if(r)r.onclick=loadDebug;
 if(s)s.onchange=loadDebug;
 if(c)c.onclick=async()=>{try{await fetch(api('/api/debug/clear'),{method:'POST'});loadDebug();toast('Log debug dibersihkan')}catch(e){toast('Gagal: '+e.message)}};
 document.querySelectorAll('[data-go="debug"]').forEach(b=>b.addEventListener('click',loadDebug));}
