#!/usr/bin/env python3
"""Voice Gen AsterVideo: jembatan ke AsterTTS (3 mesin lokal).

Baca JSON dari stdin {text, engine, voice, speed, out}, tulis WAV ke out,
cetak JSON hasil. AsterTTS dicari di ASTER_TTS_DIR atau ../aster-tts.
"""
import json
import os
import sys
from pathlib import Path

def main():
    req = json.load(sys.stdin)
    root = Path(__file__).resolve().parent.parent
    tts_dir = Path(os.environ.get("ASTER_TTS_DIR") or root.parent / "aster-tts")
    engine_py = tts_dir / "mcp" / "engine.py"
    if not engine_py.is_file():
        print(json.dumps({"error": f"AsterTTS tidak ditemukan di {tts_dir} — pasang github.com/Ruselmi/aster-tts di samping AsterVideo atau set ASTER_TTS_DIR"}))
        return 1
    sys.path.insert(0, str(tts_dir / "mcp"))
    try:
        from engine import AsterTTS
        tts = AsterTTS(num_threads=2)
        result = tts.synthesize(
            req["text"], engine=req.get("engine") or "arbo",
            voice=req.get("voice") or None, lang="id",
            speed=float(req.get("speed") or 1.0), out_path=req["out"])
        print(json.dumps({k: result.get(k) for k in
                          ("engine_used", "voice", "duration_s", "gen_time_s",
                           "sample_rate", "size_bytes", "fallback_label")}))
        return 0
    except Exception as e:
        print(json.dumps({"error": str(e)}))
        return 1

if __name__ == "__main__":
    sys.exit(main())
