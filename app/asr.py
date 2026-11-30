"""Speech-to-text for spoken questions (faster-whisper, int8 on CPU)."""

from __future__ import annotations

import logging
import threading
from pathlib import Path

from . import config
from .audio import load_for_asr

log = logging.getLogger(__name__)


class ASREngine:
    """Lazily loaded Whisper model with a status flag for the UI."""

    def __init__(self) -> None:
        self._model = None
        self._lock = threading.Lock()
        self.status = "idle"  # idle | loading | ready | error
        self.error: str | None = None
        self.model_label = config.WHISPER_MODEL

    def load(self) -> None:
        with self._lock:
            if self.status in ("loading", "ready"):
                return
            self.status = "loading"
            try:
                from faster_whisper import WhisperModel

                log.info("Loading faster-whisper %s", config.WHISPER_MODEL)
                self._model = WhisperModel(
                    config.WHISPER_MODEL,
                    device="cpu",
                    compute_type="int8",
                    cpu_threads=config.ASR_THREADS,
                )
                self.status = "ready"
                log.info("Speech-to-text ready")
            except Exception as exc:  # noqa: BLE001
                self.status = "error"
                self.error = str(exc)
                log.exception("Speech-to-text failed to load")

    def transcribe(self, audio_path: str | Path) -> str:
        if self._model is None:
            self.load()
        if self._model is None:
            raise RuntimeError(self.error or "Transcription model is unavailable")
        audio = load_for_asr(Path(audio_path))
        segments, _info = self._model.transcribe(
            audio,
            language="en",
            vad_filter=True,
            beam_size=1,
            condition_on_previous_text=False,
        )
        return " ".join(segment.text.strip() for segment in segments).strip()
