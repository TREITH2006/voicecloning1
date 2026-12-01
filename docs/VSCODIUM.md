# Run VoiceClone in VS Codium (Linux)

Everything below is copy‑paste. Total time: ~5 minutes (plus dependency download).

---

## 1 · Install the system packages

Ubuntu / Linux Mint:

```bash
sudo apt update
sudo apt install -y python3 python3-venv python3-pip ffmpeg git curl
```

Check:

```bash
python3 --version    # 3.10 – 3.12
ffmpeg -version      # any recent version
```

> `ffmpeg` is required to decode the browser's WebM recordings.

## 2 · Open the project in VS Codium

```bash
git clone https://github.com/TREITH2006/voicecloning1.git
cd voicecloning1
codium .
```

(If `codium` is not on PATH, open VS Codium → **File → Open Folder** → pick the folder.)

## 3 · Create the Python environment

**Easy way** — run the setup script:

```bash
bash scripts/setup.sh
```

**Manual equivalent:**

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install torch torchaudio torchcodec --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt
```

First install downloads ~1 GB (CPU PyTorch). CPU wheels are used on purpose —
the CUDA build is much larger and not needed.

## 4 · Select the interpreter (optional)

`Ctrl+Shift+P` → **Python: Select Interpreter** → `./.venv/bin/python`.

This needs the Python extension. VS Codium uses the Open VSX marketplace, where
the Microsoft Python extension may not be listed — the app runs fine from the
terminal without it.

## 5 · Run it

**With the built‑in task:** `Ctrl+Shift+P` → **Tasks: Run Task** → **Run VoiceClone**

**Or in the terminal:**

```bash
source .venv/bin/activate
./run.sh
```

Open **http://127.0.0.1:8010** in your browser.

The launcher picks the first free port from 8000 upwards and prints it.

## 6 · Keys (`.env`)

The repo ships a `.env` with the Sarvam voice key, so cloning and speech work
immediately. **Chat answers** additionally need one answer key:

```bash
# .env
GROQ_API_KEY=gsk_...          # free tier, streams answers in ~1-2 s
# or
VELONA_API_KEY=key_live_...   # Velona gateway (keys are short-lived)
```

Restart the server after editing `.env`.

## 7 · First-use downloads

| What | When | Size |
|---|---|---|
| Whisper `base.en` (speech-to-text) | on first voice question | ~150 MB |
| XTTS-v2 voice weights | only if you pick the **Offline** accent | ~1.8 GB |

The **Indian** accent (Sarvam) needs no local model at all.

## 8 · Troubleshooting

| Problem | Fix |
|---|---|
| `Could not decode the audio` | `sudo apt install ffmpeg` |
| Port busy | `PORT=8011 ./run.sh` |
| Mic button does nothing | Allow microphone access; use `localhost`/`127.0.0.1`, not a LAN IP over HTTP |
| `Assistant unavailable` | No answer key — set `GROQ_API_KEY` or `VELONA_API_KEY` |
| Torch install errors | You probably missed the CPU index: `--index-url https://download.pytorch.org/whl/cpu` |
| `python3-venv` missing | `sudo apt install python3-venv` |

## 9 · Stop

`Ctrl+C` in the terminal (or **Terminal → Kill**). Voices are deleted on shutdown.

---

### Quick reference

```bash
# one-time
bash scripts/setup.sh

# every time
./run.sh
# → http://127.0.0.1:8010
```
