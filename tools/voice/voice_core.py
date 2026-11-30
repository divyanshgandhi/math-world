"""
The Kokoro voice, once, for every runtime that speaks live: the Mac server (tools/voice/server.py) and the hosted
fallback (api/voice_py.py) both import this. Same spec (voice/spec.json), same word fixes (voice/lexicon.json), same
text rules (spoken.py), same model (q8 ONNX) and blended voice file, so a line sounds the same wherever it is made.

Streaming format (what both servers send, what src/infra/sound.ts reads). A body of frames, each
    1 byte kind | 4 bytes little-endian length | payload
  kind 1 = JSON, kind 2 = PCM (signed 16-bit little-endian, mono, spec.sampleRate),
  kind 3 = one chunk of audio as a complete, self-decodable MP3 file (mono, spec.sampleRate, 48 kbps CBR, about
           10 times smaller than PCM). The client decodes it with AudioContext.decodeAudioData. The MP3 has no
           gapless (Xing/LAME) header, so a browser may leave the encoder and decoder delay (MP3_DELAY_SAMPLES) at
           the front: the chunk JSON carries "samples" (the exact PCM length) and the client trims to it.
  A chunk's audio frame is kind 3 when the server has the encoder (lameenc), else kind 2; a reader must take both.
  MW_VOICE_CODEC=pcm forces kind 2.
  JSON frames: {"type":"start", key, sampleRate, chunks, estMs}
               {"type":"chunk", i, text, startMs, ms, samples, genMs, words:[[word, startMs, endMs], ...]}
                   then one audio frame (kind 3, or kind 2)
               {"type":"end", ms}
  Times are in the line's own timeline, so the caption can follow them. Word times are estimated inside a chunk
  from the phoneme count of each word (the q8 model gives no per-phoneme durations).

Lines of at most spec.wholeLineMaxWords words are rendered whole (one chunk): cutting
"Too small! You need 58 more." at the "!" changes the rhythm. Longer lines go one sentence at a time. Silence at both
ends of every chunk is trimmed and a fixed gap (spec.sentenceGapMs) is put between sentences.
"""
import contextlib
import hashlib
import itertools
import json
import os
import re
import struct
import tempfile
import threading
import time
from pathlib import Path

import numpy as np

from spoken import REPO, cache_key, load_lexicon, load_spec, normalize_spoken_math

KIND_JSON, KIND_PCM, KIND_MP3 = 1, 2, 3
MP3_KBPS = 48
MP3_DELAY_SAMPLES = 1105  # LAME encoder delay (576) + decoder delay (529): where the signal starts in a decoded file
MAX_CHARS = 300
PHONEME_MS = 56  # median ms of speech per phoneme over 20 recorded lines (only the up-front estimate uses it)
_PAUSE_WEIGHT = {",": 2, ";": 2, ":": 2, ".": 3, "!": 3, "?": 3}


def frame(kind: int, payload: bytes) -> bytes:
    return struct.pack("<BI", kind, len(payload)) + payload


