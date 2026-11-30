/**
 * The shared types and Kokoro constants for the voice bake. scripts/bake-voice.ts (through src/server/kokoroSidecar.ts)
 * uses them to record every fixed line into public/voice, and the clip names depend on these settings.
 *
 * The voice is Kokoro-82M (Apache-2.0) running on this Mac through mlx-audio, via the Python sidecar
 * tools/voice/kokoro_bake.py (see docs/VOICE.md). Live lines are made by /api/voice, which forwards to a Kokoro server.
 */
import { normalizeSpokenMath } from "@/infra/spokenMath";

export interface WordTiming {
  word: string;
  startMs: number;
  endMs: number;
}

export interface SynthResult {
  audio: Buffer;
  mime: string;
  durationMs: number;
  words: WordTiming[];
  provider: string;
}

/** Kokoro-82M: a comma list is an average of style vectors, here af_heart twice and af_kore once (a warm, young teacher). */
export const KOKORO_VOICE = "af_heart,af_heart,af_kore";
export const KOKORO_SPEED = 0.95;
export const KOKORO_FORMAT_NAME = "audio-24khz-48kbitrate-mono-mp3";
export const KOKORO_PROVIDER = "kokoro-mlx";
export const KOKORO_DEFAULT_PYTHON_REL = ".local/share/mw-kokoro/.venv/bin/python";

export { normalizeSpokenMath };

export function estimateWordTimings(text: string, totalMs: number): WordTiming[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const weights = tokens.map((w) => Math.max(2, w.replace(/[^a-zA-Z0-9]/g, "").length));
  const sum = weights.reduce((a, b) => a + b, 0);
  let cursor = 60;
  const usable = Math.max(400, totalMs - 140);
  return tokens.map((word, idx) => {
    const dur = (weights[idx] / sum) * usable;
    const startMs = Math.round(cursor);
    cursor += dur;
    return { word, startMs, endMs: Math.round(cursor) };
  });
}
