#!/usr/bin/env bash
# The Mac voice server's helper. Usage:  scripts/voice-mac.sh install | start | bundle | status
# Models live outside git, in ~/.local/share/mw-kokoro/models (override: MW_KOKORO_MODELS).
# The venv is a sibling of the bake's: ~/.local/share/mw-kokoro/.venv-onnx (override: MW_VOICE_VENV).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASE="$HOME/.local/share/mw-kokoro"
VENV="${MW_VOICE_VENV:-$BASE/.venv-onnx}"
MODELS="${MW_KOKORO_MODELS:-$BASE/models}"
PORT="${MAC_VOICE_PORT:-3560}"

case "${1:-}" in
  install)
    command -v uv >/dev/null || { echo "uv is needed: https://docs.astral.sh/uv/"; exit 1; }
    uv venv "$VENV" --python 3.12
    VIRTUAL_ENV="$VENV" uv pip install -r "$ROOT/tools/voice/requirements.txt"
    echo "Venv ready: $VENV"
    echo "Models needed in $MODELS: $(node -e 'const s=require(process.argv[1]);console.log(s.model.file+" and "+s.voiceFile.file)' "$ROOT/voice/spec.json" 2>/dev/null || echo 'see voice/spec.json')"
    ;;
  start)
    [ -x "$VENV/bin/python" ] || { echo "No voice venv at $VENV. Run: scripts/voice-mac.sh install"; exit 1; }
    # A token from .env.local (never printed) so the server and the app agree.
    if [ -z "${MAC_VOICE_TOKEN:-}" ] && [ -f "$ROOT/.env.local" ]; then
      MAC_VOICE_TOKEN="$(grep -E '^MAC_VOICE_TOKEN=' "$ROOT/.env.local" | head -1 | cut -d= -f2- || true)"; export MAC_VOICE_TOKEN
    fi
    # misaki shells out to uv/pip unless the venv is first on PATH
    export VIRTUAL_ENV="$VENV" PATH="$VENV/bin:$PATH" MW_KOKORO_MODELS="$MODELS" MAC_VOICE_PORT="$PORT"
    exec python "$ROOT/tools/voice/server.py"
    ;;
  bundle)
    # Copies the two files the hosted fallback needs into voice/models (not committed), checking each sha256.
    mkdir -p "$ROOT/voice/models"
    for f in $(node -e 'const s=require(process.argv[1]);console.log(s.model.file,s.voiceFile.file)' "$ROOT/voice/spec.json"); do
      cp "$MODELS/$f" "$ROOT/voice/models/$f"
    done
    node -e '
      const s=require(process.argv[1]),c=require("crypto"),fs=require("fs"),p=process.argv[2];
      for (const [f,h] of [[s.model.file,s.model.sha256],[s.voiceFile.file,s.voiceFile.sha256]]) {
        const got=c.createHash("sha256").update(fs.readFileSync(p+"/"+f)).digest("hex");
        console.log((got===h?"ok   ":"BAD  ")+f); if (got!==h) process.exit(1);
      }' "$ROOT/voice/spec.json" "$ROOT/voice/models"
    ;;
  status)
    curl -fsS -m 2 "http://127.0.0.1:$PORT/health" && echo || { echo "not running on $PORT"; exit 1; }
    ;;
  *) echo "usage: $0 install | start | bundle | status"; exit 2 ;;
esac
