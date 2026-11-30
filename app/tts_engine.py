"""XTTS-v2 wrapper: zero-shot cloning from a single reference clip."""

from __future__ import annotations

import logging
import threading
from pathlib import Path

import numpy as np
import torch

from . import config

log = logging.getLogger(__name__)


class TTSEngine:
    """Lazily loaded XTTS-v2 model with a status flag for the UI.

    Loading is guarded by a lock so the startup warm-up and the first real
    request can never load the model twice. Synthesis is serialised with a
    separate lock because XTTS is not safe for concurrent inference.
    """

    def __init__(self) -> None:
        self._model = None
        self._load_lock = threading.Lock()
        self._synth_lock = threading.Lock()
        self.status = "idle"  # idle | loading | ready | error
        self.error: str | None = None
        self.sample_rate = config.TTS_SAMPLE_RATE
        self.model_label = "XTTS-v2"

    # -- lifecycle ---------------------------------------------------------
    def load(self) -> None:
        with self._load_lock:
            if self.status in ("loading", "ready"):
                return
            self.status = "loading"
            try:
                torch.set_num_threads(config.TTS_THREADS)
                try:
                    torch.set_num_interop_threads(1)
                except RuntimeError:
                    pass  # already initialised elsewhere in this process

                from TTS.api import TTS

                log.info("Loading XTTS-v2 (threads=%d)", config.TTS_THREADS)
                self._model = TTS(config.XTTS_MODEL).to("cpu")
                # Warm-up keeps the first real request fast.
                self._model.tts(
                    text="Ready.",
                    speaker=self._model.speakers[0],
                    language=config.XTTS_LANGUAGE,
                    split_sentences=False,
                )
                self.status = "ready"
                log.info("XTTS-v2 ready (%d built-in speakers)", len(self._model.speakers))
            except Exception as exc:  # noqa: BLE001
                self.status = "error"
                self.error = str(exc)
                log.exception("XTTS-v2 failed to load")

    # -- synthesis ---------------------------------------------------------
    def synthesize(self, text: str, speaker_wav: Path) -> np.ndarray:
        """Speak ``text`` in the voice of the reference clip."""
        if self._model is None:
            self.load()
        if self._model is None:
            raise RuntimeError(self.error or "Voice model is unavailable")

        kwargs = {
            "text": text,
            "speaker_wav": str(speaker_wav),
            "language": config.XTTS_LANGUAGE,
            "speed": config.XTTS_SPEED,
        }
        with self._synth_lock:
            try:
                wav = self._model.tts(**kwargs, split_sentences=False)
            except TypeError:
                # Older/newer coqui API without the split_sentences argument.
                wav = self._model.tts(**kwargs)

        audio = np.asarray(wav, dtype=np.float32).reshape(-1)
        peak = float(np.max(np.abs(audio))) if audio.size else 0.0
        if peak > 1e-6:
            audio = audio * (10 ** (-1.0 / 20.0) / peak)
        return np.clip(audio, -1.0, 1.0).astype(np.float32)
