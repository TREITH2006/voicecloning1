"""Verify the Sarvam Indian-voice pipeline against a running server.

Usage:  python scripts/test_sarvam.py [--base http://127.0.0.1:8010]

Checks: clone (local + Sarvam profile) → Hindi answer → Indian English text,
printing time-to-first-audio for each.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import httpx

BASE_DIR = Path(__file__).resolve().parent.parent


def wait_ready(client: httpx.Client, timeout: float = 300) -> dict:
    started = time.time()
    while time.time() - started < timeout:
        try:
            status = client.get("/api/status", timeout=10).json()
        except (httpx.ConnectError, httpx.ReadTimeout):
            time.sleep(2)
            continue
        speech = status.get("speech") or {}
        needed = ["llm", "asr"]
        if not (speech.get("sarvam") or {}).get("enabled"):
            needed.append("tts")
        if all(status[k]["status"] == "ready" for k in needed):
            return status
        time.sleep(3)
    raise TimeoutError("models never became ready")


def stream(client: httpx.Client, payload: dict) -> dict:
    started = time.time()
    first_audio = None
    events = 0
    audios = []
    with client.stream("POST", "/api/generate", json=payload, timeout=600) as response:
        if response.status_code != 200:
            raise RuntimeError(f"{response.status_code}: {response.read()[:300]!r}")
        for line in response.iter_lines():
            if not line.strip():
                continue
            event = json.loads(line)
            events += 1
            if event["type"] == "audio":
                if first_audio is None:
                    first_audio = time.time() - started
                audios.append(event)
            elif event["type"] == "error":
                print(f"  ! {event['message']}")
    return {"first_audio": first_audio, "total": time.time() - started, "events": events, "audios": audios}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:8010")
    parser.add_argument("--ref", default=str(BASE_DIR / "models" / "test_ref.wav"))
    args = parser.parse_args()

    client = httpx.Client(base_url=args.base, timeout=600)
    print("[1/3] waiting for models")
    status = wait_ready(client)
    sarvam = status["speech"]["sarvam"]
    print(f"  sarvam enabled={sarvam['enabled']} model={sarvam['model']}")

    print("[2/3] cloning a voice")
    with open(args.ref, "rb") as handle:
        response = client.post("/api/clone", files={"file": ("voice.wav", handle, "audio/wav")})
    response.raise_for_status()
    clone = response.json()
    engines = clone.get("engines", {})
    print(f"  local voice={clone['voice_id']} ({clone['duration']}s)")
    print(f"  sarvam={json.dumps(engines.get('sarvam'))}")
    if not (engines.get("sarvam") or {}).get("available"):
        raise SystemExit("Sarvam voice was not created — cannot test Indian speech")

    print("[3/3] Hindi answer (auto-translated, cloned voice)")
    result = stream(
        client,
        {
            "voice_id": clone["voice_id"],
            "question": "Why is the sky blue? Answer in two sentences.",
            "engine": "sarvam",
            "language": "hi-IN",
        },
    )
    print(f"  first audio {result['first_audio'] or -1:.1f}s · total {result['total']:.1f}s · chunks {len(result['audios'])}")
    for audio in result["audios"]:
        print(f"  - {audio['url']} ({audio['duration']}s) :: {audio.get('spoken_text', '')[:70]}")

    print("[4/3] Indian English text-to-speech")
    result = stream(
        client,
        {
            "voice_id": clone["voice_id"],
            "text": "This is my cloned voice speaking Indian English, not American.",
            "engine": "sarvam",
            "language": "en-IN",
        },
    )
    print(f"  first audio {result['first_audio'] or -1:.1f}s · total {result['total']:.1f}s · chunks {len(result['audios'])}")
    for audio in result["audios"]:
        print(f"  - {audio['url']} ({audio['duration']}s)")

    print("\nSARVAM PIPELINE OK")


if __name__ == "__main__":
    main()
