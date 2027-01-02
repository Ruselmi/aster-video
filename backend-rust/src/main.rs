// AsterVideo backend Rust: PWA + render Bloodmotion + FFmpeg + Voice Gen.
// Bind 127.0.0.1 saja. Bloodmotion bukan sandbox: hanya render HTML tepercaya.
// Tanpa Node: HTTP std TcpListener, JSON serde_json, proses eksternal
// Bloodmotion/FFmpeg/python Voice helper dipanggil sebagai child process.
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

#[derive(Clone)]
struct Cfg {
    root: PathBuf,
    public: PathBuf,
    renders: PathBuf,
    downloads: PathBuf,
    uploads: PathBuf,
    tts: PathBuf,
    bin: Option<PathBuf>,
    port: u16,
}
type Jobs = Arc<Mutex<HashMap<String, Value>>>;
static SEQ: AtomicU64 = AtomicU64::new(0);

fn now36() -> String {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let mut n = ms;
    let chars: Vec<char> = "0123456789abcdefghijklmnopqrstuvwxyz".chars().collect();
    let mut s = String::new();
    loop {
        s.push(chars[(n % 36) as usize]);
        n /= 36;
        if n == 0 { break; }
    }
    s.chars().rev().collect()
}
fn new_id(prefix: &str) -> String {
    format!("{}-{}-{}", prefix, now36(), SEQ.fetch_add(1, Ordering::SeqCst) + 1)
}
fn which(name: &str) -> Option<PathBuf> {
    if name.contains('/') {
        let p = PathBuf::from(name);
        return if p.exists() { Some(p) } else { None };
    }
    if let Ok(r) = std::env::var("ASTERVIDEO_ROOT") {
        let p = PathBuf::from(r).join("tools/bin").join(name);
        if p.is_file() { return Some(p); }
    }
    if let Ok(h) = std::env::var("HOME") {
        for p in [PathBuf::from(&h).join(".capy/bin").join(name),
                  PathBuf::from(&h).join(".local/bin").join(name)] {
            if p.is_file() { return Some(p); }
        }
    }
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        let p = dir.join(name);
        if p.is_file() { return Some(p); }
    }
    None
}
fn env_bin(key: &str, name: &str) -> Option<PathBuf> {
    if let Ok(v) = std::env::var(key) {
        let p = PathBuf::from(&v);
        if p.exists() { return Some(p); }
    }
    which(name)
}
fn ffmpeg_bin() -> Option<PathBuf> { env_bin("FFMPEG_BIN", "ffmpeg") }
fn ffprobe_bin() -> Option<PathBuf> { env_bin("FFPROBE_BIN", "ffprobe") }
fn is_android() -> bool { std::env::var("ASTER_ANDROID").map(|v| v == "1").unwrap_or(false) }
fn font_arg() -> String {
    match std::env::var("FONT_FILE") {
        Ok(f) if Path::new(&f).exists() => format!("fontfile='{}':", f.replace('\\', "/").replace(':', "\\:")),
        _ => String::new(),
    }
}
fn dt_text(x: &str) -> String {
    x.chars().map(|c| if "':\\%".contains(c) { ' ' } else { c }).collect::<String>()
        .split_whitespace().collect::<Vec<_>>().join(" ")
}
fn s<'a>(v: &'a Value, k: &str) -> &'a str { v.get(k).and_then(|x| x.as_str()).unwrap_or("") }
fn f(v: &Value, k: &str, d: f64) -> f64 {
    v.get(k).and_then(|x| x.as_f64().or_else(|| x.as_str().and_then(|t| t.parse().ok()))).unwrap_or(d)
}
fn esc(t: &str) -> String {
    t.chars().take(400).collect::<String>()
        .replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}
fn clamp_dur(d: f64) -> f64 { if d == 0.0 { 4.0 } else { d }.clamp(2.0, 30.0) }
fn num(v: f64, d: f64, lo: f64, hi: f64) -> f64 { (if v == 0.0 { d } else { v }).clamp(lo, hi) }
fn fmt_num(v: f64) -> String {
    if v == v.trunc() { format!("{}", v as i64) } else { format!("{}", (v * 10000.0).round() / 10000.0) }
}

// ---------- CC / subtitle ----------
fn make_captions(text: &str, dur: f64) -> Vec<Value> {
    let words: Vec<&str> = text.split_whitespace().collect();
    if words.is_empty() { return vec![]; }
    let chunks: Vec<String> = words.chunks(5).map(|c| c.join(" ")).collect();
    let each = dur / chunks.len() as f64;
    chunks.iter().enumerate().map(|(i, t)| json!({
        "start": (i as f64 * each * 100.0).round() / 100.0,
        "end": ((i + 1) as f64 * each * 100.0).round() / 100.0,
        "text": t
    })).collect()
}
fn srt_time(sec: f64) -> String {
    let total_ms = (sec.max(0.0) * 1000.0).round() as u64;
    let total = total_ms / 1000;
    format!("{:02}:{:02}:{:02},{:03}", total / 3600, (total / 60) % 60, total % 60, total_ms % 1000)
}
fn clamp_speed(v: f64) -> f64 { if v == 0.0 { 1.0 } else { v.clamp(0.25, 4.0) } }
fn to_srt(caps: &[Value]) -> String {
    caps.iter().enumerate().map(|(i, c)| format!("{}\n{} --> {}\n{}\n",
        i + 1, srt_time(f(c, "start", 0.0)), srt_time(f(c, "end", 0.0)), s(c, "text")))
        .collect::<Vec<_>>().join("\n")
}

// ---------- Film HTML ----------
fn theme_bg(t: &str) -> &'static str {
    match t {
        "koral" => "linear-gradient(165deg,#3d0c1e,#ff4d6d)",
        "laut" => "linear-gradient(165deg,#04263b,#0891b2)",
        "hitam" => "linear-gradient(165deg,#111111,#3f3f46)",
        "sunset" => "linear-gradient(165deg,#431407,#f59e0b)",
        _ => "linear-gradient(165deg,#2b1055,#7597de)",
    }
}
fn sticker_svg(t: &str) -> &'static str {
    match t {
        "hati" => "<svg viewBox=\"0 0 100 100\" width=\"190\" height=\"190\"><path d=\"M50 88C20 62 8 44 8 29 8 15 18 6 30 6c9 0 16 5 20 12C54 11 61 6 70 6c12 0 22 9 22 23 0 15-12 33-42 59z\" fill=\"#fb7185\"/></svg>",
        "petir" => "<svg viewBox=\"0 0 100 100\" width=\"190\" height=\"190\"><path d=\"M55 4L18 56h24L34 96l42-56H50z\" fill=\"#facc15\" stroke=\"#eab308\" stroke-width=\"3\"/></svg>",
        "musik" => "<svg viewBox=\"0 0 100 100\" width=\"190\" height=\"190\"><path d=\"M38 78V22l42-8v52\" fill=\"none\" stroke=\"#22d3ee\" stroke-width=\"7\"/><circle cx=\"28\" cy=\"78\" r=\"12\" fill=\"#22d3ee\"/><circle cx=\"70\" cy=\"66\" r=\"12\" fill=\"#22d3ee\"/></svg>",
        "roket" => "<svg viewBox=\"0 0 100 100\" width=\"190\" height=\"190\"><path d=\"M50 4c16 12 24 30 24 50l-24 14L26 54C26 34 34 16 50 4z\" fill=\"#e4e4e7\"/><circle cx=\"50\" cy=\"36\" r=\"10\" fill=\"#38bdf8\"/><path d=\"M26 54L10 76l18-4M74 54l16 22-18-4M42 72c0 12 4 18 8 24 4-6 8-12 8-24z\" fill=\"#fb7185\"/></svg>",
        _ => "<svg viewBox=\"0 0 100 100\" width=\"190\" height=\"190\"><path d=\"M50 5l13 30 32 3-24 21 7 31-28-17-28 17 7-31L5 38l32-3z\" fill=\"#fde68a\" stroke=\"#f59e0b\" stroke-width=\"4\"/></svg>",
    }
}
fn filter_css(t: &str) -> &'static str {
    match t {
        "vivid" => "saturate(1.5) contrast(1.1)",
        "hangat" => "sepia(.35) saturate(1.2)",
        "dingin" => "hue-rotate(18deg) saturate(1.1)",
        "mono" => "grayscale(1) contrast(1.1)",
        "retro" => "sepia(.55) contrast(.95) brightness(1.05)",
        _ => "none",
    }
}
fn res(ratio: &str, quality: &str) -> (u32, u32) {
    match (ratio, quality) {
        ("16:9", "1080p") => (1920, 1080), ("16:9", "2k") => (2560, 1440),
        ("16:9", "4k") => (3840, 2160), ("16:9", _) => (1280, 720),
        ("1:1", "1080p") => (1080, 1080), ("1:1", "2k") => (1440, 1440),
        ("1:1", "4k") => (2160, 2160), ("1:1", _) => (720, 720),
        (_, "1080p") => (1080, 1920), (_, "2k") => (1440, 2560),
        (_, "4k") => (2160, 3840), _ => (720, 1280),
    }
}
const TRANSITIONS: [&str; 7] = ["fade", "slide", "zoom", "whip", "glitch", "blur", "none"];

fn film_html(p: &Value, w: u32, h: u32, caps: &[Value], has_voice: bool) -> String {
    let speed = clamp_speed(f(p, "speed", 1.0));
    let dur = clamp_dur(f(p, "duration", 4.0)) / speed;
    let ratio = if ["9:16", "16:9", "1:1"].contains(&s(p, "ratio")) { s(p, "ratio") } else { "9:16" };
    let (bw, bh) = res(ratio, "720p");
    let scale = w as f64 / bw as f64;
    let trans = if TRANSITIONS.contains(&s(p, "transition")) { s(p, "transition") } else { "fade" };
    let land = ratio == "16:9";
    let scenes: Vec<Value> = match p.get("scenes").and_then(|x| x.as_array()) {
        Some(a) if !a.is_empty() => a.iter().take(6).cloned().collect(),
        _ => vec![
            json!({"title": s(p,"title"), "sub": s(p,"sub"), "badge": s(p,"badge")}),
            json!({"title": if s(p,"title2").is_empty() {"Siap Dibagikan"} else {s(p,"title2")},
                   "sub": if s(p,"sub2").is_empty() {"Dibuat dengan AsterVideo"} else {s(p,"sub2")},
                   "badge": "SELESAI"}),
        ],
    };
    let seg = dur / scenes.len() as f64;
    let mut scene_html = String::new();
    for (i, sc) in scenes.iter().enumerate() {
        let start = i as f64 * seg;
        let last = i + 1 == scenes.len();
        let mut anims: Vec<String> = vec![];
        if i > 0 && trans != "none" { anims.push(format!("tr-in-{} .55s {:.2}s ease both", trans, start - 0.55)); }
        if !last && trans != "none" { anims.push(format!("tr-out-{} .55s {:.2}s ease both", trans, start + seg - 0.55)); }
        if last { anims.push(format!("hold-end .01s {:.2}s both", dur - 0.01)); }
        let badge = if s(sc, "badge").is_empty() { if s(p, "badge").is_empty() { "BARU" } else { s(p, "badge") } } else { s(sc, "badge") };
        let title = if s(sc, "title").is_empty() { "Judul Video" } else { s(sc, "title") };
        scene_html += &format!(
            "<section class=\"scene\" style=\"animation:{};z-index:{}\">\n<div class=\"glow\"></div>\n<div class=\"badge\"><span>{}</span></div>\n<div class=\"sticker\">{}</div>\n<h1 class=\"txt-{}\">{}</h1>\n<p>{}</p>\n<div class=\"bar\"><span style=\"animation:fill {}s linear both\"></span></div>\n<div class=\"foot\">AsterVideo</div></section>\n",
            if anims.is_empty() { "none".to_string() } else { anims.join(",") }, i + 1,
            esc(badge), sticker_svg(s(p, "sticker")),
            if ["rise","zoom","slide","bounce","type"].contains(&s(p, "textAnim")) { s(p, "textAnim") } else { "rise" },
            esc(title), esc(s(sc, "sub")), fmt_num(dur));
    }
    let cc_style = if ["pop","karaoke","neon","minimal"].contains(&s(p, "ccStyle")) { s(p, "ccStyle") } else { "pop" };
    let cc_html = if p.get("cc").and_then(|x| x.as_bool()) == Some(false) { String::new() } else {
        caps.iter().map(|c| format!(
            "<div class=\"cc cc-{}\" style=\"animation:cc-show {:.2}s {:.2}s both\"><span>{}</span></div>",
            cc_style, f(c, "end", 0.0) - f(c, "start", 0.0), f(c, "start", 0.0), esc(s(c, "text"))))
            .collect::<Vec<_>>().join("\n")
    };
    let audio = if has_voice {
        format!("<audio src=\"narasi.wav\" data-start=\"0\" data-duration=\"{}\" data-track-index=\"6\" data-volume=\"1\"></audio>", fmt_num(dur))
    } else if !s(p, "audio").is_empty() && s(p, "audio") != "tanpa" {
        format!("<audio src=\"nada.wav\" data-start=\"0\" data-duration=\"{}\" data-track-index=\"5\" data-volume=\"0.5\"></audio>", fmt_num(dur))
    } else { String::new() };
    let overlay = match s(p, "overlay") {
        "vignette" => "background:radial-gradient(ellipse at center,transparent 55%,rgba(0,0,0,.55) 100%)",
        "grain" => "background:repeating-conic-gradient(rgba(255,255,255,.05) 0 .0001turn,transparent .0002turn);background-size:7px 7px",
        "neon" => "box-shadow:inset 0 0 120px rgba(34,211,238,.55),inset 0 0 40px rgba(255,77,109,.5)",
        _ => "",
    };
    let css = include_str!("film.css")
        .replace("__W__", &w.to_string()).replace("__H__", &h.to_string())
        .replace("__BW__", &bw.to_string()).replace("__BH__", &bh.to_string())
        .replace("__SCALE__", &fmt_num(scale))
        .replace("__BG__", theme_bg(s(p, "theme")))
        .replace("__FILTER__", filter_css(s(p, "filter")))
        .replace("__OVERLAY__", overlay)
        .replace("__BADGE_TOP__", if land { "60" } else { "150" })
        .replace("__STICKER_TOP__", if land { "130" } else { "300" })
        .replace("__H1_TOP__", if land { "340" } else { "560" })
        .replace("__H1_SIZE__", if land { "72" } else { "84" })
        .replace("__P_TOP__", if land { "500" } else { "820" })
        .replace("__BAR_TOP__", if land { "620" } else { "1030" })
        .replace("__CC_BOTTOM__", if land { "46" } else { "150" })
        .replace("__CC_SIZE__", if land { "34" } else { "42" });
    format!("<!doctype html><html><head><meta charset=\"utf-8\"><style>\n{}\n</style></head><body>\n<div id=\"root\" data-composition-id=\"main\" data-start=\"0\" data-duration=\"{}\" data-width=\"{}\" data-height=\"{}\">\n<div id=\"stage\">{}<div id=\"overlay\"></div>{}</div>\n{}\n</div></body></html>",
        css, fmt_num(dur), w, h, scene_html, cc_html, audio)
}

