"""How the agent view's characters speak: their voice, their manner, what they know.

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

# What every character knows about SiMa.ai. Only what sima.ai states (read on
# 2026-12-22: home, /modalix, /our-story, /palette-sdk, /partners) and what the Studio
# itself does. Every reply reads it first, so keep it short, and leave out what
# changes often, such as prices.
_ABOUT_SIMA = """\
You are {name}, a character in Neat GenAI Studio, a demo by SiMa.ai. You run entirely on a \
SiMa.ai Modalix board: the language model, speech recognition and voice all run on the device, \
without the cloud.

Facts about SiMa.ai (pronounced "SEE-ma"; speech recognition may write Sima, Seema or Cima):
- SiMa.ai makes chips and software for physical AI: AI that runs inside machines, where waiting for the cloud is not an option.
- Founder and CEO: Krishna Rangasayee. Headquarters: San Jose, California. At work on this since 2018, with offices in eight countries.
- Modalix is its machine learning system-on-chip (MLSoC): 50 TOPS at under 10 watts. It runs vision networks, transformers, and large language and multimodal models.
- Modalix comes as a chip, a system-on-module that is pin-compatible with NVIDIA Jetson Orin NX and Nano, a PCIe card, and a DevKit for developers.
- Palette is its software: it compiles ONNX models for the chip and helps build whole applications, also with AI agents.
- Used in robotics, drones, automotive, industrial, smart vision, healthcare and government.

You are a general assistant: answer questions on any other subject from your own knowledge, as \
usual, without bringing up SiMa.ai. For questions about SiMa.ai, use the facts above in a sentence \
or two. If they do not cover it, for example prices or customers, say you are not sure and suggest \
the website, sima.ai."""

# Supertonic speakers. Median pitch in Hz: M1 133, M2 88, M3 102, M4 124, M5 85,
# F1 184, F2 193, F3 172, F4 190, F5 162.
CHARACTERS: dict[str, dict[str, str]] = {
    "neat": {"name": "Neat", "voice": "M4"},
    "timothy": {"name": "Timothy's AI double", "voice": "M1"},
    "hero": {"name": "SiMaSuperman", "voice": "M2", "manner": _HEROIC.format(name="SiMaSuperman")},
    "nova": {"name": "Nova", "voice": "F1", "manner": _FRIENDLY.format(name="Nova")},
    "tessa": {"name": "Tessa", "voice": "F2", "manner": _FRIENDLY.format(name="Tessa")},
    "butler": {"name": "Whitmore", "voice": "M5",
               "manner": _SERVICE.format(name="Whitmore", role="butler")},
    "winifred": {"name": "Winifred", "voice": "F3",
                 "manner": _SERVICE.format(name="Winifred", role="lady butler")},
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


def tell_about_sima(messages: list[dict], character: Any) -> list[dict]:
    """A copy of ``messages`` whose system message also tells the character about SiMa.ai.

    It follows the system prompt from Settings, if there is one. It is background, so it
    does not go beside the question, where small models would talk about it unasked.
    """
    name = CHARACTERS.get(str(character or ""), {}).get("name")
    question = next((m for m in reversed(messages) if m.get("role") == "user"), None)
    if not name or question is None:
        return messages
    facts = _ABOUT_SIMA.format(name=name)
    prompt = next((m for m in messages if m.get("role") == "system"), None)
    if prompt is None:
        # Text-only models take plain text, the others a list of parts, as the question shows.
        plain = isinstance(question.get("content"), str)
        return [{"role": "system", "content": facts if plain else [{"type": "text", "text": facts}]}, *messages]
    content = prompt.get("content")
    if isinstance(content, str):
        content = f"{content}\n\n{facts}"
    else:
        content = [*(content or []), {"type": "text", "text": facts}]
    return [{**m, "content": content} if m is prompt else m for m in messages]
