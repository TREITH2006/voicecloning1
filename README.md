# VoiceClone

**Record six sentences. Then talk to an AI that answers out loud in your own cloned voice — in Indian languages, with an offline voice option.**

A single-page web app that turns a short voice recording into a working voice clone, then uses it to speak AI-generated answers. No accounts, no GPU required.

Two speech engines, switchable per chat:

| Engine | What it is | Speed (CPU laptop) |
|---|---|---|
| **Indian** (Sarvam, cloud) | Instant voice cloning + all 11 Indian languages, authentic Indian accent | ~1 s per sentence |
| **Offline** (XTTS-v2) | Coqui XTTS-v2, 17 languages, no network at all | ~30–40 s per sentence |

Answers come from a cloud gateway (Velona or Groq). Speech can be Sarvam (cloud, Indian accents) or XTTS (fully offline on this machine).

**Project page:** https://treith2006.github.io/voicecloning1/ — a static overview (GitHub Pages cannot host the Python backend, so the app itself runs on your computer).

---

## How it works

```
 ┌────────────────────────── Browser (vanilla JS) ──────────────────────────┐
 │  1 · RECORD                2 · CLONE            3 · CHAT                 │
 │  teleprompter + meter  →   POST /api/clone  →   type or speak a question │
 │  MediaRecorder (opus)      quality report       plays the answer out loud│
 └────────────────────────────────▲──────────────────────────▲──────────────┘
                                  │ HTTP                     │ NDJSON stream
 ┌────────────────────────────────┴──────────────────────────┴──────────────┐
 │                          FastAPI server (local)                          │
 │                                                                          │
 │  faster-whisper ──► answer gateway (Velona/Groq) ──► sentence splitter     │
 │       (spoken              (writes the answer)            │             │
 │        question)                                          ▼             │
 │                                         ┌── Sarvam cloned voice ────┐   │
 │                                         │   Indian, ~1 s/sentence   │   │
 │           speech engine  ◄──────────────┤                           │   │
 │                                         └── XTTS-v2 offline ────────┘   │
 │                                               ~30 s/sentence (CPU)      │
 │                                                           │             │
 │            audio/<turn>/000.wav, 001.wav … ◄──────────────┘             │
 │            streamed back sentence by sentence, as they finish           │
 └──────────────────────────────────────────────────────────────────────────┘
```

When the Sarvam engine is selected, English answers from the gateway are first
translated into the chosen Indian language (Mayura), then spoken in the cloned
voice — so the user hears their own voice in Hindi, Tamil, Telugu and so on
instead of a neutral American English rendering.

The important trick: the answer is split into sentences as the LLM writes it, and **each sentence is synthesized and streamed back immediately**. The first spoken sentence arrives in seconds instead of waiting for the whole answer. On a CPU-only laptop that is the difference between "usable" and "why is nothing happening".

## Features

- **Zero-shot voice cloning** — a single 15–30 s recording is all it needs. No training, no per-user model files.
- **Indian accent + 11 Indian languages** — Sarvam Instant Voice Cloning speaks Hindi, Tamil, Telugu, Bengali, Gujarati, Kannada, Malayalam, Marathi, Punjabi, Odia and Indian English in the user's own voice. English answers are translated automatically (Mayura) before they are spoken.
- **Offline voice** — the XTTS engine clones and speaks entirely on this machine; only answers need a gateway key.
- **Talk or type** — ask by microphone (faster-whisper) or keyboard.
- **Voice call mode** — hands-free, continuous conversation: it detects when you stop talking, transcribes, answers out loud, and starts listening again until you press *End*. Silence detection adapts to the room noise.
- **3D voice orb & hero field** — a shader sphere on the cloning screen (with an orbiting particle ring) and in AI Voice Chat: it tilts toward the cursor and swells with the microphone level. The landing page adds a full-width 3D point field that ripples toward the cursor. three.js is vendored locally, with CSS fallbacks and a reduced-motion path.
- **Live audio visualiser** — while a sentence plays, its bubble shows a real-time equaliser and a pulsing avatar, so you can see the voice working.
- **Consistent loudness** — every generated sentence is loudness-normalised (−16 dBFS RMS, peak-limited) so cloned speech never comes out quiet.
- **Streamed sentences** — text streams in while audio is generated and queued for playback.
- **Per-sentence replay** — click any sentence chip to hear just that line again.
- **Speak your own text** — paste a paragraph and hear it read in the cloned voice.
- **Guided recording** — teleprompter, live level meter, countdown, quality checks (duration, level, clipping, silence) with actionable warnings.
- **Local voice option** — XTTS cloning and Whisper transcription run on this machine; answers use your gateway key.
- **Private by default** — voices are ephemeral: reference audio is held only in memory-backed temp files and wiped on restart.

