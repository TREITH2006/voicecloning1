"""Turn orchestration: answer generation -> sentences -> cloned speech.

Audio is produced sentence by sentence *while* the LLM is still writing, and
every event is pushed to a queue immediately. The HTTP layer simply forwards
that queue as NDJSON, so the browser gets text in milliseconds and the first
spoken sentence as soon as it is ready.
"""

from __future__ import annotations

import json
import logging
import queue
import threading
import uuid
from pathlib import Path
from typing import Iterable

import soundfile as sf

from . import config
from .audio import normalize_loudness
from .llm import LLMEngine
from .sarvam import has_indic_script
from .streaming import SentenceSplitter, sanitize_for_tts, split_text_for_tts
from .tts_engine import TTSEngine

log = logging.getLogger(__name__)

_DONE = object()


def ndjson(payload: dict) -> str:
    return json.dumps(payload, ensure_ascii=False) + "\n"


def build_messages(question: str, history: list[dict] | None) -> list[dict]:
    messages: list[dict] = [{"role": "system", "content": config.SYSTEM_PROMPT}]
    for turn in (history or [])[-config.HISTORY_TURNS:]:
        if not isinstance(turn, dict):
            continue
        role = turn.get("role")
        content = (turn.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            messages.append({"role": role, "content": content[:4000]})
    messages.append({"role": "user", "content": question})
    return messages


def stream_turn(
    *,
    voice_path: Path,
    tts: TTSEngine,
    llm: LLMEngine,
    question: str | None = None,
    text: str | None = None,
    history: list[dict] | None = None,
    speech_engine: str = "local",
    sarvam=None,
    sarvam_voice_id: str | None = None,
    language: str = "en-IN",
) -> Iterable[str]:
    """Yield NDJSON lines for one assistant turn.

    Event types: ``progress``, ``delta``, ``answer``, ``audio``, ``error``,
    ``done``.

    ``speech_engine="sarvam"`` speaks through Sarvam's cloned voice (cloud,
    Indian languages); otherwise the local XTTS voice is used.
    """
    turn_id = uuid.uuid4().hex[:10]
    turn_dir = config.TURNS_DIR / turn_id
    turn_dir.mkdir(parents=True, exist_ok=True)

    events: "queue.Queue[dict]" = queue.Queue()
    sentences: "queue.Queue[object]" = queue.Queue()
    produced = {"count": 0}
    use_sarvam = bool(speech_engine == "sarvam" and sarvam is not None and sarvam_voice_id)

    def emit(event: dict) -> None:
        events.put(event)

    # -- worker 1: synthesize queued sentences -----------------------------
    def tts_worker() -> None:
        while True:
            item = sentences.get()
            if item is _DONE:
                break
            sentence = str(item)
            spoken = sentence
            try:
                if use_sarvam:
                    # The answer gateway replies in English; translate when the
                    # listener picked an Indic language and the text is not
                    # already in that script.
                    if language != "en-IN" and not has_indic_script(sentence):
                        try:
                            spoken = sarvam.translate(sentence, target=language)
                        except Exception as exc:  # noqa: BLE001
                            log.warning("Translation failed, speaking English: %s", exc)
                            spoken = sentence
                    audio, sample_rate = sarvam.clone_speech(
                        spoken, sarvam_voice_id, language
                    )
                else:
                    if tts.status != "ready":
                        emit(
                            {
                                "type": "progress",
                                "stage": "voice",
                                "message": "Preparing the voice model…",
                            }
                        )
                        tts.load()
                    if tts.status != "ready":
                        raise RuntimeError(tts.error or "voice model unavailable")
                    audio = tts.synthesize(sentence, voice_path)
                    sample_rate = config.TTS_SAMPLE_RATE

                index = produced["count"]
                produced["count"] += 1
                audio = normalize_loudness(audio)
                path = turn_dir / f"{index:03d}.wav"
                sf.write(str(path), audio, sample_rate, subtype="PCM_16")
                emit(
                    {
                        "type": "audio",
                        "index": index,
                        "text": sentence,
                        "spoken_text": spoken,
                        "engine": "sarvam" if use_sarvam else "local",
                        "language": language,
                        "url": f"/api/audio/{turn_id}/{path.name}",
                        "duration": round(len(audio) / sample_rate, 2),
                    }
                )
            except Exception as exc:  # noqa: BLE001
                emit({"type": "error", "message": f"Voice synthesis failed: {exc}"})
        emit({"type": "done", "turn_id": turn_id, "sentences": produced["count"]})

    # -- worker 2a: sentences from the LLM ---------------------------------
    def produce_from_llm() -> None:
        try:
            splitter = SentenceSplitter()
            collected: list[str] = []
            for token in llm.stream(build_messages(question or "", history)):
                emit({"type": "delta", "text": token})
                collected.append(token)
                for sentence in splitter.push(token):
                    cleaned = sanitize_for_tts(sentence)
                    if cleaned:
                        sentences.put(cleaned)
            for sentence in splitter.flush():
                cleaned = sanitize_for_tts(sentence)
                if cleaned:
                    sentences.put(cleaned)
            emit({"type": "answer", "text": "".join(collected).strip()})
        except Exception as exc:  # noqa: BLE001
            emit({"type": "error", "message": f"The AI could not answer: {exc}"})
        finally:
            sentences.put(_DONE)

    # -- worker 2b: sentences from text the user typed ----------------------
    def produce_from_text() -> None:
        try:
            for sentence in split_text_for_tts(text or ""):
                cleaned = sanitize_for_tts(sentence)
                if cleaned:
                    sentences.put(cleaned)
        finally:
            sentences.put(_DONE)

    threading.Thread(target=tts_worker, name=f"tts-{turn_id}", daemon=True).start()
    producer = produce_from_text if text is not None else produce_from_llm
    threading.Thread(target=producer, name=f"gen-{turn_id}", daemon=True).start()

    while True:
        event = events.get()
        yield ndjson(event)
        if event.get("type") == "done":
            return