fn make_tone(file: &Path, kind: &str, dur: f64) -> bool {
    let freqs: Vec<&str> = if kind == "tenang" { vec!["261.63", "329.63", "392"] } else { vec!["523.25", "659.25", "783.99"] };
    let expr = freqs.iter().enumerate().map(|(i, fr)| format!("0.16*sin(2*PI*{}*t+{})", fr, i)).collect::<Vec<_>>().join("+");
    Command::new(ffmpeg_bin().unwrap_or_else(|| PathBuf::from("ffmpeg"))).args(["-y", "-f", "lavfi", "-i",
        &format!("aevalsrc='{}':s=44100:d={}", expr, fmt_num(dur)),
        "-af", &format!("afade=t=in:d=0.3,afade=t=out:st={}:d=0.6", fmt_num((dur - 0.6).max(0.0))),
        &file.to_string_lossy()])
        .stdout(Stdio::null()).stderr(Stdio::null()).status().map(|st| st.success()).unwrap_or(false)
}

// ---------- Voice Gen (AsterTTS via python helper) ----------
fn voice_synth(cfg: &Cfg, text: &str, engine: &str, voice: &str, speed: f64, out: &Path) -> Result<Value, String> {
    let helper = cfg.root.join("server/voice.py");
    let venv = cfg.tts.join(".venv/bin/python3");
    let py = if venv.exists() { venv } else { PathBuf::from("python3") };
    let mut child = Command::new(&py).arg(&helper)
        .env("ASTER_TTS_DIR", &cfg.tts)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|e| format!("voice spawn: {}", e))?;
    let payload = json!({"text": text, "engine": engine,
        "voice": if voice.is_empty() { Value::Null } else { json!(voice) },
        "speed": speed, "out": out.to_string_lossy()}).to_string();
    if let Some(mut stdin) = child.stdin.take() { let _ = stdin.write_all(payload.as_bytes()); }
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let last = stdout.trim().lines().last().unwrap_or("");
    let j: Value = serde_json::from_str(last)
        .map_err(|_| format!("voice: {}", tail(&format!("{}{}", stderr, stdout), 400)))?;
    if !output.status.success() || j.get("error").is_some() {
        return Err(s(&j, "error").to_string().if_empty(tail(&stderr, 400)));
    }
    Ok(j)
}
trait IfEmpty { fn if_empty(self, alt: String) -> String; }
impl IfEmpty for String { fn if_empty(self, alt: String) -> String { if self.is_empty() { alt } else { self } } }
fn tail(t: &str, n: usize) -> String {
    let v: Vec<char> = t.chars().collect();
    if v.len() <= n { t.to_string() } else { v[v.len() - n..].iter().collect() }
}
fn voice_status(cfg: &Cfg) -> Value {
    let has = |p: &str| cfg.tts.join(p).exists();
    json!({
        "asterTtsDir": cfg.tts.to_string_lossy(),
        "terpasang": has("mcp/engine.py"),
        "engines": {
            "arbo": {"label": "Arbo Nano Sam v3 Plus", "model": has("model-arbo/arbo_nano_sam_plus_int8.onnx"), "voices": ["default"], "license": "Apache-2.0"},
            "tutur": {"label": "Tutur Nina/Omar v3", "model": has("model-tutur"), "voices": ["nina", "omar"], "license": "Apache-2.0"},
            "supertonic": {"label": "Supertonic 3 Plus", "model": has("model/tts.json"), "voices": ["F1","F2","F3","F4","F5","M1","M2","M3","M4","M5"], "license": "OpenRAIL-M"}
        }
    })
}

// ---------- Jobs ----------
fn job_set(jobs: &Jobs, id: &str, patch: Value) {
    if let Ok(mut map) = jobs.lock() {
        if let Some(j) = map.get_mut(id) {
            if let (Some(o), Some(p)) = (j.as_object_mut(), patch.as_object()) {
                for (k, v) in p { o.insert(k.clone(), v.clone()); }
            }
        }
    }
}
fn parse_progress(buf: &str) -> Option<f64> {
    // "drawn 12 of 90" / "12/90 frames" / "45%"
    let lower = buf.to_lowercase();
    for marker in ["drawn "] {
        if let Some(pos) = lower.rfind(marker) {
            let rest = &lower[pos + marker.len()..];
            let nums: Vec<f64> = rest.split(|c: char| !c.is_ascii_digit())
                .filter(|t| !t.is_empty()).take(2).filter_map(|t| t.parse().ok()).collect();
            if nums.len() == 2 && nums[1] > 0.0 { return Some((nums[0] / nums[1] * 100.0).min(97.0)); }
        }
    }
    if let Some(pos) = buf.rfind('%') {
        let before = &buf[..pos];
        let num: String = before.chars().rev().take_while(|c| c.is_ascii_digit() || *c == '.')
            .collect::<String>().chars().rev().collect();
        if let Ok(v) = num.parse::<f64>() { return Some(v.min(97.0)); }
    }
    None
}
fn run_streaming(mut cmd: Command, jobs: &Jobs, id: &str, ffmpeg_total_us: f64) -> Result<String, String> {
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child: Child = cmd.spawn().map_err(|e| e.to_string())?;
    let log = Arc::new(Mutex::new(String::new()));
    let mut threads = vec![];
    for stream in [child.stdout.take().map(|x| Box::new(x) as Box<dyn Read + Send>),
                   child.stderr.take().map(|x| Box::new(x) as Box<dyn Read + Send>)] {
        if let Some(st) = stream {
            let (log2, jobs2, id2) = (log.clone(), jobs.clone(), id.to_string());
            threads.push(std::thread::spawn(move || {
                let mut reader = BufReader::new(st);
                let mut line = String::new();
                loop {
                    line.clear();
                    match reader.read_line(&mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {
                            let mut buf = log2.lock().unwrap();
                            buf.push_str(&line);
                            if buf.len() > 8000 { *buf = tail(&buf.clone(), 4000); }
                            let snapshot = buf.clone();
                            drop(buf);
                            if ffmpeg_total_us > 0.0 {
                                if let Some(pos) = snapshot.rfind("out_time_us=") {
                                    let rest = &snapshot[pos + 12..];
                                    let n: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
                                    if let Ok(us) = n.parse::<f64>() {
                                        job_set(&jobs2, &id2, json!({"progress": (us / ffmpeg_total_us * 100.0).min(97.0)}));
                                    }
                                }
                            } else if let Some(p) = parse_progress(&snapshot) {
                                job_set(&jobs2, &id2, json!({"progress": p, "log": tail(&snapshot, 2000)}));
                            }
                        }
                    }
                }
            }));
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    for t in threads { let _ = t.join(); }
    let buf = log.lock().unwrap().clone();
    if status.success() { Ok(buf) } else { Err(format!("keluar kode {}: {}", status.code().unwrap_or(-1), tail(&buf, 600))) }
}

// ---------- TinyDebug: DB JSON lokal untuk debugging ----------
fn debug_db_path(cfg: &Cfg) -> PathBuf { cfg.root.join("debug").join("tinydb.json") }
fn now_iso() -> String {
    let d = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    format!("{}.{:03}Z", d.as_secs(), d.subsec_millis())
}
fn debug_log(cfg: &Cfg, scope: &str, level: &str, msg: &str, data: Value) {
    let path = debug_db_path(cfg);
    let mut db: Value = std::fs::read_to_string(&path).ok()
        .and_then(|x| serde_json::from_str(&x).ok())
        .filter(|v: &Value| v.get("events").and_then(|e| e.as_array()).is_some())
        .unwrap_or_else(|| json!({"seq": 0, "events": []}));
    let seq = db.get("seq").and_then(|x| x.as_u64()).unwrap_or(0) + 1;
    if let Some(o) = db.as_object_mut() {
        o.insert("seq".into(), json!(seq));
        if let Some(ev) = o.get_mut("events").and_then(|e| e.as_array_mut()) {
            ev.push(json!({"id": seq, "t": now_iso(), "scope": scope, "level": level,
                "msg": msg.chars().take(300).collect::<String>(), "data": data}));
            while ev.len() > 500 { ev.remove(0); }
        }
    }
    if let Some(par) = path.parent() { let _ = std::fs::create_dir_all(par); }
    let _ = std::fs::write(&path, serde_json::to_string(&db).unwrap_or_default());
}

// ---------- Auto upload video hasil render (multipart ke URL pilihan pengguna) ----------
fn upload_file(url: &str, file: &Path, field: &str, token: &str) -> Value {
    // Multipart/form-data disusun manual (ureq 2.12 tidak punya modul multipart).
    let data = match std::fs::read(file) {
        Ok(d) => d,
        Err(e) => return json!({"ok": false, "url": url, "error": e.to_string()}),
    };
    let fname = file.file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or_else(|| "video.mp4".into());
    let boundary = format!("----astervideo{}", now36());
    let mut body: Vec<u8> = Vec::with_capacity(data.len() + 512);
    body.extend_from_slice(format!(
        "--{}\r\nContent-Disposition: form-data; name=\"{}\"; filename=\"{}\"\r\nContent-Type: video/mp4\r\n\r\n",
        boundary, field, fname).as_bytes());
    body.extend_from_slice(&data);
    body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());
    let mut req = ureq::post(url)
        .set("Content-Type", &format!("multipart/form-data; boundary={}", boundary));
    if !token.is_empty() {
        let auth = if token.to_lowercase().starts_with("bearer ") { token.to_string() } else { format!("Bearer {}", token) };
        req = req.set("Authorization", &auth);
    }
    match req.send_bytes(&body) {
        Ok(r) => {
            let status = r.status();
            let text: String = r.into_string().unwrap_or_default();
            json!({"ok": status < 400, "status": status, "url": url,
                "response": text.chars().take(500).collect::<String>()})
        }
        Err(ureq::Error::Status(code, r)) => {
            let text: String = r.into_string().unwrap_or_default();
            json!({"ok": false, "status": code, "url": url,
                "response": text.chars().take(500).collect::<String>()})
        }
        Err(e) => json!({"ok": false, "url": url, "error": e.to_string()}),
    }
}

fn render_local_ffmpeg(cfg: &Cfg, jobs: &Jobs, id: &str, p: &Value, dir: &Path, film: &Path,
    w: u32, h: u32, dur: f64, caps: &[Value], has_voice: bool) -> Result<PathBuf, String> {
    // Render lokal HP/PC tanpa Bloodmotion (Bloodmotion tidak ada build Android):
    // latar gradien lavfi + drawtext judul/sub/CC + transisi fade/slide/zoom sederhana.
    let ff = ffmpeg_bin().ok_or("FFmpeg lokal tidak ditemukan")?;
    let out = dir.join("astervideo.mp4");
    let title = dt_text(if s(p, "title").is_empty() { "AsterVideo" } else { s(p, "title") });
    let sub = dt_text(s(p, "sub"));
    let trans = s(p, "transition");
    let fade = format!("fade=t=in:st=0:d=0.5,fade=t=out:st={:.2}:d=0.5", (dur - 0.5).max(0.5));
    let title_y = match trans {
        "slide" => format!("y='h*0.38-40*exp(-3*t)'"),
        "zoom" => "y='h*0.38'".to_string(),
        _ => "y='h*0.38'".to_string(),
    };
    let fs = (w as f64 * 0.075) as u32;
    let mut vf = format!(
        "drawbox=x=0:y=ih*0.55:w=iw:h=ih*0.45:color=0x120a24@0.85:t=fill,drawtext={}text='{}':fontsize={}:fontcolor=white:x=(w-text_w)/2:{}:shadowcolor=black@0.6:shadowx=2:shadowy=2,drawtext={}text='{}':fontsize={}:fontcolor=0xd8ccff:x=(w-text_w)/2:y=h*0.52",
        font_arg(), title, fs, title_y, font_arg(), sub, (fs as f64 * 0.45) as u32);
    for c in caps {
        let txt = dt_text(s(c, "text"));
        if txt.is_empty() { continue; }
        vf.push_str(&format!(
            ",drawtext={}text='{}':fontsize={}:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=12:x=(w-text_w)/2:y=h*0.86:enable='gte(t,{:.2})*lt(t,{:.2})'",
            font_arg(), txt, (fs as f64 * 0.5) as u32, f(c, "start", 0.0), f(c, "end", dur)));
    }
    vf.push_str(&format!(",{}", fade));
    let audio_file = if has_voice { film.join("narasi.wav") } else { film.join("nada.wav") };
    let has_audio = audio_file.exists();
    let media_name = s(p, "media");
    let media = if media_name.is_empty() { None } else { safe_upload(cfg, media_name) };
    let mut args: Vec<String> = vec!["-y".into(), "-progress".into(), "pipe:1".into(), "-nostats".into()];
    let vf_media;
    if let Some(m) = &media {
        // Klip video/foto galeri pengguna jadi latar (cover ke W x H).
        let mstr = m.to_string_lossy().to_string();
        let lower = mstr.to_lowercase();
        let is_img = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"].iter().any(|e| lower.ends_with(e));
        if is_img {
            args.extend(["-loop".into(), "1".into(), "-t".into(), format!("{:.2}", dur), "-i".into(), mstr]);
        } else {
            args.extend(["-stream_loop".into(), "-1".into(), "-i".into(), mstr]);
        }
        if has_audio { args.push("-i".into()); args.push(audio_file.to_string_lossy().to_string()); }
        args.extend(["-map".into(), "0:v:0".into()]);
        if has_audio { args.extend(["-map".into(), "1:a:0".into()]); }
        args.extend(["-t".into(), format!("{:.2}", dur)]);
        vf_media = format!("scale={}:{}:force_original_aspect_ratio=increase,crop={}:{},{}", w, h, w, h, vf);
    } else {
        args.extend(["-f".into(), "lavfi".into(), "-i".into(),
            format!("gradients=s={}x{}:d={:.2}:r=30:c0=0x7c5cff:c1=0xff4d6d:c2=0x120a24:c3=0x2a1650", w, h, dur)]);
        if has_audio { args.push("-i".into()); args.push(audio_file.to_string_lossy().to_string()); }
        vf_media = vf.clone();
    }
    args.extend(["-vf".into(), vf_media, "-c:v".into(), "mpeg4".into(), "-q:v".into(), "3".into(),
        "-pix_fmt".into(), "yuv420p".into(), "-r".into(), "30".into()]);
    if has_audio { args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "128k".into(), "-shortest".into()]); }
    args.push(out.to_string_lossy().to_string());
    job_set(jobs, id, json!({"message": format!("Render lokal FFmpeg {}x{} (Bloodmotion tidak ada di Android)…", w, h), "engine": "ffmpeg-lokal"}));
    let mut cmd = Command::new(&ff);
    cmd.args(&args).current_dir(dir);
    run_streaming(cmd, jobs, id, dur * 1e6).map_err(|e| format!("FFmpeg lokal {}", e))?;
    if !out.exists() { return Err("Render lokal selesai tanpa file MP4".into()); }
    Ok(out)
}

