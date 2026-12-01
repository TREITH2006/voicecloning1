"""Answer generation from a cloud gateway.

Two backends, same interface:

* **Velona** — ``VELONA_API_KEY``; one non-streaming request returns the whole
  answer (gateway: ``/gateway/v1/inference/run``).
* **Groq** — ``GROQ_API_KEY``; OpenAI-compatible streaming.

The local llama.cpp brain has been removed: the app expects network access for
answering, while voice synthesis can still run fully offline through XTTS.
"""

from __future__ import annotations

import json
import logging
from typing import Iterator

import httpx

from . import config

log = logging.getLogger(__name__)


class LLMEngine:
    """Cloud-only text generator with a UI-friendly status."""

    def __init__(self) -> None:
        self.status = "idle"  # idle | ready | missing | error
        self.error: str | None = None
        if config.VELONA_API_KEY:
            self.backend = "velona"
            self.model_label = config.VELONA_MODEL.rsplit("/", 1)[-1]
        elif config.GROQ_API_KEY:
            self.backend = "cloud"
            self.model_label = config.GROQ_MODEL
        else:
            self.backend = "none"
            self.model_label = "not configured"

    # -- lifecycle ---------------------------------------------------------
    def load(self) -> None:
        if self.backend == "none":
            self.status = "missing"
            self.error = (
                "No answer service configured. Add VELONA_API_KEY (or "
                "GROQ_API_KEY) to .env and restart."
            )
            log.warning(self.error)
            return
        self.status = "ready"
        log.info("Answer service ready: %s (%s)", self.backend, self.model_label)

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

        if self.backend == "velona":
            # Non-streaming endpoint: yield the whole answer as one chunk.
            yield self._run_velona(messages)
            return
        if self.backend == "cloud":
            yield from self._stream_cloud(messages, max_tokens, temperature)
            return
        raise RuntimeError(self.error or "No answer service configured")

    # -- Velona ------------------------------------------------------------
    def _run_velona(self, messages: list[dict]) -> str:
        turns = [
            {"role": m.get("role", "user"), "content": m.get("content", "")}
            for m in messages
            if m.get("role") in ("system", "user", "assistant") and m.get("content")
        ]
        headers = {
            "Authorization": f"Bearer {config.VELONA_API_KEY}",
            "Content-Type": "application/json",
        }
        timeout = httpx.Timeout(config.VELONA_TIMEOUT, connect=20.0)
        try:
            response = httpx.post(
                config.VELONA_URL,
                json={"model": config.VELONA_MODEL, "turns": turns},
                headers=headers,
                timeout=timeout,
            )
        except httpx.HTTPError as exc:
            raise RuntimeError(f"Velona request failed: {exc}") from exc
        if response.status_code != 200:
            raise RuntimeError(f"Velona error {response.status_code}: {response.text[:200]}")
        payload = response.json()
        if payload.get("status") == "error":
            message = (payload.get("error") or {}).get("message", "unknown error")
            raise RuntimeError(f"Velona: {message}")
        output = ((payload.get("data") or {}).get("output") or "").strip()
        if not output:
            raise RuntimeError("Velona returned an empty answer")
        return output

    # -- Groq (OpenAI-compatible streaming) --------------------------------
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
