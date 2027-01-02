"""Aster TTS engine: 3 mesin lokal + edge-tts cadangan online.

- arbo       : Arbo Nano Sam v3 Plus, bilingual id/en, 24 kHz, 4,64M param,
               ONNX INT8 (~5,26 MB, cold di HP +-2,79 MB) + G2P vendor
               Python (MIT). Lisensi Apache-2.0/MIT.
               Default (ultra ringan utama, kelas HP).
- supertonic : Supertonic 3 INT8 (~139 MiB) via sherpa-onnx, 31 bahasa
               termasuk id, suara F1-F5/M1-M5, tag emosi, 44,1 kHz.
               Kode MIT, bobot OpenRAIL-M (c) Supertone Inc.
- tutur      : ArboTTS Nina v3.0 (wanita) / Omar v3.1 (pria), VITS Piper
               bilingual id/en 22,05 kHz, 23,66M param, FP32 60,57 MB/suara
               (INT8 lokal 19,3 MB/suara lebih disukai bila ada), Apache-2.0.
               UTMOS Nina 3,652 / Omar 3,241 (klaim upstream).
- edge       : edge-tts online tanpa API key. HANYA cadangan bila model
               lokal belum ada dan engine=auto (atau diminta eksplisit);
               hasil selalu dilabeli engine_used="edge" + fallback_from.
"""
import asyncio
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent  # ~/workspace/aster-tts
MODEL_DIR = BASE / "model"                      # supertonic
ARBO_DIR = BASE / "model-arbo"
ARBO_ONNX = ARBO_DIR / "arbo_nano_sam_plus_int8.onnx"
ARBO_VENDOR = BASE / "vendor" / "arbo"
TUTUR_DIR = BASE / "model-tutur"
OUTPUT_DIR = BASE / "output"
STATE_PATH = BASE / "state.json"

ENGINES = ("arbo", "tutur", "supertonic")
ENGINE_CHOICES = ENGINES + ("auto",)          # untuk tts_set_engine / state
SPEAK_ENGINES = ENGINE_CHOICES + ("edge",)    # edge hanya override manual

MODEL_FILES = {  # supertonic (sherpa-onnx)
    "duration_predictor": "duration_predictor.int8.onnx",
    "text_encoder": "text_encoder.int8.onnx",
    "vector_estimator": "vector_estimator.int8.onnx",
    "vocoder": "vocoder.int8.onnx",
    "tts_json": "tts.json",
    "unicode_indexer": "unicode_indexer.bin",
    "voice_style": "voice.bin",
}

VOICES = [f"F{i}" for i in range(1, 6)] + [f"M{i}" for i in range(1, 6)]  # supertonic, sid=index (asumsi)
EDGE_VOICES = {
    "id": {"F": "id-ID-GadisNeural", "M": "id-ID-ArdiNeural"},
    "en": {"F": "en-US-AriaNeural", "M": "en-US-GuyNeural"},
}
EMOTION_TAGS = ("<laugh>", "<breath>", "<sigh>")
DEFAULT_VOICES = {"arbo": "default", "tutur": "nina", "supertonic": "F1"}
TUTUR_VOICES = ("nina", "omar")
TUTUR_META = {"nina": {"label": "Nina v3.0", "gender": "female", "utmos": 3.652},
              "omar": {"label": "Omar v3.1", "gender": "male", "utmos": 3.241}}
DEFAULT_STATE = {"engine": "arbo", "voices": dict(DEFAULT_VOICES),
                 "lang": "id", "speed": 1.0}


# ---------------------------------------------------------------- state ----
def load_state():
    state = {"engine": DEFAULT_STATE["engine"], "voices": dict(DEFAULT_VOICES),
             "lang": DEFAULT_STATE["lang"], "speed": DEFAULT_STATE["speed"]}
    try:
        saved = json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except Exception:
        saved = {}
    if isinstance(saved, dict):
        if saved.get("engine") in ENGINE_CHOICES:
            state["engine"] = saved["engine"]
        # migrasi aman: engine tak dikenal dari state lama -> tetap arbo
        # (default di atas); voice mesin tak dikenal dibuang saat save
        if isinstance(saved.get("voices"), dict):
            for eng in ENGINES:
                if saved["voices"].get(eng):
                    state["voices"][eng] = str(saved["voices"][eng])
        # migrasi format lama: {"voice": "F1"} -> suara supertonic
        if saved.get("voice") and not (isinstance(saved.get("voices"), dict)
                                       and saved["voices"].get("supertonic")):
            state["voices"]["supertonic"] = str(saved["voice"]).upper()
        if saved.get("lang"):
            state["lang"] = str(saved["lang"])
        if saved.get("speed") is not None:
            try:
                state["speed"] = float(saved["speed"])
            except (TypeError, ValueError):
                pass
    state["voice"] = state["voices"]["supertonic"]  # alias kompat lama
    return state


