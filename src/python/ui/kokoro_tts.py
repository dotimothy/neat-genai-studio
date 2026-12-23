"""KokoroTTS — client to the isolated Kokoro v1.0 (MLA) synthesis worker.

Kokoro-82M on Modalix runs ALBERT and the vocoder on the MLA through PyNeat and
its phonemizer and small stages on the CPU. That runtime (the vendored
``kokoro_sima`` package) needs ``pyneat``, ``torch``, ``onnxruntime`` and
``misaki``, which the Studio UI venv does not carry, so this class talks to a
persistent worker (``kokoro_worker.py``) in ``.venv-kokoro`` over the same
stdin/stdout protocol as the other TTS workers.

The public interface matches the other engines. Unlike Supertonic's speakers,
a Kokoro voice belongs to one language, so the client remembers one voice per
language; American and British voices both serve ``en``.

Pure standard library: safe to import in the UI venv and on a development host.
"""

from __future__ import annotations

import io
import json
import logging
import os
import re
import subprocess
import threading
import wave
from pathlib import Path

from worker_ipc import (STATUS_CHUNK, STATUS_COMPLETE, STATUS_ERROR, STATUS_FATAL,
                        read_frame, send_request)

_WORKER_LABEL = "Kokoro worker"

DEFAULT_MODELS_ROOT = "/media/nvme/kokoro-tts"
# EXAMPLE_DIR/.venv-kokoro: this file is src/python/ui/kokoro_tts.py.
DEFAULT_VENV = Path(__file__).resolve().parents[3] / ".venv-kokoro"
MODEL_ASSETS = Path(__file__).with_name("kokoro_sima") / "model_assets.json"

SAMPLE_RATE = 24000
MIN_SPEED, MAX_SPEED = 0.5, 2.0

# The first letter of a voice name is Kokoro's language tag.
TAG_LANGUAGES = {"a": "en", "b": "en", "e": "es", "f": "fr", "h": "hi",
                 "i": "it", "j": "ja", "p": "pt", "z": "zh"}
LANGUAGES = frozenset(TAG_LANGUAGES.values())
DEFAULT_VOICES = {"en": "af_heart", "es": "ef_dora", "fr": "ff_siwis", "hi": "hf_alpha",
                  "it": "if_sara", "ja": "jf_alpha", "pt": "pf_dora", "zh": "zf_xiaobei"}
_ACCENTS = {"a": "American ", "b": "British "}


def _catalog_voices():
    files = json.loads(MODEL_ASSETS.read_text(encoding="utf-8"))["files"]
    return tuple(sorted(Path(f).stem for f in files if f.startswith("models/voices/")))


VOICES = _catalog_voices()


def voice_language(voice):
    """Studio language code a voice speaks."""
    return TAG_LANGUAGES[voice[0]]


def voice_label(voice):
    """``bf_emma`` -> ``Emma (British female)``."""
    gender = "female" if voice[1] == "f" else "male"
    return f"{voice[3:].replace('_', ' ').title()} ({_ACCENTS.get(voice[0], '')}{gender})"


class WorkerDied(RuntimeError):
    """The worker reported a fatal runtime error and exited (status 3)."""


# --------------------------------------------------------------------------
# Environment discovery
# --------------------------------------------------------------------------

def models_root():
    return Path(os.environ.get("KOKORO_MODELS_ROOT") or DEFAULT_MODELS_ROOT)


def _kokoro_python():
    """Interpreter of the Kokoro venv, or None when not installed:
    ``KOKORO_PYTHON``, else ``KOKORO_VENV``, else the default venv."""
    explicit = os.environ.get("KOKORO_PYTHON")
    path = Path(explicit) if explicit else (
        Path(os.environ.get("KOKORO_VENV") or DEFAULT_VENV) / "bin" / "python")
    return str(path) if path.exists() else None


def available():
    """True when the runtime venv and every pinned model file exist (setup.sh
    verifies their checksums)."""
    if _kokoro_python() is None:
        return False
    root = models_root()
    files = json.loads(MODEL_ASSETS.read_text(encoding="utf-8"))["files"]
    return all((root / name).is_file() for name in files)


# --------------------------------------------------------------------------
# Text segmentation (pure Python; the worker uses synthesize_fitting)
# --------------------------------------------------------------------------