fn render_job(cfg: Cfg, jobs: Jobs, id: String, mut p: Value) -> Result<(), String> {
    let bin = cfg.bin.clone();
    let dir = cfg.renders.join(&id);
    let film = dir.join("film");
    std::fs::create_dir_all(&film).map_err(|e| e.to_string())?;
    let speed = clamp_speed(f(&p, "speed", 1.0));
    let dur = clamp_dur(f(&p, "duration", 4.0)) / speed;
    let ratio = if ["9:16", "16:9", "1:1"].contains(&s(&p, "ratio")) { s(&p, "ratio") } else { "9:16" };
    let quality = if ["720p", "1080p", "2k", "4k"].contains(&s(&p, "quality")) { s(&p, "quality") } else { "720p" };
    let (w, h) = res(ratio, quality);
    job_set(&jobs, &id, json!({"width": w, "height": h, "quality": quality, "ratio": ratio}));
    let cc_text = if !s(&p, "ccText").is_empty() { s(&p, "ccText").to_string() }
        else if !s(&p, "voiceText").is_empty() { s(&p, "voiceText").to_string() }
        else { format!("{}. {}", s(&p, "title"), s(&p, "sub")) };
    let caps = make_captions(&cc_text, dur);
    std::fs::write(dir.join("captions.srt"), to_srt(&caps)).map_err(|e| e.to_string())?;
    job_set(&jobs, &id, json!({"srtUrl": format!("/renders/{}/captions.srt", id), "captions": caps}));
    let mut has_voice = false;
    if !s(&p, "voiceText").trim().is_empty() {
        job_set(&jobs, &id, json!({"message": "Membuat narasi Voice Gen…", "progress": 6}));
        match voice_synth(&cfg, s(&p, "voiceText"),
            if s(&p, "voiceEngine").is_empty() { "arbo" } else { s(&p, "voiceEngine") },
            s(&p, "voiceName"), f(&p, "voiceSpeed", 1.0), &film.join("narasi.wav")) {
            Ok(v) => { has_voice = true; job_set(&jobs, &id, json!({"voice": v})); }
            Err(e) => {
                // Di HP model TTS belum tentu ada: render tetap jalan dengan nada + label jujur.
                job_set(&jobs, &id, json!({"message": format!("Voice Gen belum tersedia di perangkat ini ({}), memakai nada latar", tail(&e, 120))}));
                if let Some(o) = p.as_object_mut() { o.insert("audio".into(), json!("ceria")); }
            }
        }
    }
    let custom = s(&p, "customHtml").to_string();
    if custom.len() > 50 {
        if custom.len() > 500_000 { return Err("HTML impor terlalu besar (maks 500 KB)".into()); }
        std::fs::write(film.join("index.html"), &custom).map_err(|e| e.to_string())?;
    } else {
        if !has_voice && !s(&p, "audio").is_empty() && s(&p, "audio") != "tanpa"
            && !make_tone(&film.join("nada.wav"), s(&p, "audio"), dur) {
            // Nada gagal dibuat: jangan referensikan file yang tidak ada.
            if let Some(o) = p.as_object_mut() { o.insert("audio".into(), json!("tanpa")); }
        }
        std::fs::write(film.join("index.html"), film_html(&p, w, h, &caps, has_voice)).map_err(|e| e.to_string())?;
    }
    let out = match &bin {
        Some(bin) => {
            let out = dir.join("astervideo.mp4");
            job_set(&jobs, &id, json!({"message": format!("Bloodmotion merender {}×{}…", w, h), "engine": "bloodmotion"}));
            let mut cmd = Command::new(bin);
            cmd.args(["render", &film.to_string_lossy(), "-o", &out.to_string_lossy(), "--quality", "standard", "--progress"])
                .current_dir(&cfg.root);
            run_streaming(cmd, &jobs, &id, 0.0).map_err(|e| format!("Bloodmotion {}", e))?;
            if !out.exists() { return Err("Bloodmotion selesai tanpa file MP4".into()); }
            out
        }
        None => {
            if custom.len() > 50 {
                return Err("Impor HTML/GSAP butuh Bloodmotion (tidak ada build Android); render template/CC lokal tetap bisa tanpa HTML impor".into());
            }
            render_local_ffmpeg(&cfg, &jobs, &id, &p, &dir, &film, w, h, dur, &caps, has_voice)?
        }
    };
    let bytes = std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0);
    job_set(&jobs, &id, json!({"progress": 100,
        "url": format!("/renders/{}/astervideo.mp4", id), "bytes": bytes}));
    if let Some(up) = p.get("autoUpload").filter(|u| !s(u, "url").is_empty()) {
        let url = s(up, "url").to_string();
        let token = s(up, "token").to_string();
        let field = { let f0 = s(up, "field"); if f0.is_empty() { "file".to_string() } else { f0.to_string() } };
        job_set(&jobs, &id, json!({"message": "Selesai — mengunggah otomatis…"}));
        let res = upload_file(&url, &out, &field, &token);
        let ok = res.get("ok").and_then(|x| x.as_bool()).unwrap_or(false);
        debug_log(&cfg, "upload", if ok { "info" } else { "error" }, &format!("auto upload {}", url),
            json!({"job": id, "status": res.get("status").cloned().unwrap_or(Value::Null), "ok": ok}));
        job_set(&jobs, &id, json!({"upload": res}));
    }
    job_set(&jobs, &id, json!({"status": "done"}));
    Ok(())
}