def save_state(updates):
    state = load_state()
    if updates.get("engine") is not None:
        if updates["engine"] not in ENGINE_CHOICES:
            raise ValueError(f"engine harus {'|'.join(ENGINE_CHOICES)}")
        state["engine"] = updates["engine"]
    if isinstance(updates.get("voices"), dict):
        for eng, v in updates["voices"].items():
            if eng in ENGINES and v:
                state["voices"][eng] = str(v)
    if updates.get("lang"):
        state["lang"] = str(updates["lang"])
    if updates.get("speed") is not None:
        state["speed"] = float(updates["speed"])
    state["voice"] = state["voices"]["supertonic"]
    STATE_PATH.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    return state


# --------------------------------------------------------------- status ----
def _size(p):
    return p.stat().st_size if p.is_file() else None


def arbo_status():
    return {"model_exists": ARBO_ONNX.is_file(),
            "model_path": str(ARBO_ONNX), "model_bytes": _size(ARBO_ONNX),
            "tokenizer_bytes": _size(ARBO_DIR / "tokenizer.json"),
            "g2p_vendor_exists": (ARBO_VENDOR / "arbotts").is_dir(),
            "onnxruntime_available": _module_available("onnxruntime"),
            "sample_rate": 24000, "languages": ["id", "en"],
            "params": "4,64M", "license": "Apache-2.0/MIT"}


def supertonic_status():
    files = {name: _size(MODEL_DIR / name) for name in MODEL_FILES.values()}
    return {"model_exists": all(v for v in files.values()),
            "model_dir": str(MODEL_DIR),
            "model_bytes": sum(v or 0 for v in files.values()),
            "files": files,
            "sherpa_onnx_available": _module_available("sherpa_onnx"),
            "sample_rate": 44100, "languages": "31 bahasa termasuk id",
            "voices": VOICES, "emotion_tags": list(EMOTION_TAGS),
            "license": "kode MIT, bobot OpenRAIL-M (c) Supertone Inc."}



def tutur_model_path(voice):
    """INT8 lokal (19,3 MB) lebih disukai, FP32 resmi (60,57 MB) cadangan."""
    for suffix in ("int8", "fp32"):
        p = TUTUR_DIR / f"arbotts_v3_{voice}_{suffix}.onnx"
        if p.is_file():
            return p
    return TUTUR_DIR / f"arbotts_v3_{voice}_int8.onnx"


def tutur_status():
    voices = {}
    for v in TUTUR_VOICES:
        p = tutur_model_path(v)
        voices[v] = {**TUTUR_META[v], "model_exists": p.is_file(),
                     "model_path": str(p), "model_bytes": _size(p),
                     "quantized": p.name.endswith("_int8.onnx"),
                     "config_exists": (TUTUR_DIR / f"arbotts_v3_{v}_fp32.onnx.json").is_file()}
    return {"model_exists": any(v["model_exists"] for v in voices.values()),
            "voices": voices, "sample_rate": 22050, "languages": ["id", "en"],
            "params": "23,66M/suara", "license": "Apache-2.0 (bobot), MIT (kode)"}


def model_status():  # kompat lama
    return supertonic_status()


def _module_available(name):
    try:
        __import__(name)
        return True
    except Exception:
        return False


def probe_duration(path):
    """Durasi detik via ffprobe/wave, None bila tidak bisa."""
    if shutil.which("ffprobe"):
        try:
            r = subprocess.run(
                ["ffprobe", "-v", "error", "-show_entries", "format=duration",
                 "-of", "csv=p=0", str(path)],
                capture_output=True, text=True, timeout=30)
            return round(float(r.stdout.strip()), 3)
        except Exception:
            pass
    try:
        import wave
        with wave.open(str(path)) as w:
            return round(w.getnframes() / w.getframerate(), 3)
    except Exception:
        return None


