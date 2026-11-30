"""VoiceClone web server: static UI + JSON / NDJSON API."""

from __future__ import annotations

import logging
import shutil
import threading
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import config
from .asr import ASREngine
from .audio import prepare_reference, save_wav
from .generate import stream_turn
from .llm import LLMEngine
from .prompts import GREETING_TEXT, RECORDING_PROMPTS
from .sarvam import LANGUAGES, SarvamEngine
from .tts_engine import TTSEngine

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("voiceclone")

tts = TTSEngine()
llm = LLMEngine()
asr = ASREngine()
sarvam = SarvamEngine()

# local voice id -> Sarvam voice id (session only, cleared with the audio)
SARVAM_VOICES: dict[str, str] = {}


def _warm_up() -> None:
    """Load models in the background so the server answers immediately."""
    try:
        asr.load()
    except Exception:  # noqa: BLE001 - load() already records its own error
        log.exception("Warm-up failed for ASR")

    wants_sarvam = sarvam.enabled and config.DEFAULT_ENGINE == "sarvam"
    if not wants_sarvam:
        try:
            tts.load()
        except Exception:  # noqa: BLE001
            log.exception("Warm-up failed for XTTS")

    try:
        llm.load()
    except Exception:  # noqa: BLE001
        log.exception("Warm-up failed for LLM")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    _wipe_audio()
    threading.Thread(target=_warm_up, name="warmup", daemon=True).start()
    log.info("Server up. Models are loading in the background.")
    yield
    # Best-effort privacy cleanup: nothing survives the process.
    _wipe_audio()


def _wipe_audio() -> None:
    # Remove the cloud voice profiles created for this session as well.
    for sarvam_voice_id in list(SARVAM_VOICES.values()):
        sarvam.delete_voice(sarvam_voice_id)
    SARVAM_VOICES.clear()

    shutil.rmtree(config.TURNS_DIR, ignore_errors=True)
    config.TURNS_DIR.mkdir(parents=True, exist_ok=True)
    for stale in config.VOICES_DIR.glob("*.wav"):
        stale.unlink(missing_ok=True)


app = FastAPI(title="VoiceClone", version="1.0.0", lifespan=lifespan)


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------
def _voice_path(voice_id: str) -> Path:
    if not voice_id or not voice_id.isalnum():
        raise HTTPException(status_code=400, detail="Invalid voice id.")
    path = config.VOICES_DIR / f"{voice_id}.wav"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Voice not found — please record again.")
    return path


# --------------------------------------------------------------------------
# Routes
# --------------------------------------------------------------------------
@app.get("/api/status")
def api_status() -> dict:
    return {
        "tts": {"status": tts.status, "error": tts.error, "model": tts.model_label},
        "llm": {
            "status": llm.status,
            "error": llm.error,
            "backend": llm.backend,
            "model": llm.model_label,
        },
        "asr": {"status": asr.status, "error": asr.error, "model": asr.model_label},
        "speech": {
            "default_engine": config.DEFAULT_ENGINE,
            "default_language": config.SARVAM_LANGUAGE,
            "languages": LANGUAGES,
            "sarvam": {
                "enabled": sarvam.enabled,
                "status": sarvam.status,
                "error": sarvam.error,
                "model": sarvam.model_label,
            },
        },
        "limits": {
            "min_seconds": config.MIN_REF_SECONDS,
            "max_seconds": config.MAX_REF_SECONDS,
            "max_upload_mb": config.MAX_UPLOAD_MB,
        },
    }


@app.get("/api/prompts")
def api_prompts() -> dict:
    return {"prompts": RECORDING_PROMPTS, "greeting": GREETING_TEXT}


