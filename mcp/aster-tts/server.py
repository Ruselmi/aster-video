#!/usr/bin/env python3
"""Aster TTS MCP server — 3 mesin, stdio JSON-RPC 2.0, murni stdlib.

Mesin: arbo (default, ultra ringan/HP, id/en) | tutur (Nina/Omar VITS id/en) | supertonic (31 bahasa,
preset F1-F5/M1-M5, tag emosi) | auto. edge-tts hanya cadangan online
bila model lokal belum ada (berlabel fallback).

Jalankan:  .venv/bin/python mcp/server.py
Baca 1 baris JSON per pesan dari stdin, tulis 1 baris JSON per respons ke
stdout. Semua log ke stderr. Protokol MCP 2024-11-05.
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from engine import (AsterTTS, ENGINE_CHOICES, SPEAK_ENGINES, TUTUR_VOICES, VOICES,
                    export_mp3, load_state, save_state)

tts = AsterTTS()

_ENGINE_PROP = {"type": "string", "enum": list(SPEAK_ENGINES),
                "description": "arbo|tutur|supertonic|auto (edge=override manual online)"}
_VOICE_PROP = {"type": "string",
               "description": "arbo: 'default'; tutur: nina/omar; supertonic: F1-F5/M1-M5"}

TOOLS = [
    {
        "name": "tts_speak",
        "description": "Sintesis teks jadi suara dengan mesin aktif (arbo default ultra "
                       "ringan id/en, tutur Nina/Omar VITS id/en, supertonic 31 bahasa + tag emosi "
                       "<laugh>/<breath>/<sigh>), putar bila player tersedia, "
                       "kembalikan path+durasi+ukuran+engine yang dipakai. "
                       "engine=auto: arbo->supertonic, edge online hanya bila "
                       "model lokal belum ada (dilabeli fallback).",
        "inputSchema": {"type": "object", "properties": {
            "text": {"type": "string"},
            "voice": _VOICE_PROP,
            "lang": {"type": "string", "description": "kode bahasa, mis. id/en (default dari state)"},
            "speed": {"type": "number", "description": "1.0 normal"},
            "steps": {"type": "integer", "description": "langkah difusi Supertonic, mis. 5-10"},
            "engine": _ENGINE_PROP,
            "play": {"type": "boolean", "default": True},
        }, "required": ["text"]},
    },
    {
        "name": "tts_list_voices",
        "description": "Daftar suara per mesin: arbo (default id/en), tutur nina/omar, supertonic "
                       "F1-F5/M1-M5 (sid 0-9 asumsi urutan), edge (cadangan online).",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "tts_set_voice",
        "description": "Simpan pengaturan persisten ke state.json: voice (per mesin; "
                       "nina/omar -> tutur, F1-F5/M1-M5 -> supertonic, 'default' -> arbo), lang, speed.",
        "inputSchema": {"type": "object", "properties": {
            "voice": _VOICE_PROP,
            "engine": {"type": "string", "enum": ["arbo", "tutur", "supertonic"],
                       "description": "mesin pemilik voice (opsional, untuk 'default')"},
            "lang": {"type": "string"},
            "speed": {"type": "number"},
        }},
    },
    {
        "name": "tts_set_engine",
        "description": "Ganti mesin aktif persisten: arbo (default, tercepat/HP, id/en) | "
                       "tutur (Nina/Omar VITS id/en 22,05 kHz) | supertonic (31 bahasa, preset + emosi) | "
                       "auto (arbo->supertonic, edge hanya bila model belum ada).",
        "inputSchema": {"type": "object", "properties": {
            "engine": {"type": "string", "enum": list(ENGINE_CHOICES)},
        }, "required": ["engine"]},
    },
    {
        "name": "tts_export",
        "description": "Sintesis lalu export ke file wav/mp3 (mp3 via ffmpeg) di path tujuan.",
        "inputSchema": {"type": "object", "properties": {
            "text": {"type": "string"},
            "format": {"type": "string", "enum": ["wav", "mp3"], "default": "wav"},
            "path": {"type": "string", "description": "path file tujuan (opsional)"},
            "voice": _VOICE_PROP,
            "lang": {"type": "string"},
            "speed": {"type": "number"},
            "steps": {"type": "integer"},
            "engine": _ENGINE_PROP,
        }, "required": ["text"]},
    },
    {
        "name": "tts_status",
        "description": "Status 3 mesin: model ada/ukuran, mesin aktif, voice per "
                       "mesin, state, ffmpeg/edge tersedia.",
        "inputSchema": {"type": "object", "properties": {}},
    },
]


def log(*a):
    print("[aster-tts]", *a, file=sys.stderr, flush=True)


def play_audio(path):
    """Putar non-blocking bila player ada. Return nama player atau None."""
    candidates = [
        ("ffplay", ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet", path]),
        ("paplay", ["paplay", path]),
        ("aplay", ["aplay", "-q", path]),
        ("afplay", ["afplay", path]),
    ]
    for name, cmd in candidates:
        if shutil.which(name):
            try:
                subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                return name
            except Exception as e:
                log("player gagal:", name, e)
    return None


def call_tool(name, args):
    args = args or {}
    if name == "tts_speak":
        result = tts.synthesize(
            args["text"], voice=args.get("voice"), lang=args.get("lang"),
            speed=args.get("speed"), steps=args.get("steps"),
            engine=args.get("engine"))
        result["played_with"] = play_audio(result["path"]) if args.get("play", True) else None
        return result
    if name == "tts_list_voices":
        return tts.list_voices()
    if name == "tts_set_voice":
        updates = {}
        if args.get("lang"):
            updates["lang"] = args["lang"]
        if args.get("speed") is not None:
            updates["speed"] = args["speed"]
        if args.get("voice"):
            voice = str(args["voice"])
            eng = args.get("engine")
            if voice.lower() in TUTUR_VOICES:
                eng, voice = "tutur", voice.lower()
            elif voice.upper() in VOICES:
                eng, voice = "supertonic", voice.upper()
            elif voice == "default":
                eng = eng or (load_state()["engine"]
                              if load_state()["engine"] in ("arbo", "tutur", "supertonic")
                              else "arbo")
                if eng == "supertonic":
                    raise ValueError("supertonic tidak punya voice 'default', pilih F1-F5/M1-M5")
                if eng == "tutur":
                    raise ValueError("tutur tidak punya voice 'default', pilih nina/omar")
            elif eng not in ("arbo", "tutur", "supertonic"):
                raise ValueError(f"voice tidak dikenal: {voice} "
                                 "(nina/omar, F1-F5/M1-M5 atau 'default')")
            updates["voices"] = {eng: voice}
        return {"saved": save_state(updates)}
    if name == "tts_set_engine":
        engine = str(args.get("engine") or "").lower()
        if engine not in ENGINE_CHOICES:
            raise ValueError(f"engine harus {'|'.join(ENGINE_CHOICES)}")
        return {"saved": save_state({"engine": engine})}
    if name == "tts_export":
        fmt = (args.get("format") or "wav").lower()
        if fmt not in ("wav", "mp3"):
            raise ValueError("format harus wav|mp3")
        dest = args.get("path")
        result = tts.synthesize(
            args["text"], voice=args.get("voice"), lang=args.get("lang"),
            speed=args.get("speed"), steps=args.get("steps"),
            engine=args.get("engine"),
            out_path=dest if fmt == "wav" else None)
        if fmt == "mp3":
            src = Path(result["path"])
            if src.suffix.lower() == ".mp3" and not dest:
                pass  # edge-tts tanpa ffmpeg sudah MP3
            else:
                mp3 = export_mp3(src, dest)
                result.update(path=str(mp3), format="mp3",
                              size_bytes=mp3.stat().st_size)
        result.setdefault("format", Path(result["path"]).suffix.lstrip("."))
        return result
    if name == "tts_status":
        return tts.status()
    raise ValueError(f"tool tidak dikenal: {name}")


def handle(msg):
    method, mid = msg.get("method"), msg.get("id")
    params = msg.get("params") or {}
    if method == "initialize":
        return {"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": "2024-11-05",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "aster-tts", "version": "3.1.0"}}}
    if method in ("notifications/initialized", "notifications/cancelled"):
        return None
    if method == "ping":
        return {"jsonrpc": "2.0", "id": mid, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": mid, "result": {"tools": TOOLS}}
    if method == "tools/call":
        try:
            data = call_tool(params.get("name"), params.get("arguments"))
            return {"jsonrpc": "2.0", "id": mid, "result": {
                "content": [{"type": "text",
                             "text": json.dumps(data, ensure_ascii=False)}],
                "structuredContent": data, "isError": False}}
        except Exception as e:
            log("tools/call error:", params.get("name"), e)
            return {"jsonrpc": "2.0", "id": mid, "result": {
                "content": [{"type": "text", "text": f"Error: {e}"}],
                "isError": True}}
    if mid is None:
        return None  # notifikasi tak dikenal: abaikan
    return {"jsonrpc": "2.0", "id": mid,
            "error": {"code": -32601, "message": f"method tidak dikenal: {method}"}}


def main():
    log("aster-tts MCP server siap (stdio, 3 mesin), state:", load_state())
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError as e:
            print(json.dumps({"jsonrpc": "2.0", "id": None,
                              "error": {"code": -32700, "message": str(e)}}), flush=True)
            continue
        try:
            resp = handle(msg)
        except Exception as e:
            log("handle error:", e)
            resp = {"jsonrpc": "2.0", "id": msg.get("id"),
                    "error": {"code": -32603, "message": str(e)}}
        if resp is not None:
            print(json.dumps(resp, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
