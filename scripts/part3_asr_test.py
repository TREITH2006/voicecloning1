"""Part 3 validation: transcribe a spoken sentence with faster-whisper.

Usage:  python scripts/part3_asr_test.py [audio-file]
Defaults to models/test_ref.wav produced by part1_clone_test.py.
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

import soundfile as sf

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE))

from app.asr import ASREngine  # noqa: E402


def main() -> None:
    audio = Path(sys.argv[1]) if len(sys.argv) > 1 else BASE / "models" / "test_ref.wav"
    if not audio.exists():
        raise SystemExit(f"Missing audio file: {audio}\nRun scripts/part1_clone_test.py first.")

    duration = len(sf.read(str(audio))[0]) / 24000

    asr = ASREngine()
    t0 = time.time()
    asr.load()
    print(f"load: {time.time() - t0:.1f}s  status={asr.status}", flush=True)
    if asr.status != "ready":
        raise SystemExit(f"ASR not ready: {asr.error}")

    t0 = time.time()
    text = asr.transcribe(audio)
    elapsed = time.time() - t0
    print(f"transcribed {duration:.1f}s of audio in {elapsed:.1f}s "
          f"(RTF {elapsed / max(duration, 0.01):.2f}x)", flush=True)
    print(f"TEXT: {text}", flush=True)
    print("PART 3 OK", flush=True)


if __name__ == "__main__":
    main()
