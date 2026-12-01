"""Part 2 validation: the configured answer gateway answers questions.

The local LLM has been removed, so this test needs a working VELONA_API_KEY
or GROQ_API_KEY in .env.

Usage:  python scripts/part2_llm_test.py
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE))

from app import config  # noqa: E402
from app.llm import LLMEngine  # noqa: E402


def main() -> None:
    llm = LLMEngine()
    print(f"backend={llm.backend} model={llm.model_label}", flush=True)
    t0 = time.time()
    llm.load()
    print(f"load: {time.time() - t0:.1f}s status={llm.status} error={llm.error}", flush=True)
    if llm.status != "ready":
        raise SystemExit("LLM not ready")

    questions = [
        "What is the capital of France, and what is it famous for?",
        "Why is the sky blue? Answer in two sentences.",
    ]
    for question in questions:
        messages = [
            {"role": "system", "content": config.SYSTEM_PROMPT},
            {"role": "user", "content": question},
        ]
        t0 = time.time()
        pieces: list[str] = []
        for token in llm.stream(messages):
            pieces.append(token)
        elapsed = time.time() - t0
        text = "".join(pieces).strip()
        print(f"\nQ: {question}\nA ({elapsed:.1f}s): {text}", flush=True)

    print("\nPART 2 OK", flush=True)


if __name__ == "__main__":
    main()
