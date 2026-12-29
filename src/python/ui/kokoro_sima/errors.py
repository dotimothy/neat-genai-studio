"""Why a sentence could not be spoken, as types the worker can act on."""


class SentenceTooLong(ValueError):
    """Over the compiled limits (480 phoneme tokens, 12 s of audio)."""


class NoSpeech(ValueError):
    """The text has nothing Kokoro can pronounce."""
