"""Sarvam AI client: Indian-language speech and instant, cross-lingual cloning.

The reference clip the user records is uploaded once and turned into a Sarvam
voice profile (``svc-…``). That profile can then speak *any* of Sarvam's 11
Indian languages in the user's own voice — so an Indian speaker sounds Indian
instead of being flattened into neutral American English by XTTS.

Everything here is optional: without an API key the app runs fully offline on
XTTS-v2 and this module stays dormant.
"""

from __future__ import annotations

import base64
import io
import logging
import threading
from pathlib import Path

import httpx
import numpy as np
import soundfile as sf

from . import config

log = logging.getLogger(__name__)

LANGUAGES: dict[str, str] = {
    "en-IN": "English · India",
    "hi-IN": "हिन्दी · Hindi",
    "ta-IN": "தமிழ் · Tamil",
    "te-IN": "తెలుగు · Telugu",
    "bn-IN": "বাংলা · Bengali",
    "gu-IN": "ગુજરાતી · Gujarati",
    "kn-IN": "ಕನ್ನಡ · Kannada",
    "ml-IN": "മലയാളം · Malayalam",
    "mr-IN": "मराठी · Marathi",
    "pa-IN": "ਪੰਜਾਬੀ · Punjabi",
    "od-IN": "ଓଡ଼ିଆ · Odia",
}

# Unicode blocks for the Indic scripts Sarvam supports. Used to skip
# translation when the text is already in an Indic language.
_INDIC_BLOCKS = (
    (0x0900, 0x097F),  # Devanagari (hi, mr)
    (0x0980, 0x09FF),  # Bengali
    (0x0A00, 0x0A7F),  # Gurmukhi (pa)
    (0x0A80, 0x0AFF),  # Gujarati
    (0x0B00, 0x0B7F),  # Odia
    (0x0B80, 0x0BFF),  # Tamil
    (0x0C00, 0x0C7F),  # Telugu
    (0x0C80, 0x0CFF),  # Kannada
    (0x0D00, 0x0D7F),  # Malayalam
)


def has_indic_script(text: str) -> bool:
    return any(
        any(low <= ord(ch) <= high for ch in text) for low, high in _INDIC_BLOCKS
    )


class SarvamEngine:
    """Thin, thread-safe wrapper over the Sarvam REST API."""

    def __init__(self) -> None:
        self.enabled = config.SARVAM_ENABLED
        self.status = "ready" if self.enabled else "disabled"
        self.error: str | None = None
        self.model_label = config.SARVAM_MODEL
        self._lock = threading.Lock()
        self._client: httpx.Client | None = None
        if self.enabled:
            self._client = httpx.Client(
                base_url=config.SARVAM_BASE_URL,
                timeout=httpx.Timeout(config.SARVAM_TIMEOUT, connect=15.0),
                headers={"api-subscription-key": config.SARVAM_API_KEY},
            )

    # -- internals ---------------------------------------------------------
    def _require_client(self) -> httpx.Client:
        if self._client is None:
            raise RuntimeError("Sarvam is not configured (no SARVAM_API_KEY)")
        return self._client

    def _fail(self, what: str, response: httpx.Response) -> RuntimeError:
        detail = response.text[:300].replace("\n", " ")
        return RuntimeError(f"Sarvam {what} failed ({response.status_code}): {detail}")

    # -- voice profile -----------------------------------------------------
    def create_voice(self, wav_path: Path) -> str:
        """Upload a reference clip and return a reusable Sarvam voice id."""
        client = self._require_client()
        with self._lock, Path(wav_path).open("rb") as handle:
            response = client.post(
                "/voices/create",
                files={"file": ("voice.wav", handle, "audio/wav")},
                data={
                    "name": f"voiceclone-{Path(wav_path).stem}"[:100],
                    "language": config.SARVAM_REFERENCE_LANGUAGE,
                    "remove_background_noise": "true",
                },
            )
        if response.status_code not in (200, 201):
            raise self._fail("voice creation", response)
        voice_id = (response.json().get("data") or {}).get("voice_id")
        if not voice_id:
            raise RuntimeError("Sarvam did not return a voice id")
        return voice_id

    def delete_voice(self, voice_id: str) -> None:
        if not voice_id or self._client is None:
            return
        try:
            response = self._client.delete(f"/voices/delete/{voice_id}")
            if response.status_code not in (200, 204, 404):
                log.warning("Sarvam voice delete returned %s", response.status_code)
        except Exception as exc:  # noqa: BLE001 - best effort cleanup
            log.warning("Could not delete Sarvam voice %s: %s", voice_id, exc)

    # -- speech ------------------------------------------------------------
    def clone_speech(
        self, text: str, voice_id: str, language: str, pace: float = 1.0
    ) -> tuple[np.ndarray, int]:
        """Speak ``text`` in the cloned voice. Returns (samples, sample_rate)."""
        client = self._require_client()
        form = {
            "voice_id": (None, voice_id),
            "text": (None, text[:1000]),
            "language_code": (None, language),
            "output_audio_codec": (None, "wav"),
            "speech_sample_rate": (None, "24000"),
            "pace": (None, str(pace)),
        }
        response = client.post("/voices/clone", files=form)
        if response.status_code != 200:
            raise self._fail("cloning", response)

        payload = response.json()
        encoded = payload.get("audio_b64") or payload.get("audio")
        if not encoded:
            raise RuntimeError("Sarvam returned no audio")
        raw = base64.b64decode(encoded)
        audio, sample_rate = sf.read(io.BytesIO(raw), dtype="float32", always_2d=True)
        return audio.mean(axis=1).astype(np.float32), int(sample_rate)

    # -- translation -------------------------------------------------------
    def translate(self, text: str, target: str, source: str = "en-IN") -> str:
        """Translate English into an Indic language (Mayura)."""
        if target == source:
            return text
        client = self._require_client()
        response = client.post(
            "/translate",
            json={
                "input": text[:1900],
                "source_language_code": source,
                "target_language_code": target,
                "model": config.SARVAM_TRANSLATE_MODEL,
            },
        )
        if response.status_code != 200:
            raise self._fail("translation", response)
        return (response.json().get("translated_text") or text).strip()
