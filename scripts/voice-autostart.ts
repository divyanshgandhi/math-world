/**
 * Called by `bun run dev` (predev) and `bun run start:local`. Starts the Mac voice server in the background when the
 * voice venv exists, and says plainly when it does not. It never blocks the dev server and never fails the command.
 * The server is tools/voice/server.py (see docs/VOICE.md); stop it with `scripts/voice-mac.sh status` to look, then
 * `kill $(cat .data/voice-mac.pid)`.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const port = process.env.MAC_VOICE_PORT || "3560";
const venv = process.env.MW_VOICE_VENV || path.join(homedir(), ".local/share/mw-kokoro/.venv-onnx");
const models = process.env.MW_KOKORO_MODELS || path.join(homedir(), ".local/share/mw-kokoro/models");

async function healthy(): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(800) });
    return res.ok;
  } catch {
    return false;
  }
}

async function main() {
  if (process.env.VERCEL === "1" || process.env.MW_NO_MAC_VOICE === "1") return;
  if (await healthy()) {
    console.log(`[voice] Mac voice server already running on port ${port}.`);
    return;
  }
  if (!existsSync(path.join(venv, "bin", "python"))) {
    console.log(`[voice] Mac voice server NOT started: no Python venv at ${venv}.`);
    console.log("[voice] Lines with no recording will show as captions only. To enable it: scripts/voice-mac.sh install");
    return;
  }
  if (!existsSync(path.join(models, "model_quantized.onnx"))) {
    console.log(`[voice] Mac voice server NOT started: no model files in ${models} (see docs/VOICE.md).`);
    return;
  }
  mkdirSync(".data", { recursive: true });
  const log = openSync(path.join(".data", "voice-mac.log"), "a");
  const child = spawn(path.join("scripts", "voice-mac.sh"), ["start"], { detached: true, stdio: ["ignore", log, log], env: process.env });
  child.unref();
  if (child.pid) writeFileSync(path.join(".data", "voice-mac.pid"), String(child.pid));
  console.log(`[voice] Starting the Mac voice server on port ${port} (about 3 seconds). Log: .data/voice-mac.log`);
}

main().catch((e) => console.log(`[voice] could not start the Mac voice server: ${(e as Error).message}`));
