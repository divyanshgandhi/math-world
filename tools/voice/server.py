#!/usr/bin/env python3
"""
The Mac voice server: Kokoro-82M (q8 ONNX, kokoro-onnx + misaki), loaded once, served over HTTP.

    GET /health            {"ok": true, ...}
    GET /voice?text=...    the framed stream described in voice_core.py (16-bit 24 kHz PCM, word times)

Safety:
  - It listens on 127.0.0.1 only. A request is "local" only when it comes from the loopback address AND carries no
    proxy header (X-Forwarded-*, Forwarded, Tailscale-*). Tailscale Funnel and Serve connect from 127.0.0.1, so
    the loopback address alone proves nothing: a proxied request must carry the bearer token.
  - A request that is not local needs `Authorization: Bearer $MAC_VOICE_TOKEN`. With no token set, every
    non-local request is refused.
  - One generation at a time. Up to MAC_VOICE_QUEUE (default 3) more may wait up to 4 s; the rest get 429.

Env: MAC_VOICE_TOKEN, MAC_VOICE_PORT (default 3560), MAC_VOICE_HOST (default 127.0.0.1), MAC_VOICE_QUEUE,
     MW_KOKORO_MODELS (the folder with the model and voice file), ORT_THREADS.
"""
import hmac
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from voice_core import MAX_CHARS, Voice, prepare  # noqa: E402

TOKEN = os.environ.get("MAC_VOICE_TOKEN", "")
PORT = int(os.environ.get("MAC_VOICE_PORT", "3560"))
HOST = os.environ.get("MAC_VOICE_HOST", "127.0.0.1")
MAX_QUEUE = int(os.environ.get("MAC_VOICE_QUEUE", "3"))
QUEUE_WAIT_S = 4.0
PROXY_HEADERS = ("x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "forwarded", "x-real-ip", "via")

VOICE: Voice | None = None
WAITING = 0
WAIT_LOCK = threading.Lock()
STATS = {"requests": 0, "refused": 0, "rejectedBusy": 0}


def is_local(handler: BaseHTTPRequestHandler) -> bool:
    if handler.client_address[0] not in ("127.0.0.1", "::1"):
        return False
    names = [k.lower() for k in handler.headers.keys()]
    return not any(n in PROXY_HEADERS or n.startswith("tailscale-") for n in names)


def authorised(handler: BaseHTTPRequestHandler) -> bool:
    if is_local(handler):
        return True
    if not TOKEN:
        return False
    given = handler.headers.get("Authorization", "")
    return given.startswith("Bearer ") and hmac.compare_digest(given[7:].encode(), TOKEN.encode())


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "mw-voice"

    def log_message(self, fmt, *args):  # one short line per request, never the text (it is a child's practice)
        sys.stderr.write("[voice] %s %s\n" % (self.command, urlparse(self.path).path))

    def send_json(self, code: int, obj: dict, extra: dict | None = None):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        STATS["requests"] += 1
        url = urlparse(self.path)
        if not authorised(self):
            STATS["refused"] += 1
            return self.send_json(401, {"error": "token required"}, {"WWW-Authenticate": "Bearer"})
        if url.path == "/health":
            assert VOICE is not None
            return self.send_json(200, {"ok": True, "version": VOICE.version, "bootMs": VOICE.boot_ms,
                                        "busy": VOICE.gate.locked(), "waiting": WAITING, **STATS})
        if url.path != "/voice":
            return self.send_json(404, {"error": "not found"})
        q = parse_qs(url.query)
        text = (q.get("text") or [""])[0]
        try:
            spoken = prepare(text)
        except ValueError:
            return self.send_json(400, {"error": f"text must be 1 to {MAX_CHARS} characters"})
        # prio=low is a prefetch: nobody is waiting for it, so it never queues behind or in front of a real line.
        self.speak(spoken, low=(q.get("prio") or [""])[0] == "low")

    def speak(self, spoken: str, low: bool = False):
        global WAITING
        assert VOICE is not None
        with WAIT_LOCK:
            if (low and (VOICE.gate.locked() or WAITING > 0)) or WAITING >= MAX_QUEUE:
                STATS["rejectedBusy"] += 1
                return self.send_json(429, {"error": "busy"}, {"Retry-After": "1"})
            WAITING += 1
        sent = False
        try:
            t0 = time.time()
            try:
                head, body = VOICE.stream(spoken, low=low, wait_s=QUEUE_WAIT_S)  # the first sentence is made here
            finally:
                with WAIT_LOCK:
                    WAITING -= 1
            self.send_response(200)
            sent = True
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Transfer-Encoding", "chunked")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Voice-Key", head["key"])
            self.send_header("X-Voice-Chunks", str(head["chunks"]))
            self.send_header("X-Voice-First-Ms", str(round((time.time() - t0) * 1000)))
            self.end_headers()
            for piece in body:
                self.wfile.write(b"%x\r\n" % len(piece) + piece + b"\r\n")
                self.wfile.flush()
            self.wfile.write(b"0\r\n\r\n")
        except TimeoutError:
            STATS["rejectedBusy"] += 1
            if not sent:
                self.send_json(429, {"error": "busy"}, {"Retry-After": "1"})
            else:
                self.close_connection = True
        except (BrokenPipeError, ConnectionResetError):
            pass  # the child moved on: stop making the rest of the line
        except Exception as e:  # noqa: BLE001
            sys.stderr.write(f"[voice] failed: {type(e).__name__}\n")
            self.close_connection = True
            if not sent:
                try:
                    self.send_json(500, {"error": "voice failed"})
                except OSError:
                    pass


def main():
    global VOICE
    VOICE = Voice(verify=True)
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    srv.daemon_threads = True
    sys.stderr.write(f"[voice] ready on {HOST}:{PORT} (spec v{VOICE.version}, booted in {VOICE.boot_ms} ms, "
                     f"{'token set' if TOKEN else 'no token: local requests only'})\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