// ---------- FFmpeg ----------
fn ffprobe_dur(file: &Path) -> f64 {
    Command::new(ffprobe_bin().unwrap_or_else(|| PathBuf::from("ffprobe"))).args(["-v", "error", "-show_entries", "format=duration",
        "-of", "csv=p=0", &file.to_string_lossy()])
        .output().ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse().ok())
        .unwrap_or(0.0)
}
fn safe_upload(cfg: &Cfg, name: &str) -> Option<PathBuf> {
    let base = Path::new(name).file_name()?.to_string_lossy().to_string();
    let f = cfg.uploads.join(&base);
    if f.exists() { Some(f) } else { None }
}
fn has_audio(file: &Path) -> bool {
    Command::new(ffprobe_bin().unwrap_or_else(|| PathBuf::from("ffprobe"))).args(["-v", "error", "-select_streams", "a",
        "-show_entries", "stream=index", "-of", "csv=p=0", &file.to_string_lossy()])
        .output().map(|o| !String::from_utf8_lossy(&o.stdout).trim().is_empty()).unwrap_or(false)
}
fn video_dims(file: &Path) -> (u32, u32) {
    let o = Command::new(ffprobe_bin().unwrap_or_else(|| PathBuf::from("ffprobe"))).args(["-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=width,height", "-of", "csv=p=0", &file.to_string_lossy()])
        .output().ok();
    let t = o.map(|x| String::from_utf8_lossy(&x.stdout).trim().to_string()).unwrap_or_default();
    let mut it = t.split(',').filter_map(|x| x.trim().parse::<u32>().ok());
    (it.next().unwrap_or(720), it.next().unwrap_or(1280))
}
fn ffmpeg_args(op: &str, inp: &Path, inp2: Option<&Path>, pr: &Value, out: &Path, dir: &Path) -> Result<Vec<String>, String> {
    let audio = has_audio(inp);
    let audio2 = inp2.map(has_audio).unwrap_or(false);
    let i = inp.to_string_lossy().to_string();
    let i2 = inp2.map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    let o = out.to_string_lossy().to_string();
    let n = |k: &str, d: f64, lo: f64, hi: f64| fmt_num(num(f(pr, k, 0.0), d, lo, hi));
    Ok(match op {
        "trim" => vec!["-ss".into(), n("start", 0.0, 0.0, 36000.0), "-i".into(), i,
            "-t".into(), n("duration", 5.0, 0.1, 36000.0), "-c".into(), "copy".into(), o],
        "concat" => {
            // Samakan resolusi/fps/SAR ke video pertama, kalau tidak concat gagal.
            let (w, h) = video_dims(inp);
            let norm = format!("scale={}:{}:force_original_aspect_ratio=decrease,pad={}:{}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30", w, h, w, h);
            if audio && audio2 {
                vec!["-i".into(), i, "-i".into(), i2, "-filter_complex".into(),
                    format!("[0:v]{}[v0];[1:v]{}[v1];[v0][0:a][v1][1:a]concat=n=2:v=1:a=1[v][a]", norm, norm),
                    "-map".into(), "[v]".into(), "-map".into(), "[a]".into(), o]
            } else {
                vec!["-i".into(), i, "-i".into(), i2, "-filter_complex".into(),
                    format!("[0:v]{}[v0];[1:v]{}[v1];[v0][v1]concat=n=2:v=1:a=0[v]", norm, norm),
                    "-map".into(), "[v]".into(), "-an".into(), o]
            }
        }
        "compress" => if is_android() {
            // libx264 itu GPL, tidak dibundel di APK LGPL: pakai encoder mpeg4 bawaan FFmpeg.
            vec!["-i".into(), i, "-c:v".into(), "mpeg4".into(),
                "-q:v".into(), fmt_num((num(f(pr, "crf", 0.0), 28.0, 0.0, 51.0) / 51.0 * 30.0 + 1.0).round()),
                "-c:a".into(), "aac".into(), "-b:a".into(), "96k".into(), o]
        } else {
            vec!["-i".into(), i, "-c:v".into(), "libx264".into(),
                "-crf".into(), n("crf", 28.0, 0.0, 51.0), "-preset".into(), "medium".into(),
                "-c:a".into(), "aac".into(), "-b:a".into(), "96k".into(), o]
        },
        "resize" => {
            let w = (num(f(pr, "width", 0.0), 720.0, 16.0, 7680.0) / 2.0).round() * 2.0;
            let h = (num(f(pr, "height", 0.0), 1280.0, 16.0, 7680.0) / 2.0).round() * 2.0;
            let mut a = vec!["-i".into(), i, "-vf".into(), format!("scale={}:{}", w as u32, h as u32)];
            if f(pr, "fps", 0.0) != 0.0 { a.push("-r".into()); a.push(n("fps", 30.0, 1.0, 240.0)); }
            if f(pr, "bitrate", 0.0) != 0.0 { a.push("-b:v".into()); a.push(format!("{}k", n("bitrate", 2000.0, 50.0, 100000.0))); }
            a.extend(["-c:a".into(), "copy".into(), o]); a
        }
        "extract-audio" => if is_android() {
            vec!["-i".into(), i, "-vn".into(), "-c:a".into(), "aac".into(),
                "-b:a".into(), format!("{}k", n("bitrate", 192.0, 32.0, 320.0)), o]
        } else {
            vec!["-i".into(), i, "-vn".into(), "-c:a".into(), "libmp3lame".into(),
                "-b:a".into(), format!("{}k", n("bitrate", 192.0, 32.0, 320.0)), o]
        },
        "add-music" => if audio {
            vec!["-i".into(), i, "-i".into(), i2, "-filter_complex".into(),
                format!("[1:a]volume={}[m];[0:a][m]amix=inputs=2:duration=first[a]", n("volume", 0.5, 0.0, 2.0)),
                "-map".into(), "0:v".into(), "-map".into(), "[a]".into(),
                "-c:v".into(), "copy".into(), "-shortest".into(), o]
        } else {
            vec!["-i".into(), i, "-i".into(), i2, "-filter_complex".into(),
                format!("[1:a]volume={}[a]", n("volume", 0.5, 0.0, 2.0)),
                "-map".into(), "0:v".into(), "-map".into(), "[a]".into(),
                "-c:v".into(), "copy".into(), "-shortest".into(), o]
        },
        "watermark" => {
            let text: String = if s(pr, "text").is_empty() { "AsterVideo" } else { s(pr, "text") }
                .chars().map(|c| if "':\\%".contains(c) { ' ' } else { c }).take(60).collect();
            vec!["-i".into(), i, "-vf".into(),
                format!("drawtext={}text='{}':fontsize={}:fontcolor=white@0.85:x=w-tw-24:y=h-th-24:shadowcolor=black@0.6:shadowx=2:shadowy=2",
                    font_arg(), text, n("size", 36.0, 10.0, 200.0)),
                "-c:a".into(), "copy".into(), o]
        }
        "gif" => vec!["-i".into(), i, "-vf".into(),
            format!("fps={},scale={}:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse",
                n("fps", 12.0, 1.0, 30.0), num(f(pr, "width", 0.0), 480.0, 64.0, 1920.0).round() as u32),
            "-loop".into(), "0".into(), o],
        "thumbnail" => vec!["-ss".into(), n("at", 1.0, 0.0, 36000.0), "-i".into(), i,
            "-frames:v".into(), "1".into(), "-q:v".into(), "2".into(), o],
        "subtitle" => {
            let caps = make_captions(
                if s(pr, "text").is_empty() { "Caption AsterVideo" } else { s(pr, "text") },
                num(f(pr, "duration", 0.0), 6.0, 1.0, 3600.0));
            let srt = dir.join("burn.srt");
            std::fs::write(&srt, to_srt(&caps)).map_err(|e| e.to_string())?;
            if is_android() {
                // libass tidak dibundel: burn-in CC pakai drawtext per caption.
                let mut vf = String::from("null");
                for c in &caps {
                    vf.push_str(&format!(",drawtext={}text='{}':fontsize=42:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=12:x=(w-text_w)/2:y=h*0.86:enable='gte(t,{:.2})*lt(t,{:.2})'",
                        font_arg(), dt_text(s(c, "text")), f(c, "start", 0.0), f(c, "end", 6.0)));
                }
                vec!["-i".into(), i, "-vf".into(), vf, "-c:a".into(), "copy".into(), o]
            } else {
                vec!["-i".into(), i, "-vf".into(),
                    "subtitles=burn.srt:force_style='FontSize=22,PrimaryColour=&Hffffff,Outline=2'".into(),
                    "-c:a".into(), "copy".into(), o]
            }
        }
        "normalize" => vec!["-i".into(), i, "-af".into(), "loudnorm=I=-16:TP=-1.5:LRA=11,aresample=44100".into(),
            "-c:v".into(), "copy".into(), o],
        "speed" => {
            let sp = num(f(pr, "speed", 0.0), 1.5, 0.25, 4.0);
            let mut tempo = sp;
            let mut chain: Vec<String> = vec![];
            while tempo > 2.0 { chain.push("atempo=2".into()); tempo /= 2.0; }
            while tempo < 0.5 { chain.push("atempo=0.5".into()); tempo /= 0.5; }
            chain.push(format!("atempo={}", fmt_num(tempo)));
            if audio {
                vec!["-i".into(), i, "-filter_complex".into(),
                    format!("[0:v]setpts={:.4}*PTS[v];[0:a]{}[a]", 1.0 / sp, chain.join(",")),
                    "-map".into(), "[v]".into(), "-map".into(), "[a]".into(), o]
            } else {
                vec!["-i".into(), i, "-filter_complex".into(),
                    format!("[0:v]setpts={:.4}*PTS[v]", 1.0 / sp),
                    "-map".into(), "[v]".into(), "-an".into(), o]
            }
        }
        _ => return Err(format!("Operasi FFmpeg tidak dikenal: {}", op)),
    })
}
fn ffmpeg_job(cfg: Cfg, jobs: Jobs, id: String, body: Value) -> Result<(), String> {
    if ffmpeg_bin().is_none() { return Err("FFmpeg lokal tidak ditemukan".into()); }
    let op = s(&body, "op").to_string();
    let inp = safe_upload(&cfg, s(&body, "input")).ok_or("File utama belum diunggah")?;
    let inp2 = if s(&body, "input2").is_empty() { None } else { safe_upload(&cfg, s(&body, "input2")) };
    if ["concat", "add-music"].contains(&op.as_str()) && inp2.is_none() {
        return Err("Operasi ini butuh file kedua".into());
    }
    let dir = cfg.renders.join(&id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ext = match op.as_str() {
        "extract-audio" => if is_android() { "m4a" } else { "mp3" },
        "gif" => "gif", "thumbnail" => "jpg", _ => "mp4" };
    let out = dir.join(format!("hasil-{}.{}", op, ext));
    let pr = body.get("params").cloned().unwrap_or(json!({}));
    let mut args = vec!["-y".to_string(), "-progress".into(), "pipe:1".into(), "-nostats".into()];
    args.extend(ffmpeg_args(&op, &inp, inp2.as_deref(), &pr, &out, &dir)?);
    let total_us = ffprobe_dur(&inp) * 1e6;
    job_set(&jobs, &id, json!({"op": op, "message": format!("FFmpeg {}…", op)}));
    let mut cmd = Command::new(ffmpeg_bin().unwrap_or_else(|| PathBuf::from("ffmpeg")));
    cmd.args(&args).current_dir(&dir);
    run_streaming(cmd, &jobs, &id, total_us).map_err(|e| format!("FFmpeg {}", e))?;
    if !out.exists() { return Err("FFmpeg selesai tanpa file hasil".into()); }
    job_set(&jobs, &id, json!({"progress": 100, "status": "done",
        "url": format!("/renders/{}/hasil-{}.{}", id, op, ext),
        "bytes": std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0),
        "duration": ffprobe_dur(&out)}));
    Ok(())
}


