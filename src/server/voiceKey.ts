import { createHash } from "node:crypto";
import { VOICE_SPEC } from "@/infra/voiceSpec";

/**
 * The cache key of a spoken line: sha256 of the spec version, a newline, and the normalised text. Changing the
 * voice, the speed or a word fix means a new spec version, so every key changes and old audio is never mixed in.
 * tools/voice/spoken.py computes the same key; tests/voice-live.test.ts checks they agree.
 */
export function voiceCacheKey(spoken: string, version: string = VOICE_SPEC.version): string {
  return createHash("sha256").update(`${version}\n${spoken}`, "utf8").digest("hex");
}
