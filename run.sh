#!/usr/bin/env bash
# VoiceClone launcher. First run: creates the environment and downloads models.
# Later runs: just starts the server.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:$PATH"

PY_INDEX="https://download.pytorch.org/whl/cpu"
LLM_INDEX="https://abetlen.github.io/llama-cpp-python/whl/cpu"
HOST="${HOST:-127.0.0.1}"
MODEL_FILE="${LLM_MODEL_FILE:-Qwen2.5-3B-Instruct-Q4_K_M.gguf}"

# Pick the first free port at or above 8000, so a busy port never blocks startup.
find_free_port() {
  local port="${1:-8000}"
  while ss -ltn 2>/dev/null | grep -q ":${port} "; do
    port=$((port + 1))
  done
  echo "$port"
}

PORT="${PORT:-$(find_free_port 8000)}"

if [ ! -d .venv ]; then
  echo "▸ First run — creating the Python environment (a few minutes)…"
  if command -v uv >/dev/null 2>&1; then
    uv venv --python 3.12 .venv
    # shellcheck disable=SC1091
    . .venv/bin/activate
    uv pip install torch torchaudio torchcodec --index-url "$PY_INDEX"
    uv pip install -r requirements.txt --extra-index-url "$LLM_INDEX"
  else
    python3 -m venv .venv
    # shellcheck disable=SC1091
    . .venv/bin/activate
    python -m pip install --upgrade pip
    pip install torch torchaudio torchcodec --index-url "$PY_INDEX"
    pip install -r requirements.txt --extra-index-url "$LLM_INDEX"
  fi
else
  # shellcheck disable=SC1091
  . .venv/bin/activate
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "▸ Note: ffmpeg is not installed; browser recordings (webm/opus) need it."
  echo "  Debian/Ubuntu/Mint:  sudo apt install -y ffmpeg"
fi

if [ ! -s "models/${MODEL_FILE}" ]; then
  echo "▸ Downloading models (first run only, ~4 GB)…"
  bash scripts/download_models.sh
fi

echo ""
echo "▸ VoiceClone is starting"
echo "▸ Open:  http://${HOST}:${PORT}"
echo "▸ Models load in the background; the page shows when they are ready."
echo ""

exec python -m uvicorn app.main:app --host "$HOST" --port "$PORT"