_SENTENCE_END = ".?!。？！"
_CLOSERS = "\"'”’»)]}」』）"
_ABBREVIATIONS = {"mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "e.g", "i.e"}
_BREAKS = (";:；：", ",，、", " ")


def _is_abbreviation(text, start, i):
    """True for a period inside a number, an initial or a known abbreviation."""
    following = text[i + 1:i + 2]
    if i and text[i - 1].isdigit() and following.isdigit():
        return True
    if not text[i + 1:].strip():
        return False
    word = re.search(r"([A-Za-z.]+)$", text[start:i])
    word = word.group(1).lower() if word else ""
    return (word in _ABBREVIATIONS or (len(word) == 1 and word.isalpha())
            or (following.isalpha() and text[i + 2:i + 3] == "."))


def split_sentences(text):
    """Sentences of ``text``: Kokoro speaks one at a time. Follows upstream's
    rules (decimals, initials and common abbreviations do not end one). Pieces
    without a letter or digit are dropped."""
    text = re.sub(r"\s+", " ", text or "").strip()
    sentences, start, i = [], 0, 0
    while i < len(text):
        if text[i] not in _SENTENCE_END or (text[i] == "." and _is_abbreviation(text, start, i)):
            i += 1
            continue
        i += 1
        while i < len(text) and text[i] in _SENTENCE_END + _CLOSERS:
            i += 1
        sentences.append(text[start:i].strip())
        start = i
    sentences.append(text[start:].strip())
    return [s for s in sentences if any(c.isalnum() for c in s)]


def halves(text):
    """Split near the middle: at a clause mark, else a comma, else a space, else
    hard. None when the text cannot be made shorter."""
    text = text.strip()
    if len(text) < 2:
        return None
    middle = len(text) / 2
    for marks in _BREAKS:
        cuts = [i + 1 for i, c in enumerate(text[:-1]) if c in marks]
        # A mark close to either end would leave one half nearly as long.
        cuts = [c for c in cuts if len(text) / 5 <= c <= len(text) * 4 / 5]
        if cuts:
            cut = min(cuts, key=lambda c: abs(c - middle))
            return text[:cut].strip(), text[cut:].strip()
    cut = len(text) // 2
    return text[:cut], text[cut:]


def synthesize_fitting(speak, text, too_long, depth=0):
    """Yield ``speak(text)``, halving the text while it raises ``too_long``:
    whether a sentence fits the compiled 480 tokens and 12 seconds is only known
    once its phonemes and durations are computed."""
    try:
        audio = speak(text)
    except too_long:
        parts = halves(text) if depth < 10 else None
        if parts is None:
            raise
    else:
        yield audio
        return
    for part in parts:
        if any(c.isalnum() for c in part):
            yield from synthesize_fitting(speak, part, too_long, depth + 1)


# --------------------------------------------------------------------------
# Worker process management (same framing as the other TTS workers)
# --------------------------------------------------------------------------

_worker = None
_worker_lock = threading.Lock()


def _ensure_worker():
    global _worker
    if _worker is not None and _worker.poll() is None:
        return _worker
    python = _kokoro_python()
    if not python:
        raise RuntimeError("Kokoro runtime venv not found (run INSTALL_KOKORO=1 ./setup.sh)")
    _worker = subprocess.Popen(
        [python, str(Path(__file__).with_name("kokoro_worker.py"))],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0,
        env={**os.environ, "KOKORO_MODELS_ROOT": str(models_root())},
    )
    return _worker


def _discard_worker():
    global _worker
    proc, _worker = _worker, None
    if proc is not None:
        try:
            proc.kill()
            proc.wait(timeout=5)
        except Exception:  # noqa: BLE001 - already gone
            pass


def shutdown_worker():
    """Stop the worker. The next request respawns it."""
    with _worker_lock:
        _discard_worker()


def terminate_worker(timeout=5.0):
    """For the Studio's shutdown: let the worker close its MLA runners on
    SIGTERM, and kill it if it has not gone within ``timeout``."""
    global _worker
    # No lock: a reply may be streaming, and shutdown must not wait for it.
    proc, _worker = _worker, None
    if proc is None or proc.poll() is not None:
        return
    try:
        proc.terminate()
        proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=5)