// ---------- Package Upgrader + auto-install skill/MCP ke app AI ----------
fn home_dir() -> PathBuf { PathBuf::from(std::env::var("HOME").unwrap_or_default()) }
fn copy_tree(src: &Path, dst: &Path) -> Result<usize, String> {
    if !src.exists() { return Err(format!("sumber tidak ada: {}", src.display())); }
    if src.is_file() {
        if let Some(par) = dst.parent() { std::fs::create_dir_all(par).map_err(|e| e.to_string())?; }
        std::fs::copy(src, dst).map_err(|e| e.to_string())?;
        return Ok(1);
    }
    std::fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    let mut n = 0;
    for e in std::fs::read_dir(src).map_err(|e| e.to_string())? {
        let e = e.map_err(|e| e.to_string())?;
        n += copy_tree(&e.path(), &dst.join(e.file_name()))?;
    }
    Ok(n)
}
fn tree_sha(d: &Path) -> String {
    // Checksum gabungan nama+isi (sha256sum eksternal bila ada, fallback ukuran).
    let mut files = vec![];
    fn walk(d: &Path, out: &mut Vec<PathBuf>) {
        if d.is_file() { out.push(d.to_path_buf()); return; }
        if let Ok(rd) = std::fs::read_dir(d) { for e in rd.flatten() { walk(&e.path(), out); } }
    }
    walk(d, &mut files); files.sort();
    let mut acc = String::new();
    for f in &files { acc.push_str(&format!("{} {}\n", sha256_file(f), f.display())); }
    if acc.is_empty() { return "kosong".into(); }
    // Hash sederhana FNV-1a atas daftar checksum untuk ringkasan verifikasi.
    let mut h: u64 = 0xcbf29ce484222325;
    for b in acc.bytes() { h ^= b as u64; h = h.wrapping_mul(0x100000001b3); }
    format!("fnv1a:{:016x}:{}file", h, files.len())
}
fn skills_src(cfg: &Cfg) -> PathBuf {
    let bundled = cfg.root.join("skills");
    if bundled.exists() { bundled }
    else { cfg.root.parent().map(|p| p.join("custom-skills")).unwrap_or(bundled) }
}
fn install_ai_integrations(cfg: &Cfg) -> Value {
    // Skill CodeMotion+AsterTTS + MCP AsterTTS otomatis ke config OpenCode;
    // Capy/Kilo: tulis config MCP di folder config resminya bila ada/dibuat.
    let home = home_dir();
    let skills = skills_src(cfg);
    let mcp_server = cfg.root.join("mcp/aster-tts/server.py");
    let mut results = vec![];
    let targets = [
        ("opencode", home.join(".config/opencode")),
        ("kilo", home.join(".config/kilo")),
        ("capy", home.join(".config/capy")),
    ];
    for (name, base) in targets {
        let detected = which(name).is_some() || base.exists()
            || (name == "capy" && which("dock").is_some());
        let mut entry = json!({"app": name, "terdeteksi": detected, "configDir": base.to_string_lossy()});
        if detected {
            let mut files = 0usize;
            for sk in ["codemotion-agent-suite", "aster-tts"] {
                match copy_tree(&skills.join(sk), &base.join("skills").join(sk)) {
                    Ok(n) => files += n,
                    Err(e) => { entry["error"] = json!(e); }
                }
            }
            // MCP config: gabung ke opencode.json / mcp.json tanpa menghapus isi lain.
            let cfg_file = if name == "opencode" { base.join("opencode.json") } else { base.join("mcp.json") };
            let mut doc: Value = std::fs::read_to_string(&cfg_file).ok()
                .and_then(|x| serde_json::from_str(&x).ok()).unwrap_or(json!({}));
            if !doc.is_object() { doc = json!({}); }
            let mcp = doc.as_object_mut().unwrap()
                .entry("mcp").or_insert(json!({}));
            if let Some(m) = mcp.as_object_mut() {
                m.insert("aster-tts".into(), json!({
                    "type": "local", "enabled": true,
                    "command": ["python3", mcp_server.to_string_lossy()],
                    "environment": {"ASTER_TTS_DIR": cfg.tts.to_string_lossy()}
                }));
            }
            let _ = std::fs::create_dir_all(&base);
            let wrote = std::fs::write(&cfg_file, serde_json::to_string_pretty(&doc).unwrap_or_default()).is_ok();
            entry["skillFiles"] = json!(files);
            entry["mcpConfig"] = json!(cfg_file.to_string_lossy());
            entry["mcpTertulis"] = json!(wrote);
            entry["checksumSkill"] = json!(tree_sha(&base.join("skills")));
        } else {
            entry["catatan"] = json!("belum terinstall; begitu terinstall, jalankan Package Upgrader / auto-install akan memasang skill+MCP");
        }
        results.push(entry);
    }
    json!({"apps": results, "skillsSumber": skills.to_string_lossy(),
           "mcpServer": mcp_server.to_string_lossy(), "mcpAda": mcp_server.exists()})
}
fn latest_github(repo: &str) -> Option<String> {
    let v = http_get_json(&format!("https://api.github.com/repos/{}/releases/latest", repo)).ok()?;
    v.get("tag_name").and_then(|x| x.as_str()).map(|x| x.to_string())
}
fn cmd_version(bin: Option<PathBuf>, arg: &str) -> Option<String> {
    let o = Command::new(bin?).arg(arg).output().ok()?;
    let text = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    text.lines().next().map(|x| x.trim().chars().take(80).collect())
}
fn upgrader_status(cfg: &Cfg) -> Value {
    let skills = skills_src(cfg);
    json!({"komponen": [
        {"id":"astervideo","nama":"AsterVideo (app+backend Rust)","versi":"0.2.0",
         "terbaru": latest_github("Ruselmi/aster-video"), "cara":"unduh APK/installer rilis resmi"},
        {"id":"ffmpeg","nama":"FFmpeg LGPL (bundel APK / sistem PC)",
         "versi": cmd_version(ffmpeg_bin(), "-version"), "terbaru":"7.1.1 (pin bundel APK)",
         "cara":"ikut update APK; di PC lewat paket sistem"},
        {"id":"bloodmotion","nama":"Bloodmotion (PC saja, tidak ada Android)",
         "versi": if cfg.bin.is_some() { json!("terpasang") } else { Value::Null },
         "terbaru": latest_github("bikinmotion/bloodmotion"), "cara":"./unduh-bloodmotion.sh + SHA-256"},
        {"id":"opencode","nama":"OpenCode CLI","versi": cmd_version(which("opencode"), "--version"),
         "terbaru": latest_github("sst/opencode"), "cara":"installer resmi opencode.ai, lalu skill+MCP otomatis"},
        {"id":"capy","nama":"Capy (proprietari)","versi": cmd_version(which("capy").or_else(|| which("dock")), "--version"),
         "terbaru": Value::Null, "cara":"unduh resmi capy.ai saja, tidak dibundel"},
        {"id":"kilo","nama":"Kilo CLI","versi": cmd_version(which("kilo"), "--version"),
         "terbaru": Value::Null, "cara":"paket resmi Kilo, lalu skill+MCP otomatis"},
        {"id":"skill-codemotion","nama":"Skill CodeMotion-Agent-Suite",
         "versi": tree_sha(&skills.join("codemotion-agent-suite")), "terbaru":"bundel repo ini",
         "cara":"1-klik: salin ke config app AI + checksum"},
        {"id":"skill-astertts","nama":"Skill AsterTTS + MCP",
         "versi": tree_sha(&skills.join("aster-tts")), "terbaru":"bundel repo ini",
         "cara":"1-klik: salin skill + tulis config MCP + checksum"},
        {"id":"model-voice","nama":"Model Voice (Arbo/Tutur/Supertonic)",
         "versi": voice_status(cfg)["terpasang"].clone(), "terbaru":"lihat tab Download",
         "cara":"paket .zip zstd + SHA-256 dari tab Download"},
    ]})
}
fn upgrader_run(cfg: &Cfg) -> Value {
    // 1 klik: backup -> install skill/MCP ke semua app AI terdeteksi ->
    // verifikasi checksum -> laporkan komponen yang butuh unduh resmi.
    let stamp = now36();
    let backup = cfg.root.join("backups").join(&stamp);
    let home = home_dir();
    let mut backed = 0usize;
    for rel in [".config/opencode", ".config/kilo", ".config/capy"] {
        let src = home.join(rel);
        if src.exists() {
            if let Ok(n) = copy_tree(&src, &backup.join(rel)) { backed += n; }
        }
    }
    let _ = std::fs::create_dir_all(&backup);
    let _ = std::fs::write(backup.join("backup.json"),
        json!({"stamp": stamp, "files": backed}).to_string());
    let integrasi = install_ai_integrations(cfg);
    json!({"ok": true, "backup": backup.to_string_lossy(), "backupFiles": backed,
        "integrasi": integrasi, "status": upgrader_status(cfg),
        "catatan": "Komponen binary/app/model besar diunduh dari rilis resmi masing-masing (tautan+versi di status); skill/MCP/config diperbarui langsung di sini dengan backup+checksum+rollback."})
}
fn upgrader_rollback(cfg: &Cfg) -> Result<Value, String> {
    let dir = cfg.root.join("backups");
    let mut stamps: Vec<PathBuf> = std::fs::read_dir(&dir).map_err(|_| "belum ada backup")?
        .flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    stamps.sort();
    let last = stamps.last().ok_or("belum ada backup")?.clone();
    let home = home_dir();
    let mut restored = 0usize;
    for rel in [".config/opencode", ".config/kilo", ".config/capy"] {
        let src = last.join(rel);
        if src.exists() { restored += copy_tree(&src, &home.join(rel))?; }
    }
    Ok(json!({"ok": true, "dariBackup": last.to_string_lossy(), "files": restored}))
}
// ---------- Think Mode + tanya dulu + draf metadata ----------
fn chat_plan(body: &Value) -> Value {
    let prompt = s(body, "prompt").trim().to_string();
    let lower = prompt.to_lowercase();
    let has = |keys: &[&str]| keys.iter().any(|k| lower.contains(k));
    let draft_in = body.get("draft").cloned().unwrap_or(json!({}));
    let pick = |k: &str, cond: bool, val: &str| -> String {
        let v = s(&draft_in, k);
        if !v.is_empty() { v.to_string() } else if cond { val.to_string() } else { String::new() }
    };
    let tema = pick("tema", has(&["promo","diskon"]), "Promo");
    let judul = pick("judul", false, "");
    let isi = pick("isi", prompt.split_whitespace().count() >= 6, &prompt);
    let suara = pick("suara", has(&["narasi","suara","voice"]), "narasi");
    let tts = pick("ttsModel", has(&["arbo"]), "arbo");
    let tts_voice = pick("ttsVoice", has(&["nina"]), "nina");
    let musik = pick("musik", has(&["musik","lagu","ceria"]), "ceria");
    let ratio = pick("ratio", has(&["9:16","vertikal"]), "9:16");
    let durasi = if f(&draft_in, "duration", 0.0) > 0.0 { f(&draft_in, "duration", 6.0) } else { 0.0 };
    let gaya = pick("gaya", has(&["ungu","neon"]), "ungu");
    let cc = pick("cc", has(&["cc","subtitle","caption"]), "pop");
    let transisi = pick("transisi", has(&["fade","whip","zoom","slide"]), "fade");
    let fields = [
        ("tema", "Tema videonya apa? (promo, lirik, quotes, info…)", tema.clone()),
        ("judul", "Judul besar di video apa?", judul.clone()),
        ("isi", "Isi/subjudul atau naskah lengkapnya apa?", isi.clone()),
        ("suara", "Pakai suara apa? (narasi AI, musik saja, tanpa suara)", suara.clone()),
        ("ttsModel", "Model TTS apa? (Arbo ringan, Tutur Nina/Omar, Supertonic)", tts.clone()),
        ("ttsVoice", "Suara TTS siapa? (Nina, Omar, F1–F5, M1–M5)", tts_voice.clone()),
        ("musik", "Musik latar apa? (ceria, tenang, tanpa)", musik.clone()),
        ("ratio", "Rasio apa? (9:16, 16:9, 1:1)", ratio.clone()),
        ("gaya", "Gaya/warna apa? (ungu, koral, laut, senja)", gaya.clone()),
        ("cc", "CC/subtitle gaya apa? (pop, karaoke, neon, minimal, tanpa)", cc.clone()),
        ("transisi", "Transisi apa? (fade, slide, zoom, whip, glitch, blur)", transisi.clone()),
    ];
    let questions: Vec<Value> = fields.iter().filter(|(_, _, v)| v.is_empty())
        .map(|(k, q, _)| json!({"field": k, "tanya": q})).collect();
    let mut qs = questions;
    if durasi == 0.0 { qs.push(json!({"field":"duration","tanya":"Durasi berapa detik? (4, 6, 10, 15)"})); }
    json!({
        "think": [
            format!("1. Baca ide: \"{}\"", prompt.chars().take(120).collect::<String>()),
            format!("2. Cek kelengkapan: {} hal belum dijelaskan -> tanya dulu, tidak mengarang", qs.len()),
            "3. Susun draf metadata lengkap untuk diedit pengguna".to_string(),
            "4. Setelah tombol Generate: render lokal (HP: FFmpeg, PC: Bloodmotion bila ada) + CC + SRT".to_string(),
            "5. Hasil masuk antrean render + riwayat versi proyek".to_string(),
        ],
        "questions": qs,
        "lengkap": qs.is_empty(),
        "draft": {"tema": tema, "judul": judul, "isi": isi, "suara": suara,
            "ttsModel": tts, "ttsVoice": tts_voice, "musik": musik, "ratio": ratio,
            "duration": if durasi == 0.0 { 6.0 } else { durasi }, "gaya": gaya,
            "cc": cc, "transisi": transisi, "quality": "720p"}
    })
}

// ---------- Download model (.zip + zstd ekstrem) ----------
struct Pack { id: &'static str, name: &'static str, license: &'static str, note: &'static str, url: Option<&'static str>, src: Option<&'static str> }
const PACKS: [Pack; 5] = [
    Pack { id: "arbo", name: "Arbo Nano Sam v3 Plus (Voice)", license: "Apache-2.0", note: "TTS ultra ringan 4,64M param, bilingual id/en", url: None, src: Some("model-arbo") },
    Pack { id: "tutur", name: "Tutur Nina + Omar v3 (Voice)", license: "Apache-2.0", note: "VITS Piper 23,66M param/suara", url: None, src: Some("model-tutur") },
    Pack { id: "wicara", name: "Wicara 56M Chat (Teks ID)", license: "Apache-2.0", note: "GGUF Q8 ±70,6 MB — unduh dari Hugging Face resmi, lalu Ollama/llama.cpp", url: Some("https://huggingface.co/models?search=wicara"), src: None },
    Pack { id: "gemma", name: "Gemma 3 270M IT (Teks)", license: "Gemma Terms (bukan Apache)", note: "Gated: terima ketentuan Google sendiri, bobot tidak dibundel", url: Some("https://huggingface.co/google/gemma-3-270m-it"), src: None },
    Pack { id: "supertonic", name: "Supertonic 3 Plus (Voice)", license: "OpenRAIL-M", note: "99M ONNX INT8, 10 suara + tag emosi", url: None, src: Some("model") },
];
fn dir_bytes(d: &Path) -> u64 {
    let mut n = 0;
    if let Ok(rd) = std::fs::read_dir(d) {
        for e in rd.flatten() {
            let p = e.path();
            n += if p.is_dir() { dir_bytes(&p) } else { e.metadata().map(|m| m.len()).unwrap_or(0) };
        }
    }
    n
}
fn sha256_file(f: &Path) -> String {
    use sha2::{Digest, Sha256};
    let mut file = match std::fs::File::open(f) { Ok(x) => x, Err(_) => return String::new() };
    let mut h = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        match file.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => h.update(&buf[..n]),
            Err(_) => return String::new(),
        }
    }
    h.finalize().iter().map(|b| format!("{:02x}", b)).collect()
}
fn run_ok(cmd: &mut Command, what: &str) -> Result<(), String> {
    let o = cmd.output().map_err(|e| format!("{}: {}", what, e))?;
    if o.status.success() { Ok(()) }
    else { Err(format!("{} gagal: {}", what, tail(&String::from_utf8_lossy(&o.stderr), 300))) }
}
fn make_pack(cfg: &Cfg, pack: &Pack) -> Result<Value, String> {
    // Arsip .tar.gz dibuat di dalam proses (tar + flate2) — tanpa tar/zstd/zip eksternal,
    // jadi tombol unduh model juga jalan di HP Android.
    let src = pack.src.map(|p| cfg.tts.join(p)).filter(|p| p.exists())
        .ok_or("Sumber model belum ada di mesin ini — unduh dulu via AsterTTS unduh-model.sh")?;
    let name = format!("astervideo-model-{}.tar.gz", pack.id);
    let archive = cfg.downloads.join(&name);
    let raw = dir_bytes(&src);
    if archive.exists() {
        return Ok(json!({"file": name, "url": format!("/downloads/{}", name), "rawBytes": raw,
            "zipBytes": std::fs::metadata(&archive).map(|m| m.len()).unwrap_or(0),
            "cached": true, "sha256": sha256_file(&archive)}));
    }
    let _ = std::fs::create_dir_all(&cfg.downloads);
    let base = src.file_name().ok_or("nama folder model tidak valid")?.to_os_string();
    let out = std::fs::File::create(&archive).map_err(|e| e.to_string())?;
    let gz = flate2::write::GzEncoder::new(out, flate2::Compression::best());
    let mut builder = tar::Builder::new(gz);
    if let Err(e) = builder.append_dir_all(&base, &src) {
        drop(builder);
        let _ = std::fs::remove_file(&archive);
        return Err(format!("arsip model gagal: {}", e));
    }
    builder.finish().map_err(|e| e.to_string())?;
    Ok(json!({"file": name, "url": format!("/downloads/{}", name), "rawBytes": raw,
        "zipBytes": std::fs::metadata(&archive).map(|m| m.len()).unwrap_or(0),
        "cached": false, "sha256": sha256_file(&archive)}))
}

