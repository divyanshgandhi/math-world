"""
The hosted fallback voice: a Vercel Python function, the same Kokoro as the Mac server (tools/voice/voice_core.py).

The browser never calls this. /api/voice (the Next route) checks the cadet, the line and the rate limits, then
forwards here with `Authorization: Bearer $MAC_VOICE_TOKEN` (one shared voice token for the Mac server and this
function). With no token set every request is refused, so the function cannot be used as a free voice service.

The model and voice file are not in git. `scripts/voice-mac.sh bundle` copies them to voice/models/ before a deploy,
and vercel.json includes that folder in this function. The model loads once per instance (about 2.8 s on one vCPU,
measured on Vercel Hobby), so a cold instance is slow and a warm one answers in about 1 s.
"""
import hmac
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools" / "voice"))

from fastapi import FastAPI, Request  # noqa: E402
from fastapi.responses import JSONResponse, StreamingResponse  # noqa: E402

from voice_core import Voice, prepare  # noqa: E402

TOKEN = os.environ.get("MAC_VOICE_TOKEN", "")
app = FastAPI()
_voice = None
_error = None


def voice() -> Voice:
    global _voice, _error
    if _voice is None and _error is None:
        try:
            _voice = Voice(models=ROOT / "voice" / "models")
        except Exception as e:  # noqa: BLE001  (reported as 503 below; the Next route then shows captions)
            _error = f"{type(e).__name__}: {e}"[:200]
    if _voice is None:
        raise RuntimeError(_error)
    return _voice


try:
    voice()  # load at import, so the platform's cold start and ours overlap, and no request pays twice
except RuntimeError:
    pass  # a missing model is reported by every request as a 503


def allowed(req: Request) -> bool:
    given = req.headers.get("authorization", "")
    return bool(TOKEN) and given.startswith("Bearer ") and hmac.compare_digest(given[7:].encode(), TOKEN.encode())


@app.get("/api/voice_py")
def speak(request: Request, text: str = "", health: int = 0):
    if not allowed(request):
        return JSONResponse({"error": "token required"}, status_code=401, headers={"Cache-Control": "no-store"})
    try:
        v = voice()
    except RuntimeError as e:
        return JSONResponse({"error": "voice not loaded", "why": str(e)}, status_code=503, headers={"Cache-Control": "no-store"})
    if health:
        return JSONResponse({"ok": True, "version": v.version, "bootMs": v.boot_ms}, headers={"Cache-Control": "no-store"})
    try:
        spoken = prepare(text)
    except ValueError:
        return JSONResponse({"error": "bad text"}, status_code=400, headers={"Cache-Control": "no-store"})
    head, body = v.stream(spoken)  # the first sentence is made before the first byte
    return StreamingResponse(
        body,
        media_type="application/octet-stream",
        headers={"Cache-Control": "no-store", "X-Voice-Key": head["key"], "X-Voice-Chunks": str(head["chunks"])},
    )