## Open-source components

| Purpose | Project | License | Notes |
|---|---|---|---|
| Indian voice clone + TTS | [Sarvam AI](https://docs.sarvam.ai) — Instant Voice Cloning + Bulbul | Commercial API (beta) | Cross-lingual, 11 Indian languages, ~1 s per sentence |
| Offline voice clone + TTS | [coqui-ai-TTS](https://github.com/idiap/coqui-ai-TTS) → **XTTS-v2** | Coqui Public Model License (non-commercial) | Zero-shot cloning, 17 languages, ~1.8 GB |
| LLM (cloud) | Groq OpenAI-compatible API | — | Auto-enabled by `GROQ_API_KEY` |
| LLM (optional gateway) | [Velona](https://velona.in) (DeepSeek) | — | Non-streaming; enabled by `VELONA_API_KEY`, takes priority over Groq |
| Translation (Indic) | Sarvam Mayura | Commercial API | English → chosen Indian language |
| Speech-to-text | [faster-whisper](https://github.com/SYSTRAN/faster-whisper) | MIT | int8 on CPU, `base.en` by default |
| 3D voice orb | [three.js](https://github.com/mrdoob/three.js) | MIT | Vendored in `static/vendor`, cursor + audio reactive |
| Web server | [FastAPI](https://github.com/fastapi/fastapi) | MIT | NDJSON streaming |
| Frontend | vanilla HTML/CSS/JS | — | No build step |

> XTTS-v2 is licensed for non-commercial use. Sarvam is a paid API with free credits;
> the key lives only in `.env`.

## Requirements

- Linux / macOS (Windows via WSL2)
- **Python 3.12** (3.10–3.12 also work)
- **ffmpeg** (decodes browser recordings: `sudo apt install ffmpeg`)
- **8 GB RAM** with Sarvam (ASR only, ~1.5 GB); **12 GB** if you also use the offline XTTS engine
- ~5 GB free disk for the virtualenv and voice weights
- A microphone and a Chromium/Firefox browser
- **Required for answers:** a Velona or Groq API key (`VELONA_API_KEY` / `GROQ_API_KEY`)
- Optional: a **Sarvam API key** — Indian voices + instant cloning; without it the voice runs offline on XTTS
- Optional: NVIDIA GPU (CUDA) — would make the offline engine roughly 10× faster

## Quick start

```bash
./run.sh
```

First run creates the virtualenv, installs everything and starts the server; voice weights download on first use. Add an answer key to `.env` so chat can reply.

For Indian voices, put your Sarvam key in `.env` first (free key at [dashboard.sarvam.ai](https://dashboard.sarvam.ai)):

```bash
cp .env.example .env
# edit .env → SARVAM_API_KEY=sk_...
```

With a key set, Sarvam becomes the default speech engine, XTTS weights are **not** downloaded (saving 1.8 GB), and the server uses ~3 GB of RAM instead of ~7.4 GB. Without a key the app runs fully offline on XTTS.

The launcher prints the URL; it automatically picks the first free port from 8000 upwards, so another app on 8000 won't block it. Open the printed address (normally **http://127.0.0.1:8010** if 8000 is taken).

```bash
# force a specific port / host
PORT=8080 HOST=0.0.0.0 ./run.sh
```

### Manual setup

```bash
python3 -m venv .venv && source .venv/bin/activate

# CPU builds by design — do not install plain PyPI torch (it pulls ~2 GB of CUDA)
pip install torch torchaudio torchcodec --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt

bash scripts/download_models.sh
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## Run in VS Codium

Full step-by-step guide: **[docs/VSCODIUM.md](docs/VSCODIUM.md)**

Short version (Ubuntu / Linux Mint):

```bash
sudo apt install -y python3 python3-venv ffmpeg git
git clone https://github.com/TREITH2006/voicecloning1.git
cd voicecloning1
codium .
bash scripts/setup.sh      # creates .venv and installs everything
./run.sh                   # → http://127.0.0.1:8010
```

In the editor: `Ctrl+Shift+P` → **Tasks: Run Task** → **Run VoiceClone**
(the tasks live in `.vscode/tasks.json`). Interpreter: `./.venv/bin/python`.

## Using it

1. **Start** — the "Start · record your voice" button on the landing page.
2. **Record** — press *Start recording*, wait for the 3-2-1, then read the six sentences. *Next sentence* advances the teleprompter; press *Finish* after the last one. Aim for 20–30 seconds.
3. **Review** — listen back, check the quality chips, then *Use this voice*.
4. **Talk** — type a question, or tap the mic and speak. The AI's answer appears as text, and its sentences are spoken in your cloned voice as they finish generating.
5. **Pick accent & language** — the bar under the voice card switches between **Indian** and **Offline**, and chooses one of 11 Indian languages. With Hindi selected the answer is translated and the Hindi line is shown under the English text. Switching takes effect on the next sentence.
6. **AI Voice Chat** — tap *AI Voice Chat* in the voice bar for a hands-free conversation. A glass panel shows the state (*Listening / Transcribing / Speaking*), your last heard question and a timer; press *End chat* to hang up. It listens, notices when you stop speaking (~1.1 s of silence), transcribes, answers aloud, then listens again. Use the Indian accent — with the offline engine each turn takes ~50 s.
7. **Extras** — *read my text* speaks a pasted paragraph; *reference* plays your original recording; *new voice* deletes the clone (and the Sarvam voice profile).

A clone lives only for the current server session. To jump back into a chat with a voice you just created (useful for demos and for testing without a microphone), open:

```
http://127.0.0.1:8010/?voice=<voice_id>
```

The first answer of a session is slower (models warm up). Expect roughly 25 s for the first spoken sentence and then a steady pace.

## API

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/status` | Model states, backend (local/cloud), limits |
| `GET` | `/api/prompts` | Recording prompts + greeting text |
| `POST` | `/api/clone` | multipart `file` → `{voice_id, duration, quality, engines}` — `engines.sarvam.voice_id` is the cloud profile |
| `GET` | `/api/voice/{id}` | The normalized reference wav |
| `POST` | `/api/forget` | `{voice_id}` → delete the voice locally and on Sarvam |
| `POST` | `/api/transcribe` | multipart `file` → `{text}` |
| `POST` | `/api/generate` | `{voice_id, question?, text?, history?, engine?, language?}` → NDJSON stream |
| `GET` | `/api/audio/{turn}/{file}` | Generated sentence audio |

`engine` is `"sarvam"` (Indian, cloud) or `"local"` (XTTS, offline); `language` is any
Sarvam BCP-47 code (`hi-IN`, `ta-IN`, …). Both are optional and default from `.env`.

`/api/generate` events (one JSON object per line):

```json
{"type":"delta","text":"The sky "}
{"type":"answer","text":"The sky looks blue because…"}
{"type":"audio","index":0,"text":"The sky looks blue…","spoken_text":"आकाश नीला दिखता है…","engine":"sarvam","language":"hi-IN","url":"/api/audio/ab12/000.wav","duration":5.8}
{"type":"progress","stage":"voice","message":"Preparing the voice model…"}
{"type":"error","message":"…"}
{"type":"done","turn_id":"ab12","sentences":2}
```

## Configuration

Copy `.env.example` to `.env` and uncomment what you need.

| Variable | Default | Meaning |
|---|---|---|
| `SARVAM_API_KEY` | *(empty)* | Enables Sarvam voices + instant cloning; empty = XTTS voice only |
| `SARVAM_LANGUAGE` | `en-IN` | Default speech language (11 Indian codes) |
| `SARVAM_MODEL` | `bulbul:v3` | Sarvam TTS model for built-in voices |
| `SARVAM_REFERENCE_LANGUAGE` | `en-IN` | Language the user reads the prompts in |
| `SARVAM_TRANSLATE_MODEL` | `mayura:v1` | English → Indic translation |
| `GROQ_API_KEY` | *(empty)* | Groq answer key (used when `VELONA_API_KEY` is empty) |
| `VELONA_API_KEY` | *(empty)* | Velona gateway answer key (non-streaming), takes priority |
| `VELONA_MODEL` | `deepseek/deepseek-v4.1-flash-1017` | Model id on Velona |
| `VELONA_URL` | `https://velona.in/gateway/v1/inference/run` | Gateway endpoint |
| `GROQ_MODEL` | `llama-3.3-70b-versatile` | Cloud model id |
| `LLM_MAX_TOKENS` | `350` | Max answer length |
| `LLM_TEMPERATURE` | `0.7` | Sampling temperature |
| `TTS_THREADS` | `cpu*2//3` | torch threads for XTTS |
| `XTTS_LANGUAGE` | `en` | One of XTTS's 17 languages |
| `MIN_REF_SECONDS` / `MAX_REF_SECONDS` | `5` / `30` | Accepted reference length |
| `WHISPER_MODEL` | `base.en` | `tiny.en` … `small.en` for more accuracy |
| `MAX_UPLOAD_MB` | `40` | Upload size guard |

## Project structure

```
voice-clone/
├── run.sh                  # one-command launcher
├── requirements.txt
├── .env.example
├── app/
│   ├── main.py             # FastAPI routes + startup warm-up
│   ├── generate.py         # LLM → sentences → TTS → NDJSON orchestration
│   ├── tts_engine.py       # XTTS-v2 wrapper (load, synth, locks, normalisation)
│   ├── llm.py              # answer gateway: Velona (non-streaming) / Groq (streaming)
│   ├── asr.py              # faster-whisper wrapper
│   ├── sarvam.py           # Sarvam: Indian voices, cloning, translation
│   ├── audio.py            # decode (wav/ffmpeg), trim, resample, quality report
│   ├── streaming.py        # incremental sentence splitter + text cleaner
│   ├── prompts.py          # recording prompts and greeting
│   └── config.py           # env-driven settings
├── static/                 # index.html, style.css, app.js, orb3d.js
│   └── vendor/             # three.js + its MIT licence (offline, no CDN)
├── scripts/
│   ├── download_models.sh  # XTTS + Whisper voice weights
│   ├── part1_clone_test.py # clone engine check + speed measurement
│   ├── part2_llm_test.py   # answer gateway check (needs a key)
│   ├── part3_asr_test.py   # STT check
│   ├── test_sarvam.py      # Indian voice: clone → Hindi → Indian English
│   └── test_api.py         # end-to-end API test (server must be running)
├── docs/                   # static project page (GitHub Pages) + VS Codium guide
├── .vscode/                # tasks (setup / run) for VS Codium
├── .github/workflows/      # Pages deployment
├── models/                 # voice weights (git-ignored)
└── data/
    ├── voices/             # reference wavs — ephemeral
    └── turns/              # generated sentences — ephemeral
```

Voice weights: XTTS-v2 and faster-whisper download through
Hugging Face into `~/.cache/huggingface` (about 2 GB), so they are shared with any other HF tools
on the machine. Set `HF_HOME` to move that cache.

## Performance (measured)

Test machine: Intel i5-13420H (8 cores / 12 threads), 15 GB RAM, no GPU.

### Sarvam engine (cloud, default when a key is set)

| Step | Measured |
|---|---|
| Startup (ASR only; XTTS not loaded) | ~5 s |
| Server memory | ~1.5 GB RSS |
| Server memory | ~3 GB RSS |
| Clone: local save + Sarvam voice profile | ~2 s |
| Question → answer | gateway-dependent: Groq streams in ~1–2 s; Velona returns the whole answer in ~17–23 s |
| Plain sentence, Indian English | **1.0 s** |
| Question → English answer → Hindi translation → spoken | **8.6 s** to first audio |
| 16 s of Hindi speech | 16.2 s of audio, streamed as one chunk |

### XTTS engine (offline, CPU)

| Step | Measured |
|---|---|
| Startup until XTTS ready (warm cache) | ~25 s |
| Server memory with XTTS loaded | ~4 GB RSS |
| Clone a 14.9 s reference | instant (no training — cleanup + save only) |
| faster-whisper `base.en`, 15.4 s audio | 2.4 s (RTF 0.16×) |
| XTTS-v2 synthesis | RTF ≈ 5–10× realtime (3–4 s of speech ≈ 30–40 s) |
| **First spoken chunk after a question** | **~42 s** |
| Full two-clause answer, spoken | ~69 s |

Implications:

- **Sarvam feels instant** — speech is ~30× faster than the CPU XTTS path and frees ~4 GB of RAM.
- Text appears in a few seconds with either engine; XTTS audio starts around 40 s, Sarvam's in ~1–2 s.
- Sarvam's cloning is cross-lingual: record in Indian English, speak in Hindi/Tamil/Telugu.
- On a CUDA GPU, XTTS RTF drops below 0.5× and becomes real-time. Swap `.to("cpu")` for `.to("cuda")` and drop the PyTorch CPU index in `run.sh`.

## What has been verified

| Check | Result |
|---|---|
| `scripts/part1_clone_test.py` | XTTS loads, zero-shot clone of new text works |
| `scripts/part2_llm_test.py` | Answer gateway responds (needs `VELONA_API_KEY` or `GROQ_API_KEY`) |
| `scripts/part3_asr_test.py` | Whisper transcription is word-perfect, 6× faster than realtime |
| `scripts/test_api.py` | Full API flow: clone → transcribe → speak text → answer a question |
| Browser, landing + record screens | Rendered and interactive in Chromium |
| Browser, chat | Question answered, answer spoken, per-sentence replay works |
| Browser recording format | WebM/Opus uploads decode, clone and transcribe correctly |
| `scripts/test_sarvam.py` | Sarvam voice profile created, Hindi answer translated + spoken, Indian English speech |
| Sarvam audio round-trip | Sarvam STT transcribed the generated Hindi and English clips back word-perfect |
| Browser, engine controls | Sarvam/XTTS switch and the 11-language selector work; Hindi line appears under the English answer |
| Real microphone capture | **Needs a physical mic + permission** — the test browser had mic access blocked, so this last click is the one step to try yourself |

## Verification scripts

```bash
python scripts/part1_clone_test.py   # loads XTTS, clones a synthetic reference, prints RTF
python scripts/part2_llm_test.py     # tests the answer gateway (needs a key)
python scripts/part3_asr_test.py     # transcribes models/test_ref.wav
python scripts/test_api.py           # full API flow against a running server
python scripts/test_sarvam.py        # Indian voice: clone → Hindi answer → Indian English
```

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `AttributeError: 'NoneType' object has no attribute 'get_seq_length'` | transformers 5.x broke XTTS. `pip install "transformers<5"` |
| `OSError: libnvrtc.so.13` / torchcodec import error | PyPI torchcodec is the CUDA build. `pip install torchcodec --index-url https://download.pytorch.org/whl/cpu` |
| `Could not decode the audio` | ffmpeg missing — `sudo apt install ffmpeg` |
| Mic button does nothing | Microphone permission blocked, or the page isn't on `localhost`/HTTPS (getUserMedia requires a secure context) |
| "Assistant unavailable" pill | No answer key — set `VELONA_API_KEY` (or `GROQ_API_KEY`) in `.env` and restart |
| Very slow first answer | XTTS loads on first use (~25 s) when the offline voice is selected |
| Sarvam `401` | Missing/invalid key — check `SARVAM_API_KEY` in `.env` |
| Sarvam `403 TIER_LIMIT_REACHED` | Too many saved voices for the plan; the app deletes profiles on *new voice* / shutdown, or delete them in the Sarvam dashboard |
| Sarvam `429` | Rate limit — retry in a moment |
| Velona `401 INVALID_KEY` | Velona keys are short-lived — generate a fresh one, put it in `.env` and restart |
| Note says "Sarvam unavailable" | Voice profile creation failed; the chat automatically falls back to XTTS |
| Hindi text shown but English audio | Translation call failed (network/limits); the server log shows the reason |
| Voice call never reacts, or cuts me off | It needs ~0.3 s of speech to start and ~1.1 s of silence to stop; keep background noise down and speak at a normal level. The noise floor adapts only while the room is quiet |
| Voice call feels too slow | Each turn = transcribe + answer + speech. With Sarvam roughly 6–10 s; with XTTS ~50 s, so use Sarvam for calls |
| Port already in use | `PORT=8080 ./run.sh` (the launcher also auto-picks a free port) |
| Server disappears / stream drops mid-answer | Almost always RAM pressure. Run only one instance, close heavy apps; XTTS needs ~4 GB when loaded |
| Out of memory at startup | Free RAM; XTTS is the heaviest component — stay on the Sarvam voice if memory is tight |

## Privacy

- **Offline voice engine (XTTS):** cloning and speech synthesis happen on this machine.
- **Sarvam engine:** the reference clip is uploaded once to create a voice profile, and each spoken sentence (plus its translation) is sent to Sarvam for synthesis. Nothing else leaves the machine. The profile is deleted on *new voice*, on `/api/forget`, and at server shutdown.
- **Answer gateway (Velona or Groq):** the question and the last few chat turns are sent to produce the answer.
- Reference recordings and generated audio live in `data/` (git-ignored) and are **deleted on server shutdown and again at startup**.
- In **AI Voice Chat** the microphone stays open for the whole session; the panel is always visible while it does, and the track is released the moment you press *End chat*.
- `POST /api/forget` removes a voice immediately, locally and on Sarvam.
- No analytics, no cookies, no accounts.

## Limitations & next steps

- **CPU speed** is the main limit; a GPU makes this feel instant.
- **Cloning quality** depends on the recording: quiet room, natural pace, 20–30 s of speech.
- **English-first**: XTTS speaks 17 languages, but the UI, prompts and Whisper model are English.
- Possible extensions: streaming TTS output at chunk level instead of sentence level, a voice library with names, multilingual UI, Docker image, evaluation harness (speaker-embedding similarity), and swapping in an MIT-licensed cloning model for commercial use.

## Acknowledgements

Standing on the shoulders of: Coqui TTS (XTTS-v2), faster-whisper, FastAPI, three.js, and the OpenAI Whisper project.