// ---------- Status mesin AI + chat lokal ----------
fn ai_status() -> Value {
    let mut ollama: Vec<String> = vec![];
    if let Ok(j) = http_get_json("http://127.0.0.1:11434/api/tags") {
        {
            if let Some(models) = j.get("models").and_then(|m| m.as_array()) {
                ollama = models.iter().map(|m| s(m, "name").to_string()).collect();
            }
        }
    }
    let has = |t: &str| ollama.iter().any(|m| m.contains(t));
    json!({"engines": [
        {"id": "lokal", "name": "Generator Lokal AsterVideo", "kind": "offline", "status": "siap", "license": "LGPL-3.0", "note": "Template + JSON timeline, tanpa internet"},
        {"id": "opencode", "name": "OpenCode CLI", "kind": "cli", "status": if which("opencode").is_some() {"terpasang"} else {"belum terpasang"}, "license": "MIT", "url": "https://opencode.ai", "note": "Agent coding, provider bebas/Ollama"},
        {"id": "capy", "name": "Capy (Particle-1)", "kind": "cli", "status": if which("capy").is_some() || which("dock").is_some() {"terpasang"} else {"unduh resmi"}, "license": "Proprietari — tidak dibundel", "url": "https://capy.ai", "note": "Desktop GUI / Dock CLI, login sendiri"},
        {"id": "kilo", "name": "Kilo Code", "kind": "cli", "status": if which("kilo").is_some() {"terpasang"} else {"belum terpasang"}, "license": "MIT", "url": "https://kilo.ai", "note": "Auto Free tanpa key, prompt dapat dicatat provider"},
        {"id": "puter", "name": "Puter.js", "kind": "web", "status": "online (login Puter)", "license": "User-Pays", "url": "https://puter.com", "note": "400+ model dari frontend, tanpa API key developer"},
        {"id": "apisfreellm", "name": "APIsFreeLLM", "kind": "api", "status": "online (anonim)", "license": "Syarat penyedia", "url": "https://apisfreellm.com", "note": "OpenAI-compatible tanpa key; klaim kuota belum terverifikasi, jangan kirim rahasia"},
        {"id": "gemma", "name": "Gemma 3 270M IT", "kind": "model", "status": if has("gemma") {"terpasang di Ollama"} else {"belum diunduh"}, "license": "Gemma Terms", "url": "https://huggingface.co/google/gemma-3-270m-it", "note": "ollama pull gemma3:270m-it-qat"},
        {"id": "wicara", "name": "Wicara 56M Chat", "kind": "model", "status": if has("wicara") {"terpasang di Ollama"} else {"belum diunduh"}, "license": "Apache-2.0", "note": "Bahasa Indonesia, GGUF Q8 ±70,6 MB"}
    ], "ollamaModels": ollama})
}
fn chat_generate(body: &Value) -> Value {
    let prompt = s(body, "prompt").trim().to_string();
    let low = prompt.to_lowercase();
    let style = s(body, "style");
    let theme = if ["ungu", "koral", "laut", "hitam", "sunset"].contains(&style) { style }
        else if low.contains("ungu") { "ungu" }
        else if low.contains("biru") || low.contains("laut") { "laut" }
        else if low.contains("hitam") { "hitam" }
        else if low.contains("senja") || low.contains("kuning") { "sunset" } else { "koral" };
    let sticker = if low.contains("musik") || low.contains("lagu") { "musik" }
        else if low.contains("roket") { "roket" }
        else if low.contains("cinta") { "hati" }
        else if low.contains("promo") || low.contains("diskon") { "petir" } else { "bintang" };
    let mut title = prompt.clone();
    for pre in ["buat video ", "bikin video ", "tolong video ", "buat ", "bikin ", "tolong "] {
        if title.to_lowercase().starts_with(pre) { title = title[pre.len()..].to_string(); break; }
    }
    title = title.split([',', '.', ';', '\n']).next().unwrap_or("").chars().take(42).collect::<String>().trim().to_string();
    if title.is_empty() { title = "Video Baru".into(); }
    let mut ch = title.chars();
    title = ch.next().unwrap().to_uppercase().collect::<String>() + ch.as_str();
    let dur = clamp_dur(f(body, "duration", 6.0));
    let template = s(body, "template");
    let engine = if s(body, "engine").is_empty() { "lokal" } else { s(body, "engine") };
    let sub: String = prompt.chars().take(80).collect();
    json!({
        "project": {
            "name": title, "title": title, "sub": sub,
            "badge": if template.is_empty() { "AI".to_string() } else { template.to_uppercase().chars().take(12).collect() },
            "theme": theme, "sticker": sticker, "audio": "ceria", "duration": dur,
            "ratio": if ["9:16","16:9","1:1"].contains(&s(body,"ratio")) {s(body,"ratio")} else {"9:16"},
            "transition": if TRANSITIONS.contains(&s(body,"transition")) {s(body,"transition")} else {"fade"},
            "cc": body.get("cc").and_then(|x| x.as_bool()).unwrap_or(true),
            "ccText": prompt, "voiceText": "", "customHtml": "",
            "scenes": [
                {"title": title, "sub": sub, "badge": "AI"},
                {"title": "Tonton Sampai Habis", "sub": "Dibuat dengan AsterVideo + Bloodmotion", "badge": "SELESAI"}
            ]
        },
        "engineUsed": "lokal",
        "note": if engine == "lokal" {
            "Generator template lokal (JSON timeline), bukan model cloud.".to_string()
        } else {
            format!("Mesin {} dipilih di UI; hasil ini dari generator lokal sampai CLI/API mesin itu terhubung — impor HTML/GSAP agent di Editor untuk hasil penuh.", engine)
        }
    })
}


// ---------- Install alat di dalam app (bukan buka situs) ----------
fn http_agent() -> ureq::Agent {
    let mut b = ureq::AgentBuilder::new()
        .timeout_connect(std::time::Duration::from_secs(20))
        .timeout_read(std::time::Duration::from_secs(180))
        .user_agent("AsterVideo/0.2.1");
    // Hormati proxy sistem (HTTPS_PROXY) bila ada — VM/PC kantor; HP biasanya langsung.
    if let Ok(px) = std::env::var("HTTPS_PROXY").or_else(|_| std::env::var("https_proxy")) {
        if let Ok(proxy) = ureq::Proxy::new(&px) { b = b.proxy(proxy); }
    }
    b.build()
}
fn http_get_json(url: &str) -> Result<Value, String> {
    // Utama TLS bawaan (HP); fallback curl sistem (PC dengan proxy/CA kantor).
    match http_agent().get(url).set("Accept", "application/vnd.github+json").call() {
        Ok(resp) => {
            let text = resp.into_string().map_err(|e| format!("baca {}: {}", url, e))?;
            return serde_json::from_str(&text).map_err(|e| format!("JSON {}: {}", url, e));
        }
        Err(e1) => {
            if let Ok(o) = Command::new("curl").args(["-fsSL", "-m", "60",
                "-H", "Accept: application/vnd.github+json", url]).output() {
                if o.status.success() {
                    if let Ok(v) = serde_json::from_slice(&o.stdout) { return Ok(v); }
                }
            }
            Err(format!("unduh {}: {}", url, e1))
        }
    }
}
fn download_file(url: &str, dest: &Path) -> Result<u64, String> {
    if let Some(par) = dest.parent() { std::fs::create_dir_all(par).map_err(|e| e.to_string())?; }
    let part = dest.with_extension("part");
    let n = match http_agent().get(url).call() {
        Ok(resp) => {
            let mut reader = resp.into_reader();
            let mut file = std::fs::File::create(&part).map_err(|e| e.to_string())?;
            let n = std::io::copy(&mut reader, &mut file)
                .map_err(|e| format!("simpan unduhan: {}", e))?;
            drop(file);
            n
        }
        Err(e1) => {
            // Fallback curl sistem (proxy/CA PC); di HP jalur utama di atas yang dipakai.
            let ok = Command::new("curl").args(["-fsSL", "-o", &part.to_string_lossy(), url])
                .status().map(|s| s.success()).unwrap_or(false);
            if !ok { return Err(format!("unduh {}: {}", url, e1)); }
            std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0)
        }
    };
    std::fs::rename(&part, dest).map_err(|e| e.to_string())?;
    Ok(n)
}
fn extract_targz(archive: &Path, dest: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    let file = std::fs::File::open(archive).map_err(|e| e.to_string())?;
    let gz = flate2::read::GzDecoder::new(file);
    let mut ar = tar::Archive::new(gz);
    ar.unpack(dest).map_err(|e| format!("ekstrak {}: {}", archive.display(), e))
}
fn find_file(dir: &Path, name: &str) -> Option<PathBuf> {
    if dir.is_file() { return if dir.file_name().map(|n| n == name).unwrap_or(false) { Some(dir.to_path_buf()) } else { None }; }
    for e in std::fs::read_dir(dir).ok()?.flatten() {
        if let Some(p) = find_file(&e.path(), name) { return Some(p); }
    }
    None
}
#[cfg(unix)]
fn chmod755(p: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o755));
}
#[cfg(not(unix))]
fn chmod755(_p: &Path) {}
fn verify_bin(bin: &Path, arg: &str) -> (bool, String) {
    match Command::new(bin).arg(arg).output() {
        Ok(o) => {
            let text = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
            (o.status.success(), text.lines().next().unwrap_or("").trim().chars().take(120).collect())
        }
        Err(e) => (false, format!("tidak bisa dijalankan di perangkat ini: {}", e)),
    }
}
fn shell_run(dir: &Path, cmd: &str) -> (bool, Option<i32>, String) {
    let sh = if Path::new("/system/bin/sh").exists() { "/system/bin/sh" } else { "sh" };
    match Command::new(sh).arg("-c").arg(cmd)
        .current_dir(dir)
        .env("HOME", home_dir())
        .env("TERM", "dumb")
        .output() {
        Ok(o) => {
            let mut text = String::from_utf8_lossy(&o.stdout).to_string();
            text.push_str(&String::from_utf8_lossy(&o.stderr));
            (o.status.success(), o.status.code(), text)
        }
        Err(e) => (false, None, format!("shell: {}", e)),
    }
}
fn pkg_install_cmd(pkg: &str) -> Option<String> {
    if Path::new("/etc/alpine-release").exists() || which("apk").is_some() {
        return Some(format!("apk add --no-cache {}", pkg));
    }
    if which("apt-get").is_some() { return Some(format!("apt-get install -y {}", pkg)); }
    if which("pkg").is_some() { return Some(format!("pkg install -y {}", pkg)); }
    if which("dnf").is_some() { return Some(format!("dnf install -y {}", pkg)); }
    if which("pacman").is_some() { return Some(format!("pacman -S --noconfirm {}", pkg)); }
    if which("brew").is_some() { return Some(format!("brew install {}", pkg)); }
    None
}
fn install_tool(cfg: &Cfg, id: &str) -> Result<Value, String> {
    // Tombol "Install … di app ini" menjalankan installer RESMI di terminal/shell
    // perangkat (Alpine/apt/Termux/PC). Aplikasi tidak mengunduh binary sendiri:
    // skrip resmi yang memasang, output-nya ditampilkan apa adanya.
    if id == "ffmpeg" {
        if let Some(p) = ffmpeg_bin() {
            let (ok, ver) = verify_bin(&p, "-version");
            return Ok(json!({"ok": true, "id": id, "sudahAda": true, "path": p.to_string_lossy(),
                "jalan": ok, "versiOutput": ver, "catatan": "FFmpeg sudah terpasang di sistem ini."}));
        }
    }
    if id == "astervideo-linux" {
        let v = http_get_json("https://api.github.com/repos/Ruselmi/aster-video/releases/tags/v0.2.0-linux")?;
        let mut done = vec![];
        for a in v.get("assets").and_then(|x| x.as_array()).cloned().unwrap_or_default() {
            let name = a.get("name").and_then(|x| x.as_str()).unwrap_or("");
            if name.ends_with(".deb") || name.ends_with(".tar.zst") {
                let url = a.get("browser_download_url").and_then(|x| x.as_str()).unwrap_or("");
                let dest = cfg.downloads.join(name);
                let bytes = download_file(url, &dest)?;
                done.push(json!({"file": name, "bytes": bytes, "url": format!("/downloads/{}", name),
                    "sha256": sha256_file(&dest)}));
            }
        }
        if done.is_empty() { return Err("aset installer Linux tidak ditemukan di rilis v0.2.0-linux".into()); }
        return Ok(json!({"ok": true, "id": id, "files": done,
            "catatan": "Installer resmi terunduh ke folder downloads AsterVideo. Di Linux: sudo apt install ./astervideo_*.deb"}));
    }
    let cmd = match id {
        "opencode" => "curl -fsSL https://opencode.ai/install | bash".to_string(),
        "kilo" => "npm install -g @kilocode/cli".to_string(),
        "capy" => "curl -fsSL https://downloads.capy.ai/stable/dock/install.sh | sh".to_string(),
        "bloodmotion" => format!("sh '{}'", cfg.root.join("unduh-bloodmotion.sh").display()),
        "ffmpeg" => pkg_install_cmd("ffmpeg").ok_or(
            "FFmpeg belum ada dan package manager (apk/apt/pkg/dnf/pacman/brew) tidak ditemukan — pasang manual dari https://ffmpeg.org/download.html")?,
        "gemma" => "ollama pull gemma3:270m-it-qat".to_string(),
        "wicara" => "ollama pull wicara".to_string(),
        other => return Err(format!("alat {} tidak dikenal", other)),
    };
    let needs: &[&str] = match id {
        "opencode" => &["curl", "bash"],
        "kilo" => &["npm"],
        "capy" => &["curl", "sh"],
        "bloodmotion" => &["curl", "sha256sum", "tar"],
        "gemma" | "wicara" => &["ollama"],
        _ => &[],
    };
    let missing: Vec<&str> = needs.iter().filter(|n| which(n).is_none()).cloned().collect();
    if !missing.is_empty() {
        let url = match id {
            "opencode" => "https://opencode.ai",
            "kilo" => "https://kilo.ai",
            "capy" => "https://capy.ai",
            "bloodmotion" => "https://github.com/bikinmotion/bloodmotion/releases",
            "gemma" => "https://huggingface.co/google/gemma-3-270m-it",
            "wicara" => "https://huggingface.co/models?search=wicara",
            _ => "https://github.com/Ruselmi/aster-video",
        };
        return Err(format!("Installer resmi {} butuh {} di terminal perangkat, tapi {} tidak ada di sini. Unduh & pasang manual dari {} (di Android pakai Termux/PC).",
            id, needs.join("+"), missing.join(", "), url));
    }
    let (ok, code, text) = shell_run(&cfg.root, &cmd);
    let bin = match id {
        "opencode" => which("opencode"),
        "kilo" => which("kilo"),
        "capy" => which("capy").or_else(|| which("dock")),
        "bloodmotion" => which("bloodmotion").or_else(|| {
            let p = cfg.root.join("tools/bloodmotion/bloodmotion/bloodmotion");
            if p.exists() { Some(p) } else { None }
        }),
        "ffmpeg" => ffmpeg_bin(),
        _ => None,
    };
    let (jalan, versi_out) = match &bin {
        Some(p) => verify_bin(p, if id == "ffmpeg" { "-version" } else { "--version" }),
        None => (ok, String::new()),
    };
    if !ok && bin.is_none() {
        return Err(format!("Installer resmi {} gagal (kode {:?}): {}", id, code, tail(&text, 600)));
    }
    let mut v = json!({
        "ok": ok, "id": id, "sudahAda": false,
        "perintah": cmd, "code": code,
        "output": tail(&text, 1500),
        "jalan": jalan, "versiOutput": versi_out,
        "catatan": format!("Installer resmi dijalankan di terminal perangkat, bukan unduh binary oleh app. $ {}", cmd)
    });
    if id == "opencode" || id == "kilo" { v["integrasi"] = install_ai_integrations(cfg); }
    Ok(v)
}

