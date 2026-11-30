"""Answer generation.

Default: a local GGUF model (Qwen2.5-3B-Instruct) running on llama.cpp, fully
offline. If ``GROQ_API_KEY`` is set in the environment, the same interface
streams from Groq's OpenAI-compatible API instead — no other code changes.
"""

from __future__ import annotations

import json
import logging
import threading
from typing import Iterator

import httpx

from . import config

log = logging.getLogger(__name__)


class LLMEngine:
    """Thread-safe, lazily loaded text generator with a UI-friendly status."""

    def __init__(self) -> None:
        self._llama = None
        self._lock = threading.Lock()
        self.status = "idle"  # idle | loading | ready | missing | error
        self.error: str | None = None
        self.backend = "cloud" if config.GROQ_API_KEY else "local"
        self.model_label = (
            config.GROQ_MODEL if self.backend == "cloud" else config.LLM_MODEL_PATH.stem
        )

    # -- lifecycle ---------------------------------------------------------
    def load(self) -> None:
        if self.backend == "cloud":
            self.status = "ready"
            return
        with self._lock:
            if self.status in ("loading", "ready"):
                return
            self.status = "loading"
            path = config.LLM_MODEL_PATH
            if not path.exists() or path.stat().st_size < 100 * 1024 * 1024:
                self.status = "missing"
                self.error = (
                    f"Local language model not found at {path}. "
                    "Run: bash scripts/download_models.sh"
                )
                return
            try:
                from llama_cpp import Llama

                log.info("Loading local LLM %s (threads=%d)", path.name, config.LLM_THREADS)
                self._llama = Llama(
                    model_path=str(path),
                    n_ctx=config.LLM_N_CTX,
                    n_threads=config.LLM_THREADS,
                    n_batch=512,
                    verbose=False,
                )
                # Warm-up pass so the first real answer is not measurably slower.
                self._llama.create_chat_completion(
                    messages=[{"role": "user", "content": "hi"}], max_tokens=1
                )
                self.status = "ready"
                log.info("Local LLM ready")
            except Exception as exc:  # noqa: BLE001
                self.status = "error"
                self.error = str(exc)
                log.exception("Local LLM failed to load")

    # -- generation --------------------------------------------------------
    def stream(
        self,
        messages: list[dict],
        *,
        max_tokens: int | None = None,
        temperature: float | None = None,
    ) -> Iterator[str]:
        max_tokens = max_tokens or config.LLM_MAX_TOKENS
        temperature = config.LLM_TEMPERATURE if temperature is None else temperature
        if self.backend == "cloud":
            yield from self._stream_cloud(messages, max_tokens, temperature)
            return
        if self._llama is None:
            self.load()
        if self._llama is None:
            raise RuntimeError(self.error or "Local language model is not available")
        stream = self._llama.create_chat_completion(
            messages=messages,
            stream=True,
            max_tokens=max_tokens,
            temperature=temperature,
            top_p=0.9,
            repeat_penalty=1.1,
        )
        for chunk in stream:
            choices = chunk.get("choices") or []
            if not choices:
                continue
            token = (choices[0].get("delta") or {}).get("content")
            if token:
                yield token

    def _stream_cloud(
        self, messages: list[dict], max_tokens: int, temperature: float
    ) -> Iterator[str]:
        payload = {
            "model": config.GROQ_MODEL,
            "messages": messages,
            "stream": True,
            "max_tokens": max_tokens,
            "temperature": temperature,
        }
        headers = {
            "Authorization": f"Bearer {config.GROQ_API_KEY}",
            "Content-Type": "application/json",
        }
        timeout = httpx.Timeout(120.0, connect=15.0)
        with httpx.stream(
            "POST", config.GROQ_URL, json=payload, headers=headers, timeout=timeout
        ) as resp:
            if resp.status_code != 200:
                body = resp.read().decode("utf-8", "replace")[:400]
                raise RuntimeError(f"Cloud LLM error {resp.status_code}: {body}")
            for line in resp.iter_lines():
                if not line or not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                try:
                    obj = json.loads(data)
                    token = (obj["choices"][0].get("delta") or {}).get("content")
                except (KeyError, IndexError, json.JSONDecodeError):
                    continue
                if token:
                    yield token