def export_mp3(wav_path, mp3_path=None):
    """Konversi WAV -> MP3 via ffmpeg. Raise bila ffmpeg tidak ada/gagal."""
    if not shutil.which("ffmpeg"):
        raise RuntimeError("ffmpeg tidak ditemukan, tidak bisa export MP3")
    wav_path = Path(wav_path)
    mp3_path = Path(mp3_path) if mp3_path else wav_path.with_suffix(".mp3")
    r = subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(wav_path),
         "-codec:a", "libmp3lame", "-q:a", "2", str(mp3_path)],
        capture_output=True, text=True, timeout=180)
    if r.returncode != 0 or not mp3_path.is_file():
        raise RuntimeError(f"ffmpeg gagal: {r.stderr.strip()[:300]}")
    return mp3_path


# ---------------------------------------------------------------- engine ---
class AsterTTS:
    """3 mesin lokal (arbo/tutur/supertonic), lazy-load, edge cadangan."""

    def __init__(self, num_threads=2):
        self.num_threads = num_threads
        self._tts = None            # sherpa (supertonic)
        self._load_error = None
        self._arbo = None           # onnxruntime session
        self._arbo_error = None
        self._tutur = {}            # voice -> (session, config)
        self._tutur_error = {}

    # -- arbo ---------------------------------------------------------------
    def _load_arbo(self):
        if self._arbo is not None:
            return self._arbo
        if self._arbo_error is not None:
            raise RuntimeError(self._arbo_error)
        try:
            if not ARBO_ONNX.is_file():
                raise FileNotFoundError(f"model Arbo belum ada: {ARBO_ONNX}")
            if not (ARBO_VENDOR / "arbotts").is_dir():
                raise FileNotFoundError(f"G2P vendor Arbo belum ada: {ARBO_VENDOR}")
            import onnxruntime as ort
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = self.num_threads
            self._arbo = ort.InferenceSession(
                str(ARBO_ONNX), sess_options=opts,
                providers=["CPUExecutionProvider"])
            return self._arbo
        except Exception as e:
            self._arbo_error = f"Arbo gagal dimuat: {e}"
            raise RuntimeError(self._arbo_error) from e

    def _synthesize_arbo(self, text, lang, speed, out_path):
        import numpy as np
        if lang not in ("id", "en"):
            raise ValueError(f"Arbo hanya bilingual id/en, lang={lang!r} "
                             "pakai supertonic")
        session = self._load_arbo()
        if str(ARBO_VENDOR) not in sys.path:
            sys.path.insert(0, str(ARBO_VENDOR))
        from arbotts.frontend.arbo_g2p import (chunk_text_for_paradee,
                                               ipa_to_token_ids, text_to_ipa)
        clean = text
        for tag in EMOTION_TAGS:
            clean = clean.replace(tag, " ")
        chunks = chunk_text_for_paradee(clean.strip(), lang=lang) or [clean.strip()]
        waves, total_tokens = [], 0
        for chunk in chunks:
            ids = ipa_to_token_ids(text_to_ipa(chunk, lang=lang))
            if not ids:
                continue
            framed = [0, *ids, 0]  # BOS/EOS = 0
            total_tokens += len(framed)
            out = session.run(None, {
                "input_ids": np.array([framed], dtype=np.int64),
                "speed": np.array([float(speed)], dtype=np.float32)})[0]
            waves.append(np.asarray(out, dtype=np.float32).reshape(-1))
        if not waves:
            raise RuntimeError("Arbo menghasilkan audio kosong (G2P tanpa token)")
        silence = np.zeros(int(0.12 * 24000), dtype=np.float32)
        parts = []
        for i, w in enumerate(waves):
            if i:
                parts.append(silence)
            parts.append(w)
        wave = np.concatenate(parts)
        import wave as wave_mod
        pcm = (np.clip(wave, -1.0, 1.0) * 32767).astype("<i2")
        with wave_mod.open(str(out_path), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(24000)
            wf.writeframes(pcm.tobytes())
        return {"sample_rate": 24000, "duration_s": round(len(wave) / 24000, 3),
                "tokens": total_tokens, "chunks": len(waves)}

    # -- tutur (ArboTTS Nina/Omar, VITS Piper) -------------------------------
    def _load_tutur(self, voice):
        if voice in self._tutur:
            return self._tutur[voice]
        if voice in self._tutur_error:
            raise RuntimeError(self._tutur_error[voice])
        try:
            path = tutur_model_path(voice)
            cfg_path = TUTUR_DIR / f"arbotts_v3_{voice}_fp32.onnx.json"
            if not path.is_file():
                raise FileNotFoundError(f"model Tutur {voice} belum ada: {path} (jalankan ./unduh-model.sh tutur)")
            if not cfg_path.is_file():
                raise FileNotFoundError(f"konfigurasi Tutur {voice} belum ada: {cfg_path}")
            import onnxruntime as ort
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = self.num_threads
            session = ort.InferenceSession(str(path), sess_options=opts,
                                           providers=["CPUExecutionProvider"])
            self._tutur[voice] = (session, json.loads(cfg_path.read_text(encoding="utf-8")))
            return self._tutur[voice]
        except Exception as e:
            self._tutur_error[voice] = f"Tutur {voice} gagal dimuat: {e}"
            raise RuntimeError(self._tutur_error[voice]) from e

    def _synthesize_tutur(self, text, voice, lang, speed, out_path):
        import numpy as np
        if lang not in ("id", "en"):
            raise ValueError(f"Tutur hanya bilingual id/en, lang={lang!r} pakai supertonic")
        if voice not in TUTUR_VOICES:
            raise ValueError(f"voice Tutur harus nina|omar, bukan {voice}")
        session, cfg = self._load_tutur(voice)
        if str(ARBO_VENDOR) not in sys.path:
            sys.path.insert(0, str(ARBO_VENDOR))
        from arbotts.frontend.arbo_g2p import chunk_text_for_paradee, text_to_ipa
        clean = text
        for tag in EMOTION_TAGS:
            clean = clean.replace(tag, " ")
        chunks = chunk_text_for_paradee(clean.strip(), lang=lang) or [clean.strip()]
        phoneme_map = cfg["phoneme_id_map"]
        inf = cfg.get("inference", {})
        # Piper: scales = [noise_scale, length_scale, noise_w]; speed>1 = lebih cepat
        scales = np.array([inf.get("noise_scale", 0.667),
                           inf.get("length_scale", 1.0) / float(speed),
                           inf.get("noise_w", 0.8)], dtype=np.float32)
        waves, total_tokens = [], 0
        for chunk in chunks:
            ipa = text_to_ipa(chunk, lang=lang).replace("\u0294", "\u0294").replace("\u02a4", "d\u0292").replace("\u02a7", "t\u0283")
            ids = [i for ch in ipa if ch in phoneme_map for i in phoneme_map[ch]]
            if not ids:
                continue
            framed = [1, 0]
            for i in ids:
                framed += [i, 0]
            framed += [2]
            total_tokens += len(framed)
            out = session.run(None, {
                "input": np.array([framed], dtype=np.int64),
                "input_lengths": np.array([len(framed)], dtype=np.int64),
                "scales": scales})[0]
            waves.append(np.asarray(out, dtype=np.float32).reshape(-1))
        if not waves:
            raise RuntimeError("Tutur menghasilkan audio kosong (G2P tanpa fonem)")
        silence = np.zeros(int(0.12 * 22050), dtype=np.float32)
        parts = []
        for i, w in enumerate(waves):
            if i:
                parts.append(silence)
            parts.append(w)
        wave = np.concatenate(parts)
        import wave as wave_mod
        pcm = (np.clip(wave, -1.0, 1.0) * 32767).astype("<i2")
        with wave_mod.open(str(out_path), "wb") as wf:
            wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(22050)
            wf.writeframes(pcm.tobytes())
        return {"sample_rate": 22050, "duration_s": round(len(wave) / 22050, 3),
                "tokens": total_tokens, "chunks": len(waves),
                "model": tutur_model_path(voice).name}

    # -- supertonic (kode lama dipertahankan) --------------------------------
    def _load_sherpa(self):
        if self._tts is not None:
            return self._tts
        if self._load_error is not None:
            raise RuntimeError(self._load_error)
        try:
            import sherpa_onnx
            missing = [n for n in MODEL_FILES.values() if not (MODEL_DIR / n).is_file()]
            if missing:
                raise FileNotFoundError(f"model Supertonic tidak lengkap, hilang: {missing}")
            supertonic = sherpa_onnx.OfflineTtsSupertonicModelConfig(
                **{k: str(MODEL_DIR / v) for k, v in MODEL_FILES.items()})
            config = sherpa_onnx.OfflineTtsConfig(
                model=sherpa_onnx.OfflineTtsModelConfig(
                    supertonic=supertonic, num_threads=self.num_threads))
            self._tts = sherpa_onnx.OfflineTts(config)
            return self._tts
        except Exception as e:
            self._load_error = f"sherpa-onnx gagal dimuat: {e}"
            raise RuntimeError(self._load_error) from e

    def _synthesize_supertonic(self, text, voice, speed, steps, out_path):
        import sherpa_onnx
        tts = self._load_sherpa()
        sid = VOICES.index(voice) if voice in VOICES else 0
        if steps:
            gen = sherpa_onnx.GenerationConfig()
            gen.sid, gen.speed, gen.num_steps = sid, float(speed), int(steps)
            audio = tts.generate(text, gen)
        else:
            audio = tts.generate(text, sid, float(speed))
        if not audio.samples:
            raise RuntimeError("sherpa menghasilkan audio kosong")
        sherpa_onnx.write_wave(str(out_path), audio.samples, audio.sample_rate)
        return {"sample_rate": audio.sample_rate,
                "duration_s": round(len(audio.samples) / audio.sample_rate, 3)}

    # -- edge-tts (cadangan online) ------------------------------------------
    def _synthesize_edge(self, text, voice, lang, speed, out_path):
        import edge_tts
        gender = (voice or "F")[:1].upper()
        if gender not in ("F", "M"):
            gender = "F"
        voices = EDGE_VOICES.get((lang or "id").lower()) or EDGE_VOICES["en"]
        edge_voice = voices[gender]
        rate = f"{round((float(speed) - 1.0) * 100):+d}%"
        proxy = os.environ.get("https_proxy") or os.environ.get("HTTPS_PROXY") or None
        mp3_path = out_path.with_suffix(".mp3")
        clean = text
        for tag in EMOTION_TAGS:
            clean = clean.replace(tag, " ")

        async def run():
            comm = edge_tts.Communicate(clean, edge_voice, rate=rate, proxy=proxy)
            await comm.save(str(mp3_path))

        asyncio.run(run())
        if not mp3_path.is_file() or mp3_path.stat().st_size == 0:
            raise RuntimeError("edge-tts menghasilkan file kosong (offline/proxy?)")
        if shutil.which("ffmpeg"):
            r = subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-i", str(mp3_path),
                 "-ar", "44100", str(out_path)],
                capture_output=True, text=True, timeout=120)
            if r.returncode == 0 and out_path.is_file():
                mp3_path.unlink(missing_ok=True)
                return {"sample_rate": 44100, "edge_voice": edge_voice}
        return {"sample_rate": None, "edge_voice": edge_voice,
                "path_override": str(mp3_path)}

    # -- publik ---------------------------------------------------------------
    def synthesize(self, text, voice=None, lang=None, speed=None, steps=None,
                   engine=None, out_path=None):
        """Sintesis -> dict {path, engine_used, voice, lang, speed, duration_s,...}

        engine eksplisit (arbo/supertonic/edge): tanpa fallback, error
        jujur bila model belum ada.
        engine=auto: arbo (id/en) -> supertonic, hanya yang modelnya ada;
        edge HANYA bila tidak ada model lokal yang bisa dipakai (hasil
        dilabeli fallback).
        """
        if not text or not str(text).strip():
            raise ValueError("text kosong")
        text = str(text)
        state = load_state()
        engine = (engine or state["engine"] or "arbo").lower()
        if engine not in SPEAK_ENGINES:
            raise ValueError(f"engine harus {'|'.join(SPEAK_ENGINES)}")
        lang = (lang or state["lang"] or "id").lower()
        speed = float(speed if speed is not None else state["speed"] or 1.0)

        if voice and str(voice).lower() in TUTUR_VOICES and engine in ("arbo", "auto"):
            engine = "tutur"  # suara Nina/Omar menentukan mesinnya
        if engine == "auto" and voice and str(voice).upper() in VOICES:
            engine = "supertonic"  # suara F1-F5/M1-M5 hanya ada di Supertonic
        if voice and str(voice) != "default" and str(voice).upper() not in VOICES \
                and str(voice).lower() not in TUTUR_VOICES:
            raise ValueError(f"voice tidak dikenal: {voice} "
                             "(arbo: 'default'; tutur: nina/omar; supertonic: F1-F5/M1-M5)")

        # tentukan voice per mesin yang akan dicoba
        def voice_for(eng):
            if voice:
                v = str(voice)
                if eng == "supertonic":
                    return v.upper() if v.upper() in VOICES else state["voices"]["supertonic"]
                if eng == "tutur":
                    return v.lower() if v.lower() in TUTUR_VOICES else state["voices"]["tutur"]
                return v
            return state["voices"][eng]

        if voice and engine == "arbo" and str(voice) != "default":
            raise ValueError(f"voice Arbo hanya 'default', bukan {voice}")
        if voice and engine == "tutur" and str(voice).lower() not in TUTUR_VOICES:
            raise ValueError(f"voice Tutur tidak dikenal: {voice} (pilih nina/omar)")
        if voice and engine == "supertonic" and str(voice).upper() not in VOICES:
            raise ValueError(f"voice Supertonic tidak dikenal: {voice} (pilih {VOICES})")

        OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
        out = Path(out_path) if out_path else OUTPUT_DIR / f"tts-{int(time.time()*1000)}.wav"
        out.parent.mkdir(parents=True, exist_ok=True)

        if engine == "edge":
            order = ["edge"]
        elif engine in ENGINES:
            order = [engine]
        else:
            order = []
            if lang in ("id", "en") and ARBO_ONNX.is_file():
                order.append("arbo")
            if supertonic_status()["model_exists"]:
                order.append("supertonic")
            if not order:
                order = ["edge"]  # tidak ada model lokal: cadangan online

        errors = []
        for eng in order:
            v = voice_for(eng) if eng in ENGINES else (str(voice) if voice else state["voices"]["supertonic"])
            t0 = time.time()
            try:
                if eng == "arbo":
                    info = self._synthesize_arbo(text, lang, speed, out)
                elif eng == "tutur":
                    info = self._synthesize_tutur(text, v, lang, speed, out)
                elif eng == "supertonic":
                    info = self._synthesize_supertonic(text, v, speed, steps, out)
                else:
                    info = self._synthesize_edge(text, v, lang, speed, out)
                final = Path(info.pop("path_override", str(out)))
                result = {"path": str(final), "engine_used": eng,
                          "engine_requested": engine, "voice": v,
                          "lang": lang, "speed": speed,
                          "gen_time_s": round(time.time() - t0, 3),
                          "size_bytes": final.stat().st_size, **info}
                if result.get("duration_s") is None:
                    result["duration_s"] = probe_duration(final)
                if result.get("duration_s"):
                    result["rtf"] = round(result["gen_time_s"] / result["duration_s"], 3)
                if errors:
                    result["fallback_from"] = errors
                    result["fallback_label"] = (
                        f"FALLBACK: engine {engine} tidak bisa dipakai "
                        f"({'; '.join(errors)}), suara ini dibuat {eng}")
                return result
            except Exception as e:
                errors.append(f"{eng}: {e}")
                if engine != "auto":
                    raise RuntimeError(errors[-1]) from e
        raise RuntimeError("semua engine gagal -> " + " | ".join(errors))

    def list_voices(self):
        return {
            "arbo": {"voices": ["default"], "languages": ["id", "en"],
                     "sample_rate": 24000,
                     "note": "satu suara bilingual id/en, paling ringan (HP)"},
            "tutur": {"voices": [{"voice": v, **TUTUR_META[v]} for v in TUTUR_VOICES],
                      "languages": ["id", "en"], "sample_rate": 22050,
                      "note": "ArboTTS Nina v3.0 wanita / Omar v3.1 pria, VITS 22,05 kHz Apache-2.0"},
            "supertonic": {"voices": [{"voice": v, "sid": i,
                                       "gender": "female" if v[0] == "F" else "male"}
                                      for i, v in enumerate(VOICES)],
                           "sid_mapping": "asumsi urutan sid 0-4=F1-F5, 5-9=M1-M5",
                           "emotion_tags": list(EMOTION_TAGS),
                           "languages": "31 bahasa termasuk id", "sample_rate": 44100},
            "edge": {"voices": EDGE_VOICES,
                     "note": "cadangan online tanpa key, hanya bila model lokal belum ada"},
        }

    def status(self):
        state = load_state()
        engines = {"arbo": arbo_status(), "tutur": tutur_status(), "supertonic": supertonic_status()}
        for eng, st in engines.items():
            st["active"] = state["engine"] == eng
            st["voice"] = state["voices"][eng]
        return {
            "engines": engines,
            "engine_active": state["engine"],
            "state": state,
            "edge_tts_available": _module_available("edge_tts"),
            "ffmpeg_available": bool(shutil.which("ffmpeg")),
            "output_dir": str(OUTPUT_DIR),
        }
