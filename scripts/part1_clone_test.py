"""Part 1 validation: load XTTS-v2, create a reference voice, clone it, measure speed.

Usage:  python scripts/part1_clone_test.py
Outputs: models/test_ref.wav  (synthetic reference, a built-in XTTS speaker)
         models/test_clone.wav (the same voice speaking new text -> zero-shot cloning)
"""

from __future__ import annotations

import os
import time
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
os.environ.setdefault("COQUI_TOS_AGREED", "1")
os.environ.setdefault("TTS_HOME", str(BASE / "models" / "tts"))

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
import torch  # noqa: E402

torch.set_num_threads(max(2, (os.cpu_count() or 4) * 2 // 3))

from TTS.api import TTS  # noqa: E402

SPEAKER = "Ana Florence"  # built-in XTTS-v2 speaker used only to make a test reference

REF_TEXT = (
    "The quick brown fox jumps over the lazy dog as the evening sun sets behind the hills. "
    "I never thought a simple recording could sound so much like me, but here we are. "
    "Please remember to lock the door, water the plants, and call me when you reach home."
)

CLONE_TEXT = (
    "Hello! I am speaking with a cloned voice, and nobody trained a model on me. "
    "The system listened to a few seconds of audio and copied the tone."
)


def main() -> None:
    out_dir = BASE / "models"
    out_dir.mkdir(exist_ok=True)

    t0 = time.time()
    print("Loading XTTS-v2 (first run downloads ~1.8 GB) ...", flush=True)
    tts = TTS("tts_models/multilingual/multi-dataset/xtts_v2").to("cpu")
    print(f"  loaded in {time.time() - t0:.1f}s | speakers={len(tts.speakers)}", flush=True)

    # 1) Make a reference clip from a built-in speaker (stands in for a real user)
    t0 = time.time()
    ref = tts.tts(text=REF_TEXT, speaker=SPEAKER, language="en")
    ref = np.asarray(ref, dtype=np.float32).reshape(-1)
    ref_path = out_dir / "test_ref.wav"
    sf.write(ref_path, ref, 24000)
    print(f"  reference: {len(ref) / 24000:.1f}s audio in {time.time() - t0:.1f}s -> {ref_path}", flush=True)

    # 2) Zero-shot clone: speak new text using only that reference file
    t0 = time.time()
    clone = tts.tts(text=CLONE_TEXT, speaker_wav=str(ref_path), language="en")
    clone = np.asarray(clone, dtype=np.float32).reshape(-1)
    clone_path = out_dir / "test_clone.wav"
    sf.write(clone_path, clone, 24000)
    dur = len(clone) / 24000
    elapsed = time.time() - t0
    print(f"  cloned:  {dur:.1f}s audio in {elapsed:.1f}s  (RTF {elapsed / dur:.2f}x)", flush=True)
    print(f"  -> {clone_path}", flush=True)
    print("PART 1 OK", flush=True)


if __name__ == "__main__":
    main()