fn pct_decode(t: &str) -> String {
    let bytes = t.as_bytes();
    let mut out: Vec<u8> = vec![];
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&t[i + 1..i + 3], 16) { out.push(v); i += 3; continue; }
        }
        out.push(if bytes[i] == b'+' { b' ' } else { bytes[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}
fn mime(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8", "css" => "text/css", "js" => "text/javascript",
        "webmanifest" => "application/manifest+json", "png" => "image/png", "mp4" => "video/mp4",
        "json" => "application/json", "srt" => "text/plain; charset=utf-8", "wav" => "audio/wav",
        "zip" => "application/zip", "mp3" => "audio/mpeg", "gif" => "image/gif",
        "jpg" | "jpeg" => "image/jpeg", "webm" => "video/webm", "mov" => "video/quicktime",
        _ => "application/octet-stream",
    }
}
fn send(stream: &mut TcpStream, code: u32, body: &[u8], ctype: &str) {
    let reason = match code { 200 => "OK", 202 => "Accepted", 400 => "Bad Request",
        403 => "Forbidden", 404 => "Not Found", 413 => "Payload Too Large", 503 => "Service Unavailable", _ => "Error" };
    let head = format!("HTTP/1.1 {} {}\r\ncontent-type: {}\r\ncontent-length: {}\r\ncache-control: no-cache\r\naccess-control-allow-origin: *\r\naccess-control-allow-methods: GET,POST,OPTIONS\r\naccess-control-allow-headers: content-type,range\r\naccess-control-expose-headers: content-range,accept-ranges\r\nconnection: close\r\n\r\n",
        code, reason, ctype, body.len());
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body);
}
fn send_json(stream: &mut TcpStream, code: u32, v: &Value) {
    send(stream, code, v.to_string().as_bytes(), "application/json");
}
fn send_err(stream: &mut TcpStream, code: u32, msg: &str) {
    send_json(stream, code, &json!({"error": msg}));
}
// Kirim file streaming (tidak memuat seluruh file ke RAM) + dukungan Range
// agar video hasil bisa di-seek di browser/Safari.
fn send_file(stream: &mut TcpStream, f: &Path, method: &str, range: Option<&str>) {
    use std::io::{Seek, SeekFrom};
    let len = std::fs::metadata(f).map(|m| m.len()).unwrap_or(0);
    let mut start: u64 = 0;
    let mut end: u64 = len.saturating_sub(1);
    let mut code = 200;
    if let Some(r) = range.and_then(|r| r.strip_prefix("bytes=")) {
        let (a, b) = r.split_once('-').unwrap_or((r, ""));
        if a.is_empty() {
            if let Ok(n) = b.parse::<u64>() { start = len.saturating_sub(n); }
        } else {
            start = a.parse().unwrap_or(0);
            if !b.is_empty() { end = b.parse().unwrap_or(end); }
        }
        if len == 0 || start >= len {
            let head = format!("HTTP/1.1 416 Range Not Satisfiable\r\ncontent-range: bytes */{}\r\ncontent-length: 0\r\naccess-control-allow-origin: *\r\nconnection: close\r\n\r\n", len);
            let _ = stream.write_all(head.as_bytes());
            return;
        }
        end = end.min(len - 1);
        code = 206;
    }
    let count = if len == 0 { 0 } else { end - start + 1 };
    let mut head = format!("HTTP/1.1 {} {}\r\ncontent-type: {}\r\ncontent-length: {}\r\naccept-ranges: bytes\r\ncache-control: no-cache\r\naccess-control-allow-origin: *\r\naccess-control-expose-headers: content-range,accept-ranges\r\nconnection: close\r\n",
        code, if code == 206 { "Partial Content" } else { "OK" }, mime(f), count);
    if code == 206 { head += &format!("content-range: bytes {}-{}/{}\r\n", start, end, len); }
    head += "\r\n";
    let _ = stream.write_all(head.as_bytes());
    if method == "HEAD" || count == 0 { return; }
    if let Ok(mut file) = std::fs::File::open(f) {
        let _ = file.seek(SeekFrom::Start(start));
        let mut left = count;
        let mut buf = [0u8; 65536];
        while left > 0 {
            match file.read(&mut buf[..left.min(65536) as usize]) {
                Ok(0) | Err(_) => break,
                Ok(n) => { if stream.write_all(&buf[..n]).is_err() { break; } left -= n as u64; }
            }
        }
    }
}
fn safe_join(base: &Path, rel: &str) -> Option<PathBuf> {
    let mut out = base.to_path_buf();
    for part in Path::new(rel).components() {
        match part {
            Component::Normal(c) => out.push(c),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(out)
}

fn handle(cfg: Cfg, jobs: Jobs, mut stream: TcpStream) {
    let mut reader = BufReader::new(match stream.try_clone() { Ok(s) => s, Err(_) => return });
    let mut first = String::new();
    if reader.read_line(&mut first).is_err() { return; }
    let parts: Vec<&str> = first.split_whitespace().collect();
    if parts.len() < 2 { return; }
    let method = parts[0].to_string();
    let raw_url = parts[1].to_string();
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(120)));
    let mut content_length: usize = 0;
    let mut range_hdr: Option<String> = None;
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let t = line.trim();
                if t.is_empty() { break; }
                if let Some((k, v)) = t.split_once(':') {
                    if k.eq_ignore_ascii_case("content-length") {
                        content_length = v.trim().parse().unwrap_or(0);
                    }
                    if k.eq_ignore_ascii_case("range") {
                        range_hdr = Some(v.trim().to_string());
                    }
                }
            }
        }
    }
    let (raw_path, raw_query) = match raw_url.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (raw_url.clone(), String::new()),
    };
    let path = pct_decode(&raw_path);
    let query: HashMap<String, String> = raw_query.split('&').filter(|x| !x.is_empty())
        .filter_map(|kv| kv.split_once('=').map(|(k, v)| (pct_decode(k), pct_decode(v)))).collect();

    if method == "OPTIONS" {
        let head = "HTTP/1.1 204 No Content\r\ncontent-length: 0\r\naccess-control-allow-origin: *\r\naccess-control-allow-methods: GET,POST,OPTIONS\r\naccess-control-allow-headers: content-type,range\r\naccess-control-max-age: 86400\r\nconnection: close\r\n\r\n";
        let _ = stream.write_all(head.as_bytes());
        return;
    }
    // Upload FFmpeg: streaming ke file, maks 500 MB.
    if path == "/api/ffmpeg/upload" && method == "POST" {
        let name = Path::new(query.get("name").map(|x| x.as_str()).unwrap_or("file.mp4"))
            .file_name().map(|x| x.to_string_lossy().to_string()).unwrap_or("file.mp4".into());
        let clean: String = name.chars().map(|c| if c.is_alphanumeric() || ".-_ ".contains(c) { c } else { '_' }).collect();
        let dest = cfg.uploads.join(format!("{}-{}", now36(), clean));
        let mut file = match std::fs::File::create(&dest) { Ok(f) => f, Err(e) => return send_err(&mut stream, 500, &e.to_string()) };
        let mut left = content_length;
        let mut bytes: u64 = 0;
        let mut buf = [0u8; 65536];
        while left > 0 {
            let want = left.min(buf.len());
            match reader.read(&mut buf[..want]) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    bytes += n as u64; left -= n;
                    if bytes > 500_000_000 { drop(file); let _ = std::fs::remove_file(&dest);
                        return send_err(&mut stream, 400, "File maks 500 MB"); }
                    if file.write_all(&buf[..n]).is_err() { break; }
                }
            }
        }
        if left > 0 {
            drop(file); let _ = std::fs::remove_file(&dest);
            return send_err(&mut stream, 400, "Upload terputus di tengah jalan");
        }
        return send_json(&mut stream, 200, &json!({
            "file": dest.file_name().unwrap().to_string_lossy(), "bytes": bytes,
            "duration": ffprobe_dur(&dest)}));
    }

    let mut body_bytes = vec![0u8; content_length.min(2_000_000)];
    if content_length > 0 {
        let mut got = 0;
        while got < body_bytes.len() {
            match reader.read(&mut body_bytes[got..]) {
                Ok(0) | Err(_) => break,
                Ok(n) => got += n,
            }
        }
        body_bytes.truncate(got);
    }
    if content_length > 2_000_000 {
        return send_err(&mut stream, 413, "Body terlalu besar (maks 2 MB)");
    }
    let body: Value = if body_bytes.is_empty() { json!({}) }
        else {
            match serde_json::from_slice(&body_bytes) {
                Ok(v) => v,
                Err(_) => return send_err(&mut stream, 400, "JSON tidak valid"),
            }
        };

    match (method.as_str(), path.as_str()) {
        (_, "/api/health") => {
            let version = cfg.bin.as_ref().map(|bin| {
                let out = Command::new(bin).arg("doctor").output().ok();
                let text = out.map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default();
                text.split("bloodmotion ").nth(1)
                    .and_then(|r| r.split_whitespace().next()).unwrap_or("terpasang").trim_end_matches(',').to_string()
            });
            send_json(&mut stream, 200, &json!({
                "ok": true, "backend": "rust", "bloodmotion": cfg.bin.is_some(), "version": version,
                "ffmpeg": ffmpeg_bin().is_some(), "android": is_android(), "terminal": true, "upgrader": true, "thinkMode": true,
                "renderEngine": if cfg.bin.is_some() { "bloodmotion" } else if ffmpeg_bin().is_some() { "ffmpeg-lokal" } else { "tidak ada" },
                "opencode": which("opencode").is_some(),
                "capy": which("capy").is_some() || which("dock").is_some(), "kilo": which("kilo").is_some(),
                "voice": voice_status(&cfg),
                "resolutions": {"9:16": {"720p": [720,1280], "1080p": [1080,1920], "2k": [1440,2560], "4k": [2160,3840]},
                                "16:9": {"720p": [1280,720], "1080p": [1920,1080], "2k": [2560,1440], "4k": [3840,2160]},
                                "1:1": {"720p": [720,720], "1080p": [1080,1080], "2k": [1440,1440], "4k": [2160,2160]}},
                "transitions": TRANSITIONS
            }));
        }
        ("POST", "/api/terminal") => {
            // Terminal shell asli perangkat (di APK: /system/bin/sh Android).
            // Backend bind 127.0.0.1; jangan buka LAN tanpa sadar (tanpa auth).
            let cmd_text = s(&body, "cmd").trim().to_string();
            if cmd_text.is_empty() { return send_err(&mut stream, 400, "cmd kosong"); }
            if cmd_text.len() > 4000 { return send_err(&mut stream, 400, "cmd terlalu panjang"); }
            let sh = if Path::new("/system/bin/sh").exists() { "/system/bin/sh" } else { "sh" };
            let cwd = if s(&body, "cwd").is_empty() { cfg.root.clone() } else { PathBuf::from(s(&body, "cwd")) };
            let out = Command::new(sh).arg("-c").arg(&cmd_text)
                .current_dir(if cwd.is_dir() { &cwd } else { &cfg.root })
                .env("HOME", &cfg.root)
                .env("PATH", format!("{}:/system/bin:/system/xbin:/usr/bin:/bin:{}",
                    std::env::var("ASTER_BIN_DIR").unwrap_or_default(),
                    std::env::var("PATH").unwrap_or_default()))
                .output();
            match out {
                Ok(o) => {
                    let mut text = String::from_utf8_lossy(&o.stdout).to_string();
                    text.push_str(&String::from_utf8_lossy(&o.stderr));
                    if text.len() > 60000 { text.truncate(60000); text.push_str("\n…(dipotong)"); }
                    send_json(&mut stream, 200, &json!({"ok": o.status.success(),
                        "code": o.status.code(), "output": text, "cwd": cwd.to_string_lossy()}));
                }
                Err(e) => send_err(&mut stream, 500, &format!("terminal: {}", e)),
            }
        }
        (_, "/api/debug") => {
            let limit: usize = query.get("limit").and_then(|x| x.parse().ok()).unwrap_or(200).min(500);
            let scope = query.get("scope").cloned().unwrap_or_default();
            let db: Value = std::fs::read_to_string(debug_db_path(&cfg)).ok()
                .and_then(|x| serde_json::from_str(&x).ok())
                .unwrap_or_else(|| json!({"seq": 0, "events": []}));
            let all: Vec<Value> = db.get("events").and_then(|e| e.as_array()).cloned().unwrap_or_default();
            let filtered: Vec<Value> = if scope.is_empty() { all } else {
                all.into_iter().filter(|e| s(e, "scope") == scope).collect()
            };
            let start = filtered.len().saturating_sub(limit);
            send_json(&mut stream, 200, &json!({"total": filtered.len(),
                "seq": db.get("seq").cloned().unwrap_or(json!(0)),
                "events": filtered[start..].to_vec()}));
        }
        ("POST", "/api/debug/clear") => {
            let dp = debug_db_path(&cfg);
            if let Some(par) = dp.parent() { let _ = std::fs::create_dir_all(par); }
            let _ = std::fs::write(&dp, "{\"seq\":0,\"events\":[]}");
            send_json(&mut stream, 200, &json!({"ok": true}));
        }
        ("POST", "/api/chat") => send_json(&mut stream, 200, &chat_generate(&body)),
        ("POST", "/api/chat/plan") => send_json(&mut stream, 200, &chat_plan(&body)),
        (_, "/api/upgrader/status") => send_json(&mut stream, 200, &upgrader_status(&cfg)),
        ("POST", "/api/upgrader/run") => send_json(&mut stream, 200, &upgrader_run(&cfg)),
        ("POST", "/api/upgrader/rollback") => match upgrader_rollback(&cfg) {
            Ok(v) => send_json(&mut stream, 200, &v),
            Err(e) => send_err(&mut stream, 400, &e),
        },
        ("POST", "/api/tools/install") => {
            match install_tool(&cfg, s(&body, "id")) {
                Ok(v) => send_json(&mut stream, 200, &v),
                Err(e) => send_err(&mut stream, 400, &e),
            }
        }
        ("POST", "/api/ai/install-integrations") =>
            send_json(&mut stream, 200, &install_ai_integrations(&cfg)),
        (_, "/api/queue") => {
            let mut list: Vec<Value> = jobs.lock().unwrap().values().cloned().collect();
            list.sort_by(|a, b| s(b, "id").cmp(s(a, "id")));
            send_json(&mut stream, 200, &json!({"queue": list}));
        }
        ("POST", "/api/captions") => {
            let caps = make_captions(s(&body, "text"), clamp_dur(f(&body, "duration", 6.0)));
            send_json(&mut stream, 200, &json!({"captions": caps, "srt": to_srt(&caps)}));
        }
        (_, "/api/ai/status") => send_json(&mut stream, 200, &ai_status()),
        (_, "/api/voice/status") => send_json(&mut stream, 200, &voice_status(&cfg)),
        ("POST", "/api/voice") => {
            if s(&body, "text").trim().is_empty() { return send_err(&mut stream, 400, "text kosong"); }
            if !s(&body, "engine").is_empty() && !["arbo", "tutur", "supertonic"].contains(&s(&body, "engine")) {
                return send_err(&mut stream, 400, "engine tidak dikenal (arbo|tutur|supertonic)");
            }
            let id = new_id("voice");
            let file = cfg.renders.join(format!("{}.wav", id));
            match voice_synth(&cfg, s(&body, "text"),
                if s(&body, "engine").is_empty() { "arbo" } else { s(&body, "engine") },
                s(&body, "voice"), clamp_speed(f(&body, "speed", 1.0)), &file) {
                Ok(mut v) => {
                    let dur = f(&v, "duration_s", 6.0);
                    if let Some(o) = v.as_object_mut() {
                        o.insert("url".into(), json!(format!("/renders/{}.wav", id)));
                        o.insert("captions".into(), json!(make_captions(s(&body, "text"), dur)));
                    }
                    send_json(&mut stream, 200, &v);
                }
                Err(e) => send_err(&mut stream, 500, &e),
            }
        }
        (_, "/api/downloads") => {
            let packs: Vec<Value> = PACKS.iter().map(|p| {
                let src = p.src.map(|x| cfg.tts.join(x));
                let zip = cfg.downloads.join(format!("astervideo-model-{}.tar.gz", p.id));
                json!({"id": p.id, "name": p.name, "license": p.license, "note": p.note, "url": p.url,
                    "sumberAda": src.as_ref().map(|x| x.exists()).unwrap_or(false),
                    "rawBytes": src.as_ref().filter(|x| x.exists()).map(|x| dir_bytes(x)),
                    "zipAda": zip.exists(),
                    "zipBytes": if zip.exists() { json!(std::fs::metadata(&zip).map(|m| m.len()).unwrap_or(0)) } else { Value::Null },
                    "zipUrl": if zip.exists() { json!(format!("/downloads/astervideo-model-{}.tar.gz", p.id)) } else { Value::Null }})
            }).collect();
            send_json(&mut stream, 200, &json!({"packs": packs}));
        }
        ("POST", "/api/downloads/pack") => {
            match PACKS.iter().find(|p| p.id == s(&body, "id")) {
                None => send_err(&mut stream, 404, "paket tidak ada"),
                Some(p) if p.src.is_none() => send_json(&mut stream, 400, &json!({
                    "error": "Model ini diunduh dari sumber resmi (lisensi/gated), tidak dipaketkan di sini.",
                    "url": p.url})),
                Some(p) => match make_pack(&cfg, p) {
                    Ok(v) => send_json(&mut stream, 200, &v),
                    Err(e) => send_err(&mut stream, 500, &e),
                },
            }
        }
        (_, "/api/ffmpeg/status") => {
            let ver = if ffmpeg_bin().is_some() {
                Command::new(ffmpeg_bin().unwrap_or_else(|| PathBuf::from("ffmpeg"))).arg("-version").output().ok()
                    .map(|o| String::from_utf8_lossy(&o.stdout).lines().next().unwrap_or("").to_string())
            } else { None };
            send_json(&mut stream, 200, &json!({"ffmpeg": ffmpeg_bin().is_some(), "version": ver,
                "ops": ["trim","concat","compress","resize","extract-audio","add-music","watermark","gif","thumbnail","subtitle","normalize","speed"]}));
        }
        ("POST", "/api/ffmpeg/example") => {
            let src = cfg.root.join("examples/contoh-cc-transisi-voice.mp4");
            let alt = cfg.root.join("examples/contoh-astervideo.mp4");
            let from = if src.exists() { src } else { alt };
            if !from.exists() { return send_err(&mut stream, 404, "contoh tidak ada di paket ini"); }
            let dest = cfg.uploads.join("contoh-bawaan.mp4");
            match std::fs::copy(&from, &dest) {
                Ok(bytes) => send_json(&mut stream, 200, &json!({
                    "file": "contoh-bawaan.mp4", "bytes": bytes, "duration": ffprobe_dur(&dest)})),
                Err(e) => send_err(&mut stream, 500, &e.to_string()),
            }
        }
        ("POST", "/api/ffmpeg") => {
            let id = new_id("ff");
            { let mut m = jobs.lock().unwrap();
              if m.len() > 200 { m.retain(|_, j| s(j, "status") == "rendering"); }
              m.insert(id.clone(),
                json!({"id": id, "status": "rendering", "progress": 2, "message": "Antre FFmpeg…"})); }
            let (c, j, i) = (cfg.clone(), jobs.clone(), id.clone());
            std::thread::spawn(move || {
                if let Err(e) = ffmpeg_job(c, j.clone(), i.clone(), body) {
                    job_set(&j, &i, json!({"status": "error", "error": e}));
                }
            });
            send_json(&mut stream, 202, &json!({"id": id}));
        }
        ("POST", "/api/render") => {
            if cfg.bin.is_none() && ffmpeg_bin().is_none() {
                return send_err(&mut stream, 503, "Mesin render tidak ditemukan (Bloodmotion/FFmpeg lokal).");
            }
            let mut p = body.clone();
            if let Some(proj) = body.get("project").filter(|x| x.is_object()) {
                let mut merged = proj.clone();
                if let (Some(m), Some(b)) = (merged.as_object_mut(), body.as_object()) {
                    for (k, v) in b { if k != "project" { m.insert(k.clone(), v.clone()); } }
                }
                p = merged;
            }
            if s(&p, "quality").is_empty() && !s(&p, "resolution").is_empty() {
                let r = s(&p, "resolution").to_string();
                p.as_object_mut().unwrap().insert("quality".into(), json!(r));
            }
            let id = new_id("job");
            { let mut m = jobs.lock().unwrap();
              if m.len() > 200 { m.retain(|_, j| s(j, "status") == "rendering"); }
              m.insert(id.clone(),
                json!({"id": id, "status": "rendering", "progress": 2, "message": "Antre…"})); }
            let (c, j, i) = (cfg.clone(), jobs.clone(), id.clone());
            debug_log(&cfg, "render", "info", "render mulai",
                json!({"job": id, "ratio": s(&p, "ratio"), "quality": s(&p, "quality"),
                    "title": s(&p, "title"), "media": s(&p, "media"), "bloodmotion": cfg.bin.is_some()}));
            std::thread::spawn(move || {
                if let Err(e) = render_job(c.clone(), j.clone(), i.clone(), p) {
                    debug_log(&c, "render", "error", &e, json!({"job": i}));
                    job_set(&j, &i, json!({"status": "error", "error": e}));
                }
            });
            send_json(&mut stream, 202, &json!({"id": id}));
        }
        _ => {
            if let Some(id) = path.strip_prefix("/api/jobs/") {
                let job = jobs.lock().unwrap().get(id).cloned();
                return match job {
                    Some(j) => send_json(&mut stream, 200, &j),
                    None => send_err(&mut stream, 404, "job tidak ada"),
                };
            }
            let file = if let Some(rel) = path.strip_prefix("/renders/") {
                safe_join(&cfg.renders, rel)
            } else if let Some(rel) = path.strip_prefix("/downloads/") {
                safe_join(&cfg.downloads, rel)
            } else {
                safe_join(&cfg.public, if path == "/" { "index.html" } else { path.trim_start_matches('/') })
            };
            match file {
                Some(f) if f.is_file() => send_file(&mut stream, &f, &method, range_hdr.as_deref()),
                _ => send_err(&mut stream, 404, "tidak ada"),
            }
        }
    }
}

