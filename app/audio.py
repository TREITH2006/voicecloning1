"""Audio decoding, cleaning, normalisation and quality checks."""

from __future__ import annotations

import io
import math
import subprocess
import tempfile
from dataclasses import asdict, dataclass, field
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

TARGET_SR = 24000  # XTTS-v2 native sample rate
ASR_SR = 16000  # what Whisper expects


@dataclass
class AudioReport:
    duration: float
    sample_rate: int
    peak_db: float
    mean_db: float
    clipped_pct: float
    silence_pct: float
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)


def _db(value: float) -> float:
    return 20.0 * math.log10(max(float(value), 1e-9))


def decode_audio(raw: bytes) -> tuple[np.ndarray, int]:
    """Decode any common audio container (wav/webm/ogg/mp4/mp3) to mono float32."""
    try:
        data, sample_rate = sf.read(io.BytesIO(raw), dtype="float32", always_2d=True)
        return data.mean(axis=1).astype(np.float32), int(sample_rate)
    except Exception:  # noqa: BLE001 - not a wav/librosa-readable file
        return _decode_with_ffmpeg(raw)


def _decode_with_ffmpeg(raw: bytes) -> tuple[np.ndarray, int]:
    with tempfile.TemporaryDirectory(prefix="vc_decode_") as tmp:
        source = Path(tmp) / "input.bin"
        target = Path(tmp) / "output.wav"
        source.write_bytes(raw)
        result = subprocess.run(
            [
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-i", str(source),
                "-ac", "1", "-ar", str(TARGET_SR), "-c:a", "pcm_s16le",
                str(target),
            ],
            capture_output=True,
        )
        if result.returncode != 0 or not target.exists():
            detail = result.stderr.decode("utf-8", "replace").strip().splitlines()
            raise ValueError(
                "Could not decode the audio file: "
                + (detail[-1] if detail else "unknown ffmpeg error")
            )
        data, sample_rate = sf.read(str(target), dtype="float32", always_2d=True)
        return data.mean(axis=1).astype(np.float32), int(sample_rate)


def _resample(samples: np.ndarray, source_sr: int, target_sr: int = TARGET_SR) -> np.ndarray:
    if source_sr == target_sr:
        return samples
    divisor = math.gcd(int(source_sr), int(target_sr))
    return resample_poly(samples, target_sr // divisor, source_sr // divisor).astype(np.float32)


def _trim_silence(samples: np.ndarray, sr: int, rel_threshold: float = 0.02, pad_ms: int = 120) -> np.ndarray:
    frame = max(1, int(0.02 * sr))  # 20 ms analysis frames
    count = len(samples) // frame
    if count == 0:
        return samples
    rms = np.sqrt(np.mean(samples[: count * frame].reshape(count, frame) ** 2, axis=1))
    loudest = float(rms.max())
    if loudest <= 1e-6:
        return samples
    voiced = np.flatnonzero(rms > loudest * rel_threshold)
    if voiced.size == 0:
        return samples
    pad = int(pad_ms / 1000 * sr)
    start = max(0, int(voiced[0]) * frame - pad)
    end = min(len(samples), (int(voiced[-1]) + 1) * frame + pad)
    return samples[start:end]


def prepare_reference(
    raw: bytes, *, min_seconds: float, max_seconds: float
) -> tuple[np.ndarray, int, AudioReport]:
    """Turn an upload into a clean 24 kHz mono reference clip + quality report."""
    samples, sample_rate = decode_audio(raw)
    if samples.size == 0:
        raise ValueError("The recording is empty.")

    samples = _resample(samples, sample_rate, TARGET_SR)
    sample_rate = TARGET_SR
    samples = _trim_silence(samples, sample_rate)

    overall_rms = float(np.sqrt(np.mean(samples**2)))
    if overall_rms < 1e-3:
        raise ValueError("The recording is almost silent — please check your microphone.")

    # XTTS-v2 only conditions on a short reference; keep the beginning.
    max_samples = int(max_seconds * sample_rate)
    if len(samples) > max_samples:
        samples = samples[:max_samples]

    duration = len(samples) / sample_rate
    if duration < min_seconds:
        raise ValueError(
            f"Recording is too short ({duration:.1f}s). "
            "Please read at least two full sentences."
        )

    peak = float(np.max(np.abs(samples)))
    rms = float(np.sqrt(np.mean(samples**2)))
    clipped_pct = float(np.mean(np.abs(samples) > 0.985) * 100)

    frame = max(1, int(0.02 * sample_rate))
    frames = len(samples) // frame
    frame_rms = np.sqrt(np.mean(samples[: frames * frame].reshape(frames, frame) ** 2, axis=1))
    silence_pct = float(np.mean(frame_rms < max(rms * 0.08, 2e-3)) * 100)

    warnings: list[str] = []
    if rms < 0.012:
        warnings.append("The recording is quiet — move closer to the microphone.")
    if clipped_pct > 0.5:
        warnings.append("Some peaks are clipped — lower your input volume.")
    if silence_pct > 45:
        warnings.append("Lots of silence — read continuously at a steady pace.")
    if duration >= max_seconds:
        warnings.append(f"Using the first {max_seconds:.0f} seconds of the recording.")
    if duration < 10:
        warnings.append("Short reference — ten seconds or more clones noticeably better.")

    # Normalise to -1 dBFS so quiet phone recordings still clone well.
    if peak > 1e-6:
        samples = samples * (10 ** (-1.0 / 20.0) / peak)
    samples = np.clip(samples, -1.0, 1.0).astype(np.float32)

    report = AudioReport(
        duration=round(duration, 2),
        sample_rate=sample_rate,
        peak_db=round(_db(peak), 1),
        mean_db=round(_db(rms), 1),
        clipped_pct=round(clipped_pct, 2),
        silence_pct=round(silence_pct, 1),
        warnings=warnings,
    )
    return samples, sample_rate, report


def normalize_loudness(
    samples: np.ndarray, target_dbfs: float = -16.0, ceiling: float = 0.97
) -> np.ndarray:
    """Bring quiet speech up to a consistent, comfortable playback level.

    Peak normalisation alone leaves quiet recordings quiet; matching RMS
    loudness makes cloned speech sit at the same level as normal playback.
    """
    if samples.size == 0:
        return samples
    rms = float(np.sqrt(np.mean(samples**2)))
    if rms < 1e-6:
        return samples
    gain = (10 ** (target_dbfs / 20.0)) / rms
    peak = float(np.max(np.abs(samples)))
    if peak > 1e-6:
        gain = min(gain, ceiling / peak)
    gain = float(np.clip(gain, 0.5, 8.0))
    return np.clip(samples * gain, -1.0, 1.0).astype(np.float32)


def save_wav(path: Path, samples: np.ndarray, sample_rate: int = TARGET_SR) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(path), np.asarray(samples, dtype=np.float32), sample_rate, subtype="PCM_16")


def load_for_asr(path: Path) -> np.ndarray:
    """Decode any file to mono float32 at 16 kHz for Whisper.

    faster-whisper can take a file path, but that routes through PyAV, whose
    container API changes between releases. We own the decode path instead —
    it is the same code that prepares reference audio, so it is well tested.
    """
    samples, sample_rate = decode_audio(Path(path).read_bytes())
    samples = _resample(samples, sample_rate, ASR_SR)
    peak = float(np.max(np.abs(samples))) if samples.size else 0.0
    if peak > 1e-6:
        samples = samples * (0.8 / peak)  # lift quiet questions for the model
    return np.clip(samples, -1.0, 1.0).astype(np.float32)
