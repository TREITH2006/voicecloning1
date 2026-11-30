#!/usr/bin/env bash
# Downloads every model VoiceClone needs. Safe to re-run (skips existing files).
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

MODEL="${LLM_MODEL_FILE:-Qwen2.5-3B-Instruct-Q4_K_M.gguf}"
DEST="models/${MODEL}"
mkdir -p models

# --- 1. Local LLM (GGUF) -----------------------------------------------------
if [ -s "$DEST" ] && [ "$(stat -c%s "$DEST")" -gt 1000000000 ]; then
  echo "[llm] already present: $DEST"
else
  URLS=()
  [ -n "${LLM_MODEL_URL:-}" ] && URLS+=("$LLM_MODEL_URL")
  URLS+=(
    "https://huggingface.co/bartowski/Qwen2.5-3B-Instruct-GGUF/resolve/main/${MODEL}"
    "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf"
  )
  ok=0
  for url in "${URLS[@]}"; do
    echo "[llm] downloading $url"
    if curl -L --fail --retry 3 --retry-delay 2 --progress-bar -o "${DEST}.part" "$url"; then
      mv "${DEST}.part" "$DEST"
      ok=1
      break
    fi
    rm -f "${DEST}.part"
  done
  if [ "$ok" -ne 1 ]; then
    echo "[llm] ERROR: could not download the GGUF model." >&2
    echo "      Download it manually and place it at: $DEST" >&2
    exit 1
  fi
  echo "[llm] saved $DEST"
fi

# --- 2. XTTS-v2 voice-cloning weights ---------------------------------------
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

# --- 3. Speech-to-text -------------------------------------------------------
echo "[asr] checking faster-whisper ${WHISPER_MODEL:-base.en} ..."
python - <<'PY'
import os
from faster_whisper import WhisperModel
m = WhisperModel(os.environ.get("WHISPER_MODEL", "base.en"), device="cpu", compute_type="int8")
print("[asr] transcription model ready")
PY

echo "All models ready."
