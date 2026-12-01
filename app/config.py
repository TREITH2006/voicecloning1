"""Central configuration, loaded from environment variables or a .env file."""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
VOICES_DIR = DATA_DIR / "voices"
TURNS_DIR = DATA_DIR / "turns"
MODELS_DIR = BASE_DIR / "models"
STATIC_DIR = BASE_DIR / "static"
SCRIPTS_DIR = BASE_DIR / "scripts"

for _dir in (VOICES_DIR, TURNS_DIR, MODELS_DIR, SCRIPTS_DIR):
    _dir.mkdir(parents=True, exist_ok=True)

load_dotenv(BASE_DIR / ".env")

# Coqui's model downloader asks for ToS acceptance interactively unless this
# is set. Model weights live inside the project so the app stays self-contained.
os.environ.setdefault("COQUI_TOS_AGREED", "1")
os.environ.setdefault("TTS_HOME", str(MODELS_DIR / "tts"))

# --- Voice cloning (XTTS-v2) ------------------------------------------------
XTTS_MODEL = os.getenv("XTTS_MODEL", "tts_models/multilingual/multi-dataset/xtts_v2")
XTTS_LANGUAGE = os.getenv("XTTS_LANGUAGE", "en")
XTTS_SPEED = float(os.getenv("XTTS_SPEED", "1.0"))
TTS_SAMPLE_RATE = 24000  # XTTS-v2 native output rate

# XTTS-v2 conditions on ~6-30 s of clean speech. Longer references are cut.
MIN_REF_SECONDS = float(os.getenv("MIN_REF_SECONDS", "5"))
MAX_REF_SECONDS = float(os.getenv("MAX_REF_SECONDS", "30"))
MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "40"))

# Torch is greedy for cores; keeping it below the core count leaves room for
# the LLM, which runs concurrently while sentences are being spoken.
TTS_THREADS = int(os.getenv("TTS_THREADS", str(max(2, (os.cpu_count() or 4) * 2 // 3))))

# --- LLM (local GGUF, or Groq when an API key is configured) ----------------
LLM_MODEL_FILE = os.getenv("LLM_MODEL_FILE", "Qwen2.5-3B-Instruct-Q4_K_M.gguf")
LLM_MODEL_PATH = Path(os.getenv("LLM_MODEL_PATH", str(MODELS_DIR / LLM_MODEL_FILE)))
LLM_N_CTX = int(os.getenv("LLM_N_CTX", "4096"))
LLM_MAX_TOKENS = int(os.getenv("LLM_MAX_TOKENS", "350"))
LLM_TEMPERATURE = float(os.getenv("LLM_TEMPERATURE", "0.7"))
LLM_THREADS = int(os.getenv("LLM_THREADS", str(max(2, (os.cpu_count() or 4) // 2))))

GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GROQ_MODEL = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile")
GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"

# --- Velona gateway (optional third brain) ----------------------------------
# Non-streaming: one request returns the whole answer. Takes priority over
# Groq when VELONA_API_KEY is set.
VELONA_API_KEY = os.getenv("VELONA_API_KEY", "").strip()
VELONA_URL = os.getenv("VELONA_URL", "https://velona.in/gateway/v1/inference/run")
VELONA_MODEL = os.getenv("VELONA_MODEL", "deepseek/deepseek-v4.1-flash-1017")
VELONA_TIMEOUT = float(os.getenv("VELONA_TIMEOUT", "120"))

# --- Speech-to-text ---------------------------------------------------------
WHISPER_MODEL = os.getenv("WHISPER_MODEL", "base.en")
ASR_THREADS = int(os.getenv("ASR_THREADS", str(max(2, (os.cpu_count() or 4) // 3))))

# --- Sarvam AI: Indian-language voices + instant voice cloning --------------
# Optional. When a key is present, Sarvam becomes the default speech engine:
# the reference clip is cloned into a Sarvam voice and answers are spoken in
# the chosen Indian language. XTTS-v2 remains available as the offline engine.
SARVAM_API_KEY = os.getenv("SARVAM_API_KEY", "").strip()
SARVAM_ENABLED = bool(SARVAM_API_KEY) and os.getenv("SARVAM_ENABLED", "1") != "0"
SARVAM_BASE_URL = os.getenv("SARVAM_BASE_URL", "https://api.sarvam.ai")
SARVAM_MODEL = os.getenv("SARVAM_MODEL", "bulbul:v3")
SARVAM_LANGUAGE = os.getenv("SARVAM_LANGUAGE", "en-IN")
SARVAM_TRANSLATE_MODEL = os.getenv("SARVAM_TRANSLATE_MODEL", "mayura:v1")
SARVAM_TIMEOUT = float(os.getenv("SARVAM_TIMEOUT", "90"))
# Language of the recording the user reads (our prompts are English).
SARVAM_REFERENCE_LANGUAGE = os.getenv("SARVAM_REFERENCE_LANGUAGE", "en-IN")

DEFAULT_ENGINE = "sarvam" if SARVAM_ENABLED else "local"

# --- Personality ------------------------------------------------------------
SYSTEM_PROMPT = (
    "You speak out loud. Reply in plain spoken English with no markdown, "
    "lists or emojis. Be warm and direct, two to three sentences (under 60 "
    "words) unless the user asks for detail. Never mention being an AI."
)

HISTORY_TURNS = 6
