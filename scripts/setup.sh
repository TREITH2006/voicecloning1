#!/usr/bin/env bash
# One-time setup: system checks, virtualenv and Python packages.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "▸ VoiceClone setup"

command -v python3 >/dev/null || {
  echo "✗ Python 3 is missing. Install it: sudo apt install -y python3 python3-venv"
  exit 1
}
command -v ffmpeg >/dev/null || echo "⚠ ffmpeg is missing — install it: sudo apt install -y ffmpeg"

if [ ! -d .venv ]; then
  echo "▸ Creating .venv with $(python3 --version)"
  python3 -m venv .venv
fi

# shellcheck disable=SC1091
. .venv/bin/activate
python -m pip install --upgrade pip >/dev/null

echo "▸ Installing CPU PyTorch (~1 GB, one time)…"
pip install torch torchaudio torchcodec --index-url https://download.pytorch.org/whl/cpu

echo "▸ Installing the rest of the requirements…"
pip install -r requirements.txt

echo ""
echo "✓ Environment ready."
echo "  Start the app:  ./run.sh"
echo "  Then open:      http://127.0.0.1:8010"
