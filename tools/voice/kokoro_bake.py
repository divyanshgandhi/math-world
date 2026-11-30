#!/usr/bin/env python3
"""
Kokoro-82M sidecar for the voice bake (and, later, a local live voice server).

Reads one JSON object per line on stdin:   {"key": "...", "text": "<already normalised spoken text>", "out": "/path/clip.mp3"}
Writes one JSON object per line on stdout: {"key": "...", "ok": true, "ms": 2340, "words": [["Careful!", 60, 520], ...]}
                                           or {"key": "...", "ok": false, "error": "..."}
The first line written is {"ready": true, ...voice settings}, once the model is loaded.

Audio is 24 kHz mono, encoded to a 48 kbps mp3 with ffmpeg. Word times come from the model itself (Kokoro predicts
a duration for every phoneme), so the captions follow what was actually spoken. Needs Apple silicon, mlx-audio,
misaki[en] and ffmpeg. See docs/VOICE.md.

Env: KOKORO_VOICE (default "af_heart,af_heart,af_kore": styles averaged, heart 2 : kore 1),
     KOKORO_SPEED (default 0.95), KOKORO_MODEL (default mlx-community/Kokoro-82M-bf16), FFMPEG (default ffmpeg).
"""
import json
import os
import subprocess
import sys

import numpy as np

VOICE = os.environ.get("KOKORO_VOICE", "af_heart,af_heart,af_kore")
SPEED = float(os.environ.get("KOKORO_SPEED", "0.95"))
MODEL = os.environ.get("KOKORO_MODEL", "mlx-community/Kokoro-82M-bf16")
FFMPEG = os.environ.get("FFMPEG", "/opt/homebrew/bin/ffmpeg" if os.path.exists("/opt/homebrew/bin/ffmpeg") else "ffmpeg")
SR = 24000


def words_from_tokens(tokens, offset_s):
    """Group misaki tokens into space separated words ("multiply" + "!" -> "multiply!") with ms times."""
    words, cur, start, end = [], "", None, None
    for t in tokens:
        cur += t.text
        s, e = getattr(t, "start_ts", None), getattr(t, "end_ts", None)
        if s is not None and start is None:
            start = s
        if e is not None:
            end = e
        if t.whitespace:
            if cur.strip():
                words.append([cur.strip(), start, end])
            cur, start, end = "", None, None
    if cur.strip():
        words.append([cur.strip(), start, end])
    out, prev = [], 0
    for w, s, e in words:
        s = prev if s is None else int(round((s + offset_s) * 1000))
        e = s if e is None else int(round((e + offset_s) * 1000))
        s, e = max(s, prev), max(e, s)
        out.append([w, s, e])
        prev = s
    return out


def synth(pipe, text):
    chunks, words, offset = [], [], 0.0
    for r in pipe(text, voice=VOICE, speed=SPEED, split_pattern=None):
        if r.audio is None:
            continue
        a = np.array(r.audio).reshape(-1)
        if r.tokens:
            words += words_from_tokens(r.tokens, offset)
        chunks.append(a)
        offset += len(a) / SR
    if not chunks:
        raise RuntimeError("no audio")
    return np.concatenate(chunks), words


def encode(audio, out):
    pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
    p = subprocess.run(
        [FFMPEG, "-v", "error", "-y", "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", "-",
         "-codec:a", "libmp3lame", "-b:a", "48k", "-ac", "1", out],
        input=pcm, capture_output=True,
    )
    if p.returncode != 0:
        raise RuntimeError(p.stderr.decode()[:300])


def main():
    from mlx_audio.tts.utils import load_model

    model = load_model(MODEL)
    pipe = model._get_pipeline("a")
    pipe.voices = {}
    synth(pipe, "Warm up.")  # compile once, so the first real line is not slow
    print(json.dumps({"ready": True, "voice": VOICE, "speed": SPEED, "model": MODEL, "sampleRate": SR}), flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        key = None
        try:
            req = json.loads(line)
            key = req.get("key")
            audio, words = synth(pipe, req["text"])
            encode(audio, req["out"])
            ms = int(round(len(audio) / SR * 1000))
            print(json.dumps({"key": key, "ok": True, "ms": ms, "words": words}), flush=True)
        except Exception as e:  # keep serving; the caller decides what a failure means
            print(json.dumps({"key": key, "ok": False, "error": str(e)[:300]}), flush=True)


if __name__ == "__main__":
    main()