def _request_stream(req):
    """Yield the payloads of one request, holding the one-worker lock."""
    with _worker_lock:
        proc = _ensure_worker()
        finished = False
        try:
            send_request(proc, req)
            while True:
                status, payload = read_frame(proc, _WORKER_LABEL)
                if status == STATUS_CHUNK:
                    yield payload
                    continue
                finished = status != STATUS_FATAL   # fatal: exiting, so discard it
                if status == STATUS_COMPLETE:
                    if payload:
                        yield payload
                    return
                error = WorkerDied if status == STATUS_FATAL else RuntimeError
                raise error(payload.decode("utf-8", "replace"))
        except GeneratorExit:
            # The listener left early: read up to the end of this reply so the
            # next request starts on a clean pipe.
            try:
                while not finished:
                    status, _ = read_frame(proc, _WORKER_LABEL)
                    if status == STATUS_FATAL:
                        break
                    finished = status in (STATUS_COMPLETE, STATUS_ERROR)
            except Exception:  # noqa: BLE001 - discarded below
                pass
            raise
        finally:
            if not finished:
                _discard_worker()


# --------------------------------------------------------------------------
# Engine wrapper
# --------------------------------------------------------------------------

class KokoroTTS:
    """Client wrapper for the Kokoro MLA engine. Building one starts the worker
    and loads the models."""

    def __init__(self, voices=None):
        info = json.loads(next(_request_stream({"cmd": "load"})))
        tags = set(info["tags"])
        self.voices = tuple(v for v in VOICES if v[0] in tags)
        self.languages = {voice_language(v) for v in self.voices}
        self.sample_rate = SAMPLE_RATE
        self.speed = 1.0
        self.selected = dict(DEFAULT_VOICES)
        for voice in (voices or {}).values():
            self.set_voice(voice)
        for tag, error in (info.get("errors") or {}).items():
            logging.warning("Kokoro cannot speak '%s' voices: %s", tag, error)
        logging.info("KokoroTTS ready (languages: %s)", sorted(self.languages))

    def voice_for(self, language):
        """The selected voice for ``language``, or one whose text frontend
        loaded when the selected one's did not."""
        voice = self.selected.get(language)
        if voice in self.voices:
            return voice
        return next((v for v in self.voices if voice_language(v) == language), None)

    def set_voice(self, voice):
        """Select a voice for the language it speaks."""
        if voice not in self.voices:
            return False
        self.selected[voice_language(voice)] = voice
        return True

    def clamp_speed(self, speed):
        try:
            speed = float(speed)
        except (TypeError, ValueError):
            speed = 1.0
        return max(MIN_SPEED, min(MAX_SPEED, speed))

    def set_utterance_speed(self, speed):
        self.speed = self.clamp_speed(speed)

    def supports(self, language):
        return language in self.languages

    def synthesize_stream(self, text, language=None, voice=None, speed=None):
        """Yield one WAV ``BytesIO`` per sentence. ``voice`` and ``speed`` apply
        to this call only; without a voice, the one selected for ``language``."""
        voice = voice if voice in self.voices else self.voice_for(
            language if self.supports(language) else "en")
        sentences = split_sentences(text)
        if not sentences:
            return
        req = {"cmd": "synth_stream", "segments": sentences, "voice": voice,
               "speed": self.speed if speed is None else self.clamp_speed(speed)}
        # A worker whose MLA runners died exits; if no audio was produced yet,
        # respawn it and try once more.
        for attempt in (0, 1):
            yielded = False
            stream = _request_stream(req)
            try:
                for data in stream:
                    yielded = True
                    yield io.BytesIO(data)
                return
            except WorkerDied as exc:
                if yielded or attempt:
                    raise
                logging.warning("Kokoro worker died (%s); respawning and retrying once", exc)
            finally:
                stream.close()

    def synthesize(self, text, language=None, voice=None, speed=None):
        """The whole text as one WAV; an empty buffer when there is nothing to say."""
        frames = []
        for chunk in self.synthesize_stream(text, language=language, voice=voice, speed=speed):
            with wave.open(chunk, "rb") as wav_file:
                frames.append(wav_file.readframes(wav_file.getnframes()))
        output = io.BytesIO()
        if frames:
            with wave.open(output, "wb") as wav_file:
                wav_file.setnchannels(1)
                wav_file.setsampwidth(2)
                wav_file.setframerate(self.sample_rate)
                wav_file.writeframes(b"".join(frames))
            output.seek(0)
        return output
