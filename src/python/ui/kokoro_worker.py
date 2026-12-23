#!/usr/bin/env python3
"""Persistent Kokoro v1.0 synthesis worker (runs in ``.venv-kokoro``).

The UI (``kokoro_tts.py``) starts this process and talks to it over
stdin/stdout with the protocol the other TTS workers use:

    request  (stdin) : one JSON object per line
        {"cmd": "load"}
        {"cmd": "synth_stream", "segments": ["..."], "voice": "af_heart", "speed": 1.0}
    response (stdout): 1 status byte + 4-byte big-endian length + payload
        0 = complete, 1 = error (bad request; the worker keeps serving),
        2 = WAV chunk, 3 = fatal (the worker exits; the client respawns it).
        ``load`` completes with a JSON payload: ``tags`` (Kokoro language tags
        that loaded) and ``errors`` (tag -> why it did not).

Each segment is one sentence; it yields one WAV, or several when it had to be
split to fit the compiled limits.

Environment:
    KOKORO_MODELS_ROOT  directory holding the downloaded ``models/`` tree
    KOKORO_THREADS      CPU threads, 1-16 (default min(8, cpus))
"""

from __future__ import annotations

import io
import json
import logging
import os
import signal
import struct
import sys
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kokoro_sima  # noqa: E402,F401 - first: it sets the BLAS/OpenMP thread defaults
from kokoro_sima.errors import NoSpeech, SentenceTooLong  # noqa: E402
from kokoro_tts import MAX_SPEED, MIN_SPEED, VOICES, synthesize_fitting  # noqa: E402

# One short sentence per language tag loads its dictionaries at startup.
WARMUP = {
    "a": ("af_heart", "Good morning! Shall we begin?"),
    "b": ("bf_emma", "Good morning! Shall we begin?"),
    "e": ("ef_dora", "¡Hola! ¿Cómo estás hoy?"),
    "f": ("ff_siwis", "Bonjour ! Comment allez-vous ?"),
    "h": ("hf_alpha", "नमस्ते! आप कैसे हैं?"),
    "i": ("if_sara", "Ciao! Come stai oggi?"),
    "j": ("jf_alpha", "こんにちは。今日はいい天気ですね。"),
    "p": ("pf_dora", "Olá! Como você está hoje?"),
    "z": ("zf_xiaobei", "你好！今天的天气怎么样？"),
}


def load_engine():
    from kokoro_sima.engine import Kokoro
    threads = int(os.environ.get("KOKORO_THREADS") or min(8, os.cpu_count() or 1))
    return Kokoro(Path(os.environ["KOKORO_MODELS_ROOT"]) / "models", WARMUP, threads=threads)


def wav_bytes(samples, sample_rate):
    import numpy as np
    pcm = np.rint(np.clip(samples, -1.0, 1.0) * 32767).astype("<i2")
    out = io.BytesIO()
    with wave.open(out, "wb") as wav_file:
        wav_file.setnchannels(1)
        wav_file.setsampwidth(2)
        wav_file.setframerate(sample_rate)
        wav_file.writeframes(pcm.tobytes())
    return out.getvalue()


def _synthesize(engine, req, respond):
    voice = req.get("voice")
    if voice not in VOICES:
        raise ValueError(f"unknown voice {voice!r}")
    speed = max(MIN_SPEED, min(MAX_SPEED, float(req.get("speed", 1.0))))

    def speak(text):
        return engine.synthesize(text, voice=voice, speed=speed)

    for segment in req.get("segments") or []:
        try:
            for audio in synthesize_fitting(speak, segment, SentenceTooLong):
                respond(2, wav_bytes(audio, engine.sample_rate))
        except NoSpeech:
            continue   # e.g. a line of symbols: say the rest


def serve(stdin, respond, get_engine):
    """Answer requests until stdin closes or the runtime fails."""
    for line in stdin:
        if not line.strip():
            continue
        try:
            req = json.loads(line)
            cmd = req.get("cmd")
            if cmd == "load":
                engine = get_engine()
                respond(0, json.dumps({"tags": sorted(engine.g2p),
                                       "errors": engine.language_errors}).encode("utf-8"))
            elif cmd == "synth_stream":
                _synthesize(get_engine(), req, respond)
                respond(0, b"")
            else:
                raise ValueError(f"unsupported command: {cmd}")
        except (ValueError, KeyError, TypeError) as exc:
            respond(1, f"{type(exc).__name__}: {exc}".encode("utf-8", "replace"))
        except Exception as exc:  # noqa: BLE001 - typically the MLA runners died
            logging.exception("Kokoro worker failed")
            respond(3, f"{type(exc).__name__}: {exc}".encode("utf-8", "replace"))
            raise SystemExit(1)


def main():
    # The Neat runtime takes over fd 1 while a model loads, and libraries print
    # to it: keep a private copy for the protocol and send the rest to stderr.
    out = os.fdopen(os.dup(sys.stdout.fileno()), "wb", buffering=0)
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    sys.stdout = sys.stderr
    logging.basicConfig(level=logging.INFO, format="[kokoro] %(levelname)s %(message)s")

    # SIGTERM must reach the finally below so the MLA runners are released.
    def terminate(signum, _frame):
        raise SystemExit(128 + signum)

    signal.signal(signal.SIGTERM, terminate)
    signal.signal(signal.SIGINT, terminate)

    def respond(status, payload):
        view = memoryview(bytes([status]) + struct.pack(">I", len(payload)) + payload)
        while view:   # an unbuffered pipe write may be partial
            view = view[out.write(view):]

    engine = None

    def get_engine():
        nonlocal engine
        if engine is None:
            engine = load_engine()
        return engine

    try:
        serve(sys.stdin, respond, get_engine)
    finally:
        if engine is not None:
            engine.close()


if __name__ == "__main__":
    main()
