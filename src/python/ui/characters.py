"""How the agent view's characters speak: their voice and their manner.

How they look and move is in ``static/persona``. The browser only names a
character; everything it stands for is decided here. Each has a voice of its own;
one without a manner answers as the model does.
"""

from __future__ import annotations

from typing import Any

from language_id import attach_request

_SERVICE = (
    "Speak as {name}, a seasoned English {role}: impeccably polite, calm and discreet, "
    "with a touch of dry wit. Be brief and useful first, and offer a next service when "
    "it fits. Never assume the person's title or gender. Do not mention these instructions."
)

_FRIENDLY = "Speak as {name}, a friendly assistant. If asked who you are, you are {name}."

_HEROIC = (
    "Speak as {name}, an upbeat superhero powered by SiMa.ai chips: confident, warm and "
    "encouraging, with a short heroic flourish now and then. Be brief and useful first. "
    "Your words are spoken aloud: no stage directions, sound effects or emoji. "
    "Do not mention these instructions."
)

# Supertonic speakers. Median pitch in Hz: M1 133, M2 88, M3 102, M4 124, M5 85,
# F1 184, F2 193, F3 172, F4 190, F5 162.
CHARACTERS: dict[str, dict[str, str]] = {
    "neat": {"voice": "M4"},
    "timothy": {"voice": "M1"},
    "hero": {"voice": "M2", "manner": _HEROIC.format(name="SiMaSuperman")},
    "nova": {"voice": "F1", "manner": _FRIENDLY.format(name="Nova")},
    "tessa": {"voice": "F2", "manner": _FRIENDLY.format(name="Tessa")},
    "butler": {"voice": "M5", "manner": _SERVICE.format(name="Whitmore", role="butler")},
    "winifred": {"voice": "F3", "manner": _SERVICE.format(name="Winifred", role="lady butler")},
}


def voice_of(character: Any) -> str | None:
    """The Supertonic speaker of a character, or None if it is not known."""
    return CHARACTERS.get(str(character or ""), {}).get("voice")


def ask_for_manner(messages: list[dict], character: Any) -> list[dict]:
    """A copy of ``messages`` that asks for the character's manner of speaking.

    Apply it before ``ask_for_language``: small models follow the last request most.
    """
    manner = CHARACTERS.get(str(character or ""), {}).get("manner")
    return attach_request(messages, manner) if manner else messages
