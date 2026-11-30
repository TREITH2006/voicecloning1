"""Incremental sentence splitting and text clean-up for speech synthesis."""

from __future__ import annotations

import re

_SENT_END = re.compile(r"[.!?…]+[\"')\]]*\s+")
_CLAUSE_END = re.compile(r"[,;:]\s+")
_OVERLONG = 260
_OVERLONG_CUT = 220

# On CPU a sentence takes many seconds to synthesise. Once a sentence has
# grown past this many characters, break at the last clause instead of making
# the listener wait for the whole thing.
CLAUSE_BREAK_CHARS = 85

_MD_NOISE = re.compile(r"[*_#`<>|~]+")
_MD_LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")
_LIST_MARK = re.compile(r"^(?:[-•–]\s*|\d+[.)]\s+)")
_EMOJI = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u200D]")
_HAS_ALNUM = re.compile(r"[A-Za-z0-9]")
_SPACES = re.compile(r"\s+")


class SentenceSplitter:
    """Splits streamed tokens into speakable sentences as they arrive.

    A sentence is complete once punctuation is followed by whitespace, so
    abbreviations that arrive mid-stream are not torn apart. Runaway text
    without punctuation is cut at a word boundary instead.
    """

    def __init__(self, min_chars: int = 12) -> None:
        self.buffer = ""
        self.min_chars = min_chars

    def push(self, text: str) -> list[str]:
        self.buffer += text
        ready: list[str] = []
        while True:
            match = _SENT_END.search(self.buffer)
            if match and len(self.buffer[: match.end()].strip()) >= self.min_chars:
                ready.append(self.buffer[: match.end()].strip())
                self.buffer = self.buffer[match.end():]
                continue

            # No finished sentence yet: once the buffer is long, break at the
            # last clause so the first audio starts much sooner on slow CPUs.
            if not match and len(self.buffer) > CLAUSE_BREAK_CHARS:
                cut = None
                for candidate in _CLAUSE_END.finditer(self.buffer):
                    if candidate.end() > CLAUSE_BREAK_CHARS + 20:
                        break
                    if candidate.end() >= self.min_chars:
                        cut = candidate
                if cut is not None:
                    ready.append(self.buffer[: cut.end()].strip())
                    self.buffer = self.buffer[cut.end():]
                    continue

            if not match and len(self.buffer) > _OVERLONG:
                cut_at = self.buffer.rfind(" ", self.min_chars, _OVERLONG_CUT)
                if cut_at > self.min_chars:
                    ready.append(self.buffer[:cut_at].strip())
                    self.buffer = self.buffer[cut_at:]
                    continue
            break
        return ready

    def flush(self) -> list[str]:
        rest = self.buffer.strip()
        self.buffer = ""
        return [rest] if rest else []


def split_text_for_tts(text: str, min_chars: int = 12) -> list[str]:
    """Split fixed text into sentences, merging fragments that are too short.

    Keeps synthesis calls efficient: "Hello!" is glued onto the next sentence
    instead of costing a whole model call of its own.
    """
    parts = [part.strip() for part in re.split(r"(?<=[.!?…])\s+", text) if part.strip()]
    merged: list[str] = []
    for part in parts:
        if merged and len(merged[-1]) < min_chars:
            merged[-1] = f"{merged[-1]} {part}"
        else:
            merged.append(part)
    return merged


def sanitize_for_tts(text: str) -> str:
    """Remove markdown/emoji noise so the voice model reads plain speech."""
    text = _MD_LINK.sub(r"\1", text)
    text = _MD_NOISE.sub(" ", text)
    text = _EMOJI.sub("", text)
    text = _LIST_MARK.sub("", text.strip())
    text = _SPACES.sub(" ", text).strip()
    if len(text) < 2 or not _HAS_ALNUM.search(text):
        return ""
    return text
