#!/usr/bin/env bash
# Pre-downloads the voice models. Answers come from a cloud gateway, so no
# LLM weights are needed. Safe to re-run (skips existing files).
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -d .venv ]; then
  # shellcheck disable=SC1091
  . .venv/bin/activate
fi

# Local settings: a Sarvam key makes the XTTS pre-download unnecessary.
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

# --- 1. XTTS-v2 voice-cloning weights ---------------------------------------
if [ -n "${SARVAM_API_KEY:-}" ] && [ "${SARVAM_ENABLED:-1}" != "0" ]; then
  echo "[tts] Sarvam is configured — skipping the 1.8 GB XTTS download."
  echo "      The offline engine will fetch its weights the first time you pick it."
else
  echo "[tts] checking XTTS-v2 weights (~1.8 GB, cached in models/tts) ..."
  python - <<'PY'
import os
os.environ.setdefault("COQUI_TOS_AGREED", "1")
os.environ.setdefault("TTS_HOME", os.path.abspath("models/tts"))
from TTS.api import TTS
TTS("tts_models/multilingual/multi-dataset/xtts_v2")
print("[tts] XTTS-v2 ready")
PY
fi

# --- 2. Speech-to-text -------------------------------------------------------
echo "[asr] checking faster-whisper ${WHISPER_MODEL:-base.en} ..."
python - <<'PY'
import os
from faster_whisper import WhisperModel
m = WhisperModel(os.environ.get("WHISPER_MODEL", "base.en"), device="cpu", compute_type="int8")
print("[asr] transcription model ready")
PY

echo "Voice models ready. Answer keys are configured in .env (VELONA_API_KEY / GROQ_API_KEY)."
