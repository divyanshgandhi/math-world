"""
The spoken-text rules and the cache key, in plain Python (standard library only).

This is the Python twin of src/infra/spokenMath.ts and src/server/voiceKey.ts. They must agree on every line:
tests/voice-live.test.ts runs both over every line in public/voice/manifest.json and compares.
"""
import hashlib
import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]


def normalize_spoken_math(raw: str) -> str:
    """What a child hears for `raw`: symbols become words, a dash becomes a comma pause, a three part split a list."""
    s = re.sub(r"([0-9])\s*×\s*([0-9])", r"\1 times \2", raw)
    s = s.replace("×", " times ")
    s = re.sub(r"([0-9])\s*−\s*([0-9])", r"\1 minus \2", s)
    s = s.replace("−", " minus ")
    s = re.sub(r"([0-9])\s*\+\s*([0-9])", r"\1 plus \2", s)
    s = re.sub(r"\s*=\s*", " equals ", s)
    s = re.sub(r"\s*—\s*", ", ", s)
    # "100 and 30 and 2" is read as one number ("132") when run together, so a three part split becomes a list.
    s = re.sub(r"([0-9]+) and ([0-9]+) and ([0-9]+)", r"\1, \2, and \3", s)
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def cache_key(version: str, spoken: str) -> str:
    """sha256 of the spec version, a newline, and the normalised text. A new spec version changes every key."""
    return hashlib.sha256(f"{version}\n{spoken}".encode("utf-8")).hexdigest()


def load_spec(repo: Path = REPO) -> dict:
    return json.loads((repo / "voice" / "spec.json").read_text(encoding="utf-8"))


def load_lexicon(repo: Path = REPO) -> dict:
    return json.loads((repo / "voice" / "lexicon.json").read_text(encoding="utf-8")).get("words", {})


if __name__ == "__main__":
    # Line protocol for the parity test: one JSON string per stdin line in, one JSON object per line out.
    import sys

    version = load_spec()["version"]
    for line in sys.stdin:
        raw = json.loads(line)
        spoken = normalize_spoken_math(raw)
        print(json.dumps({"spoken": spoken, "key": cache_key(version, spoken)}, ensure_ascii=False))
