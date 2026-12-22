# Vendored from https://huggingface.co/florianvoss/kokoro-sima (runtime/text.py)
# at revision 6730338c3e3eb1af2d0c0b70f66ec7809c308916, Apache License 2.0.
# See README.md in this directory for how to refresh it and
# THIRD_PARTY_TTS_MODELS.md for attribution.
# Local changes: none.
"""Kokoro text frontends without loading the original PyTorch model."""
import ctypes.util
import os
from pathlib import Path


def create_g2p(language):
    from misaki import en, espeak
    from phonemizer.backend.espeak.wrapper import EspeakWrapper
    library = os.environ.get('KOKORO_ESPEAK_LIBRARY')
    data = os.environ.get('KOKORO_ESPEAK_DATA_PATH')
    if not library and not data:
        native = ctypes.util.find_library('espeak-ng')
        for candidate in ('/usr/lib/aarch64-linux-gnu/espeak-ng-data',
                          '/usr/lib/x86_64-linux-gnu/espeak-ng-data', '/usr/share/espeak-ng-data'):
            if native and (Path(candidate) / 'phontab').is_file():
                library, data = native, candidate
                break
    if library:
        EspeakWrapper.set_library(library)
    if data:
        EspeakWrapper.set_data_path(data)
    if language in ('a', 'b'):
        british = language == 'b'
        fallback = espeak.EspeakFallback(british=british)
        return en.G2P(trf=False, british=british, fallback=fallback, unk='')
    if language == 'j':
        from misaki.ja import JAG2P
        return JAG2P()
    if language == 'z':
        from misaki.zh import ZHG2P
        return ZHG2P(version=None)
    codes = {'e': 'es', 'f': 'fr-fr', 'h': 'hi', 'i': 'it', 'p': 'pt-br'}
    return espeak.EspeakG2P(language=codes[language])