@app.post("/api/clone")
def api_clone(file: UploadFile = File(...)) -> dict:
    # Sync endpoint: FastAPI runs it in a worker thread, so decoding and
    # resampling never block the event loop.
    raw = file.file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty upload.")
    if len(raw) > config.MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(
            status_code=413, detail=f"Audio is larger than {config.MAX_UPLOAD_MB} MB."
        )
    try:
        samples, sample_rate, report = prepare_reference(
            raw, min_seconds=config.MIN_REF_SECONDS, max_seconds=config.MAX_REF_SECONDS
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    voice_id = uuid.uuid4().hex[:12]
    path = config.VOICES_DIR / f"{voice_id}.wav"
    save_wav(path, samples, sample_rate)

    # Mirror the voice into Sarvam so it can speak Indian languages.
    sarvam_voice_id = None
    sarvam_error = None
    if sarvam.enabled:
        try:
            sarvam_voice_id = sarvam.create_voice(path)
            SARVAM_VOICES[voice_id] = sarvam_voice_id
            log.info("Sarvam voice created: %s -> %s", voice_id, sarvam_voice_id)
        except Exception as exc:  # noqa: BLE001 - XTTS still works
            sarvam_error = str(exc)
            log.warning("Sarvam voice creation failed: %s", exc)

    log.info("Voice %s created (%.1fs reference audio)", voice_id, report.duration)
    return {
        "voice_id": voice_id,
        "duration": report.duration,
        "sample_rate": sample_rate,
        "quality": report.to_dict(),
        "preview_url": f"/api/voice/{voice_id}",
        "engines": {
            "sarvam": {
                "available": bool(sarvam_voice_id),
                "voice_id": sarvam_voice_id,
                "error": sarvam_error,
            },
            "local": {"available": True},
        },
    }


@app.get("/api/voice/{voice_id}")
def api_voice(voice_id: str) -> FileResponse:
    return FileResponse(
        _voice_path(voice_id),
        media_type="audio/wav",
        headers={"Cache-Control": "no-store"},
    )


class ForgetRequest(BaseModel):
    voice_id: str


@app.post("/api/forget")
def api_forget(request: ForgetRequest) -> dict:
    sarvam_voice_id = SARVAM_VOICES.pop(request.voice_id, None)
    if sarvam_voice_id:
        sarvam.delete_voice(sarvam_voice_id)
    try:
        _voice_path(request.voice_id).unlink(missing_ok=True)
    except HTTPException:
        pass
    log.info("Voice %s deleted on request", request.voice_id)
    return {"ok": True}


@app.post("/api/transcribe")
def api_transcribe(file: UploadFile = File(...)) -> dict:
    raw = file.file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty upload.")
    suffix = Path(file.filename or "question.webm").suffix or ".webm"
    temp_path = config.TURNS_DIR / f"question_{uuid.uuid4().hex[:8]}{suffix}"
    temp_path.write_bytes(raw)
    try:
        if asr.status != "ready":
            asr.load()
        text = asr.transcribe(temp_path)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    finally:
        temp_path.unlink(missing_ok=True)
    if not text:
        raise HTTPException(
            status_code=422, detail="I could not hear a question — please try again."
        )
    return {"text": text}


class GenerateRequest(BaseModel):
    voice_id: str
    question: str | None = None
    text: str | None = None
    history: list[dict] = Field(default_factory=list)
    engine: str | None = None  # "sarvam" (Indian languages) | "local" (XTTS)
    language: str | None = None  # BCP-47 code for Sarvam speech


@app.post("/api/generate")
def api_generate(request: GenerateRequest) -> StreamingResponse:
    voice_path = _voice_path(request.voice_id)

    question = (request.question or "").strip() or None
    text = request.text.strip() if request.text is not None else None
    if text is not None and not text:
        raise HTTPException(status_code=400, detail="Text is empty.")
    if text is None and not question:
        raise HTTPException(status_code=400, detail="Provide a question or some text.")

    sarvam_voice_id = SARVAM_VOICES.get(request.voice_id)
    requested_engine = request.engine or config.DEFAULT_ENGINE
    use_sarvam = requested_engine == "sarvam" and bool(sarvam_voice_id)

    language = request.language or config.SARVAM_LANGUAGE
    if language not in LANGUAGES:
        language = "en-IN"

    return StreamingResponse(
        stream_turn(
            voice_path=voice_path,
            tts=tts,
            llm=llm,
            question=question,
            text=text,
            history=request.history,
            speech_engine="sarvam" if use_sarvam else "local",
            sarvam=sarvam if use_sarvam else None,
            sarvam_voice_id=sarvam_voice_id,
            language=language,
        ),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/api/audio/{turn_id}/{filename}")
def api_audio(turn_id: str, filename: str) -> FileResponse:
    if (
        not turn_id.isalnum()
        or not filename.endswith(".wav")
        or not filename[:-4].isdigit()
    ):
        raise HTTPException(status_code=400, detail="Invalid audio path.")
    path = config.TURNS_DIR / turn_id / filename
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Audio not found.")
    return FileResponse(
        path, media_type="audio/wav", headers={"Cache-Control": "no-store"}
    )


@app.get("/api/health")
def api_health() -> dict:
    return {
        "ok": True,
        "tts": tts.status,
        "llm": llm.status,
        "asr": asr.status,
    }


# --------------------------------------------------------------------------
# Frontend
# --------------------------------------------------------------------------
app.mount("/static", StaticFiles(directory=str(config.STATIC_DIR)), name="static")


@app.get("/")
def index() -> FileResponse:
    return FileResponse(config.STATIC_DIR / "index.html", media_type="text/html")
