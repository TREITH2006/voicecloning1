"""End-to-end API test against a running server.

Usage:
    python scripts/test_api.py [--base http://127.0.0.1:8000] [--question "..."]

Verifies: status → clone → transcribe → speak text → answer a question,
measuring time-to-first-token and time-to-first-audio.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import httpx

BASE_DIR = Path(__file__).resolve().parent.parent


def stream_events(client: httpx.Client, payload: dict) -> dict:
    """POST /api/generate and consume the NDJSON event stream."""
    started = time.time()
    first_delta = None
    first_audio = None
    text = ""
    events: list[dict] = []
    audio_urls: list[str] = []

    with client.stream("POST", "/api/generate", json=payload, timeout=900) as response:
        if response.status_code != 200:
            raise RuntimeError(f"generate failed: {response.status_code} {response.read()[:300]!r}")
        for line in response.iter_lines():
            line = line.strip()
            if not line:
                continue
            event = json.loads(line)
            events.append(event)
            kind = event.get("type")
            if kind == "delta":
                if first_delta is None:
                    first_delta = time.time() - started
                text += event.get("text", "")
            elif kind == "answer":
                text = event.get("text", text)
            elif kind == "audio":
                if first_audio is None:
                    first_audio = time.time() - started
                audio_urls.append(event["url"])
            elif kind == "error":
                print(f"  ! server error event: {event['message']}")
            elif kind == "done":
                break

    return {
        "text": text,
        "events": len(events),
        "audios": audio_urls,
        "first_delta": first_delta,
        "first_audio": first_audio,
        "total": time.time() - started,
    }


def wait_for_models(client: httpx.Client, timeout: float = 600) -> dict:
    started = time.time()
    while time.time() - started < timeout:
        try:
            status = client.get("/api/status", timeout=10).json()
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.ReadTimeout):
            print("  server not accepting connections yet…")
            time.sleep(3)
            continue
        states = {k: status[k]["status"] for k in ("tts", "llm", "asr")}
        if any(v in ("error", "missing") for v in states.values()):
            raise RuntimeError(f"model error: {json.dumps(status, indent=2)}")
        if all(v == "ready" for v in states.values()):
            print(f"  models ready after {time.time() - started:.0f}s: {states}")
            return status
        print(f"  waiting… {states}")
        time.sleep(5)
    raise TimeoutError("models did not become ready")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:8000")
    parser.add_argument("--question", default="Why is the sky blue? Keep it short.")
    parser.add_argument("--ref", default=str(BASE_DIR / "models" / "test_ref.wav"))
    args = parser.parse_args()

    ref = Path(args.ref)
    if not ref.exists():
        raise SystemExit(f"Missing reference audio {ref} — run scripts/part1_clone_test.py first.")

    client = httpx.Client(base_url=args.base, timeout=900)

    print("[1/5] waiting for models")
    status = wait_for_models(client)

    print("[2/5] cloning reference voice")
    t0 = time.time()
    with ref.open("rb") as handle:
        response = client.post(
            "/api/clone", files={"file": ("voice.wav", handle, "audio/wav")}
        )
    response.raise_for_status()
    clone = response.json()
    voice_id = clone["voice_id"]
    print(
        f"  voice={voice_id} duration={clone['duration']}s "
        f"quality={clone['quality']['mean_db']} dBFS mean "
        f"({time.time() - t0:.1f}s)"
    )
    for warning in clone["quality"].get("warnings", []):
        print(f"  warning: {warning}")

    print("[3/5] transcribing a spoken question")
    t0 = time.time()
    with ref.open("rb") as handle:
        response = client.post(
            "/api/transcribe", files={"file": ("question.webm", handle, "audio/webm")}
        )
    response.raise_for_status()
    print(f"  transcript: {response.json()['text']!r} ({time.time() - t0:.1f}s)")

    print("[4/5] speaking fixed text in the cloned voice")
    result = stream_events(
        client, {"voice_id": voice_id, "text": "Testing the cloned voice, one two three."}
    )
    print(
        f"  {result['events']} events, {len(result['audios'])} audio file(s), "
        f"first audio after {result['first_audio']:.1f}s"
    )
    for url in result["audios"]:
        audio = client.get(url)
        audio.raise_for_status()
        print(f"  {url} -> {len(audio.content) / 1024:.0f} KB wav")

    print("[5/5] asking the AI and speaking the answer")
    result = stream_events(client, {"voice_id": voice_id, "question": args.question})
    print(f"  answer: {result['text']!r}")
    print(
        f"  first token {result['first_delta'] or -1:.1f}s · "
        f"first audio {result['first_audio'] or -1:.1f}s · total {result['total']:.1f}s"
    )
    for url in result["audios"]:
        audio = client.get(url)
        audio.raise_for_status()
        print(f"  {url} -> {len(audio.content) / 1024:.0f} KB wav")

    print(f"\nALL TESTS PASSED · backend={status['llm']['backend']}")
    print(f"Open the UI at {args.base}")


if __name__ == "__main__":
    sys.exit(main())