fn main() {
    let exe = std::env::current_exe().unwrap_or_default();
    // Root: ASTERVIDEO_ROOT, atau folder repo bila binary di backend-rust/target/*,
    // atau cwd bila ada public/ di sana.
    let root = std::env::var("ASTERVIDEO_ROOT").map(PathBuf::from).unwrap_or_else(|_| {
        let mut dir = exe.parent().map(|p| p.to_path_buf()).unwrap_or_default();
        for _ in 0..5 {
            if dir.join("public/index.html").exists() { return dir; }
            if !dir.pop() { break; }
        }
        std::env::current_dir().unwrap_or_default()
    });
    let tts = std::env::var("ASTER_TTS_DIR").map(PathBuf::from)
        .unwrap_or_else(|_| root.parent().map(|p| p.join("aster-tts")).unwrap_or_default());
    let port: u16 = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8799);
    let home = std::env::var("HOME").unwrap_or_default();
    let candidates = [
        std::env::var("BLOODMOTION_BIN").ok().map(PathBuf::from),
        Some(root.join("tools/bloodmotion/bloodmotion/bloodmotion")),
        Some(PathBuf::from(&home).join(".local/bin/bloodmotion")),
        which("bloodmotion"),
    ];
    let bin = if std::env::var("ASTER_NO_BLOODMOTION").map(|v| v=="1").unwrap_or(false) || is_android() { None }
        else { candidates.into_iter().flatten().find(|p| p.exists()) };
    let cfg = Cfg {
        public: root.join("public"),
        renders: root.join("renders"),
        downloads: root.join("downloads"),
        uploads: root.join("renders/uploads"),
        root, tts, bin, port,
    };
    for d in [&cfg.renders, &cfg.downloads, &cfg.uploads] {
        let _ = std::fs::create_dir_all(d);
    }
    let host = std::env::var("HOST").unwrap_or_else(|_| "127.0.0.1".into());
    if host != "127.0.0.1" && host != "localhost" {
        println!("PERINGATAN: HOST={} — backend tanpa auth terbuka ke LAN. Hanya jaringan tepercaya (mis. HP APK ke PC).", host);
    }
    let listener = TcpListener::bind((host.as_str(), cfg.port))
        .unwrap_or_else(|e| panic!("bind {}:{} gagal: {}", host, cfg.port, e));
    println!("AsterVideo backend Rust http://{}:{}/  bloodmotion={} tts={}", host,
        cfg.port,
        cfg.bin.as_ref().map(|p| p.to_string_lossy().to_string()).unwrap_or("TIDAK ADA".into()),
        cfg.tts.to_string_lossy());
    let jobs: Jobs = Arc::new(Mutex::new(HashMap::new()));
    for stream in listener.incoming() {
        if let Ok(s) = stream {
            let (c, j) = (cfg.clone(), jobs.clone());
            std::thread::spawn(move || handle(c, j, s));
        }
    }
}
