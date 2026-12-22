# Adapted from https://huggingface.co/florianvoss/kokoro-sima (engine.py)
# at revision 6730338c3e3eb1af2d0c0b70f66ec7809c308916, Apache License 2.0.
# See README.md in this directory for how to refresh it and
# THIRD_PARTY_TTS_MODELS.md for attribution.
# Local changes: reduced to loading and one-sentence synthesis. The Studio's
# client splits text and its worker owns the request loop and the WAV output, so
# upstream's request validation, callbacks and file helpers are left out.
"""Persistent Kokoro engine: phonemes on the CPU, ALBERT and vocoder on the MLA."""
from __future__ import annotations

import json
import logging
from pathlib import Path

import numpy as np
import torch

from .errors import NoSpeech, SentenceTooLong
from .text import create_g2p

SAMPLE_RATE = 24000
MAX_TOKENS = 480   # compiled ALBERT length, including the two boundary tokens


class Kokoro:
    """``warmup`` maps a Kokoro language tag to ``(voice, sentence)``: each
    language's dictionaries load on its sentence, and the first one that works
    is synthesized so the MLA graphs are built before the first request."""

    sample_rate = SAMPLE_RATE

    def __init__(self, models_dir, warmup, *, threads=8):
        if not 1 <= threads <= 16:
            raise ValueError("threads must be between 1 and 16")
        self.models = Path(models_dir)
        torch.set_num_threads(threads)
        try:
            torch.set_num_interop_threads(1)
        except RuntimeError:
            pass   # already fixed by an earlier attempt in this process
        self.backend = None
        self.g2p = {}
        self.language_errors = {}
        self.styles = {}
        self.vocab = json.loads((self.models / "vocab.json").read_text(encoding="utf-8"))
        for tag, (_, sentence) in warmup.items():
            try:
                processor = create_g2p(tag)
                processor(sentence)
                self.g2p[tag] = processor
            except Exception as error:  # noqa: BLE001 - the other languages still work
                self.language_errors[tag] = f"{type(error).__name__}: {error}"
        if not self.g2p:
            raise RuntimeError(f"no Kokoro text frontend initialized: {self.language_errors}")
        logging.info("Kokoro text frontends ready: %s", ", ".join(self.g2p))
        # Imported only now: upstream found that loading spaCy after the Neat
        # runtime libraries crashes the process.
        from .neat_backend import ModalixBackend
        try:
            self.backend = ModalixBackend(self.models, threads)
            voice, sentence = warmup[next(iter(self.g2p))]
            self.synthesize(sentence, voice=voice)
        except BaseException:
            self.close()
            raise

    def _style(self, voice, index):
        if voice not in self.styles:
            self.styles[voice] = np.load(self.models / "voices" / f"{voice}.npy", allow_pickle=False)
        pack = self.styles[voice]
        if not 0 <= index < len(pack):
            raise SentenceTooLong("the sentence has more phonemes than the voice covers")
        return pack[index].reshape(1, 256).astype(np.float32, copy=False)

    def _inputs(self, text, voice):
        phonemes, _ = self.g2p[voice[0]](text)
        phonemes = phonemes or ""
        ids = [self.vocab[p] for p in phonemes if p in self.vocab]
        if not ids:
            raise NoSpeech("the text produced no supported speech sounds")
        if len(ids) + 2 > MAX_TOKENS:
            raise SentenceTooLong(f"{len(ids) + 2} phoneme tokens exceed the compiled {MAX_TOKENS}")
        return np.asarray([[0, *ids, 0]], dtype=np.int64), self._style(voice, len(phonemes) - 1)

    def synthesize(self, text, *, voice, speed=1.0, seed=1234):
        """Speak one sentence; returns mono float32 samples at 24 kHz. The voice
        name's first letter is its language tag."""
        from . import pipeline
        if voice[0] not in self.g2p:
            raise ValueError(f"voice {voice!r} is unavailable: "
                             f"{self.language_errors.get(voice[0], 'its language is not loaded')}")
        ids, style = self._inputs(text, voice)
        self.backend.timings = {}
        audio, _ = pipeline.synthesize(self.backend, ids, style, speed, seed)
        return audio

    def close(self):
        if self.backend is not None:
            self.backend.close()
            self.backend = None