def jframe(obj: dict) -> bytes:
    return frame(KIND_JSON, json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def models_dir() -> Path:
    """Where the model files live: MW_KOKORO_MODELS, else voice/models in the repo (hosted bundle), else the Mac's."""
    cands = [os.environ.get("MW_KOKORO_MODELS"), REPO / "voice" / "models", Path.home() / ".local/share/mw-kokoro/models"]
    spec = load_spec()
    for c in cands:
        if c and (Path(c) / spec["model"]["file"]).exists():
            return Path(c)
    raise FileNotFoundError(f"{spec['model']['file']} not found; see docs/VOICE.md")


def split_sentences(text: str) -> list[str]:
    return [p for p in re.split(r"(?<=[.!?])\s+", text.strip()) if p]


def trim_pcm(audio: np.ndarray, pad_samples: int, floor: float = 0.01) -> np.ndarray:
    """Drops the silence the model leaves at both ends, keeping a small pad so no word is clipped."""
    loud = np.flatnonzero(np.abs(audio) > floor)
    if loud.size == 0:
        return audio
    return audio[max(0, int(loud[0]) - pad_samples): min(len(audio), int(loud[-1]) + 1 + pad_samples)]


def to_pcm16(audio: np.ndarray) -> bytes:
    return (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()


try:
    import lameenc
except ImportError:  # no encoder here: chunks go out as PCM (kind 2), which every client still reads
    lameenc = None


def mp3_available() -> bool:
    return lameenc is not None and os.environ.get("MW_VOICE_CODEC", "mp3") != "pcm"


def encode_mp3(pcm: bytes, sample_rate: int) -> bytes:
    """One chunk of s16le mono PCM to a complete MP3 file (48 kbps CBR). A new encoder each time: no shared state."""
    enc = lameenc.Encoder()
    enc.set_bit_rate(MP3_KBPS)
    enc.set_in_sample_rate(sample_rate)
    enc.set_out_sample_rate(sample_rate)
    enc.set_channels(1)
    enc.set_quality(7)  # 2 is best, 7 is fastest; at 48 kbps speech the difference is inaudible and the time halves
    return bytes(enc.encode(pcm)) + bytes(enc.flush())


class Gate:
    """
    One generation at a time. It is held for one chunk, not one line, so a line a child is waiting for never waits
    behind more than the chunk being made, even if a long prefetch is in the middle of a lesson line. A low
    priority chunk (a prefetch) only starts when no foreground chunk is waiting.
    """

    def __init__(self):
        self._cv = threading.Condition()
        self._busy = False
        self._fg = 0

    def locked(self) -> bool:
        return self._busy

    @contextlib.contextmanager
    def hold(self, low: bool = False, timeout: float | None = None):
        with self._cv:
            if not low:
                self._fg += 1
            ok = self._cv.wait_for(lambda: not self._busy and (low is False or self._fg == 0), timeout)
            if not low:
                self._fg -= 1
            if not ok:
                raise TimeoutError("busy")
            self._busy = True
        try:
            yield
        finally:
            with self._cv:
                self._busy = False
                self._cv.notify_all()


class Voice:
    def __init__(self, models: Path | None = None, verify: bool = False, threads: int = 0):
        t0 = time.time()
        self.spec = load_spec()
        self.version = self.spec["version"]
        self.sr = int(self.spec["sampleRate"])
        self.speed = float(self.spec["speed"])
        self.models = Path(models) if models else models_dir()
        model_path = self.models / self.spec["model"]["file"]
        voice_path = self.models / self.spec["voiceFile"]["file"]
        if verify:
            for p, want in ((model_path, self.spec["model"]["sha256"]), (voice_path, self.spec["voiceFile"]["sha256"])):
                got = sha256_file(p)
                if got != want:
                    raise RuntimeError(f"{p.name} does not match voice/spec.json (sha256 {got[:12]} != {want[:12]})")
        t = time.time()
        import onnxruntime as rt
        from kokoro_onnx import Kokoro
        from misaki import en, espeak

        self.import_ms = round((time.time() - t) * 1000)
        shape = tuple(self.spec["voiceFile"]["shape"])
        self.blend = np.fromfile(voice_path, dtype=np.float32).reshape(shape)
        # kokoro-onnx wants a voices file it can np.load; ours is one voice, so make the small npz it expects.
        self._npz = Path(tempfile.mkdtemp(prefix="mw-voice-")) / "voices.npz"
        np.savez(self._npz, blend=self.blend)
        t = time.time()
        so = rt.SessionOptions()
        so.intra_op_num_threads = threads or int(os.environ.get("ORT_THREADS", "0") or 0)
        sess = rt.InferenceSession(str(model_path), so, providers=["CPUExecutionProvider"])
        sess._model_path = str(model_path)
        self.kokoro = Kokoro.from_session(sess, str(self._npz))
        self.session_ms = round((time.time() - t) * 1000)
        t = time.time()
        try:
            fallback = espeak.EspeakFallback(british=False)
        except Exception:  # unknown words then get no sounds rather than a crash
            fallback = None
        self.g2p = en.G2P(trf=False, british=False, fallback=fallback, unk="")
        self.apply_lexicon(load_lexicon())
        self.g2p_ms = round((time.time() - t) * 1000)
        t = time.time()
        self.render_phonemes(self.phonemize("Warm up.")[0])
        self.warm_ms = round((time.time() - t) * 1000)
        self.gate = Gate()
        self.boot_ms = round((time.time() - t0) * 1000)

    def apply_lexicon(self, words: dict) -> None:
        golds = self.g2p.lexicon.golds
        for word, phonemes in words.items():
            golds[word] = phonemes
            golds[word.lower()] = phonemes

    def phonemize(self, text: str):
        """(phoneme string, [(caption word, weight)]) for one sentence or whole line."""
        _, toks = self.g2p(text)
        out, words, cur, weight = [], [], "", 0
        for tk in toks:
            ph = "" if tk.phonemes is None else tk.phonemes.replace("ɾ", "T")  # the same flap fix the Mac bake uses
            out.append(ph + (" " if tk.whitespace else ""))
            cur += tk.text
            weight += sum(_PAUSE_WEIGHT.get(c, 1) for c in ph)
            if tk.whitespace:
                if cur.strip():
                    words.append((cur.strip(), max(1, weight)))
                cur, weight = "", 0
        if cur.strip():
            words.append((cur.strip(), max(1, weight)))
        return "".join(out).strip(), words

    def render_phonemes(self, phonemes: str) -> np.ndarray:
        audio, _ = self.kokoro.create(phonemes, self.blend, speed=self.speed, is_phonemes=True, trim=False)
        return audio

    def plan(self, spoken: str) -> list[str]:
        if len(spoken.split()) <= int(self.spec["wholeLineMaxWords"]):
            return [spoken]
        return split_sentences(spoken) or [spoken]

    def estimate_ms(self, spoken: str, low: bool = False, wait_s: float | None = None) -> int:
        with self.gate.hold(low, wait_s):
            return int(sum(len(self.phonemize(s)[0]) for s in self.plan(spoken)) * PHONEME_MS)

    def chunks(self, spoken: str, low: bool = False, wait_s: float | None = None):
        """Yields (chunk json, pcm bytes) one at a time, so the first sound can leave before the rest is made."""
        pad = int(self.spec["edgePadMs"] * self.sr / 1000)
        gap = int(self.spec["sentenceGapMs"])
        at_ms = 0
        for i, sentence in enumerate(self.plan(spoken)):
            with self.gate.hold(low, wait_s):  # phonemizing is inside too: misaki and spaCy are not thread safe
                t = time.time()
                ph, words = self.phonemize(sentence)
                audio = trim_pcm(self.render_phonemes(ph), pad)
                gen_ms = round((time.time() - t) * 1000)
            lead = gap if i else 0
            pcm = b"\x00\x00" * int(lead * self.sr / 1000) + to_pcm16(audio)
            ms = round(len(pcm) / 2 / self.sr * 1000)
            speech_ms = ms - lead
            total_w = sum(w for _, w in words) or 1
            timed, cursor = [], float(lead)
            for word, w in words:
                end = cursor + speech_ms * w / total_w
                timed.append([word, round(cursor), round(end)])
                cursor = end
            yield {"type": "chunk", "i": i, "text": sentence, "startMs": at_ms, "ms": ms, "samples": len(pcm) // 2,
                   "genMs": gen_ms,
                   "words": [[w, at_ms + s, at_ms + e] for w, s, e in timed]}, pcm
            at_ms += ms

    def stream(self, spoken: str, low: bool = False, wait_s: float | None = None):
        """Returns (header dict, iterator of bytes). The first chunk is made before returning, so errors surface early.
        Raises TimeoutError if `wait_s` passes before its turn."""
        n = len(self.plan(spoken))
        est = self.estimate_ms(spoken, low, wait_s)
        gen = self.chunks(spoken, low, wait_s)
        head = next(gen)  # makes the first sound now
        key = cache_key(self.version, spoken)

        def body():
            yield jframe({"type": "start", "v": self.version, "key": key, "sampleRate": self.sr, "chunks": n,
                          "estMs": est})
            total = 0
            use_mp3 = mp3_available()
            for meta, pcm in itertools.chain([head], gen):  # one at a time: the rest is made while this is sent
                yield jframe(meta)
                yield frame(KIND_MP3, encode_mp3(pcm, self.sr)) if use_mp3 else frame(KIND_PCM, pcm)
                total = meta["startMs"] + meta["ms"]
            yield jframe({"type": "end", "ms": total})

        return {"key": key, "chunks": n}, body()


def prepare(text: str) -> str:
    """Raw caption text in, spoken text out. Raises ValueError on an empty or too long line."""
    spoken = normalize_spoken_math(text)
    if not spoken or len(text) > MAX_CHARS:
        raise ValueError("empty or too long")
    return spoken
