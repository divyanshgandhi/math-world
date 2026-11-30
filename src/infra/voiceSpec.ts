/** The one voice spec (voice/spec.json): which model, which blended voice file, the speed, and the version. */
import spec from "../../voice/spec.json";

export interface VoiceSpec {
  version: string;
  model: { file: string; sha256: string; bytes: number };
  voiceFile: { file: string; sha256: string; bytes: number; shape: number[] };
  speed: number;
  sampleRate: number;
  lexiconSha256: string;
  wholeLineMaxWords: number;
  sentenceGapMs: number;
  edgePadMs: number;
}

export const VOICE_SPEC = spec as unknown as VoiceSpec;
