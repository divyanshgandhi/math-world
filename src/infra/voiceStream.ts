/**
 * The pure parts of live voice on the client: reading the framed stream /api/voice sends, and deciding when a
 * line that is still arriving can start without a gap in the middle. No browser APIs here, so the tests run them
 * as they are. The stream format is written down in tools/voice/voice_core.py.
 */

export interface StreamStart {
  type: "start";
  v: string;
  key: string;
  sampleRate: number;
  chunks: number;
  estMs: number;
}

export interface StreamChunk {
  type: "chunk";
  i: number;
  text: string;
  startMs: number;
  ms: number;
  /** Exact length of the chunk's PCM in samples at the stream's sample rate (kind 3 chunks are trimmed to it). */
  samples?: number;
  genMs: number;
  /** [word, startMs, endMs] in the line's own timeline */
  words: [string, number, number][];
}

export interface StreamEnd {
  type: "end";
  ms: number;
}

export type StreamEvent =
  | { kind: "start"; start: StreamStart }
  | { kind: "chunk"; chunk: StreamChunk; pcm: Int16Array }
  /** Kind 3: the chunk's audio as a complete MP3 file; the caller decodes it (AudioContext.decodeAudioData). */
  | { kind: "chunkMp3"; chunk: StreamChunk; mp3: Uint8Array }
  | { kind: "end"; end: StreamEnd };

/** Feed it bytes as they arrive; it returns the events completed so far. Throws on a malformed stream. */
export class FrameParser {
  private buf = new Uint8Array(0);
  private pending: StreamChunk | null = null;

  push(bytes: Uint8Array): StreamEvent[] {
    if (bytes.length) {
      const next = new Uint8Array(this.buf.length + bytes.length);
      next.set(this.buf, 0);
      next.set(bytes, this.buf.length);
      this.buf = next;
    }
    const events: StreamEvent[] = [];
    for (;;) {
      if (this.buf.length < 5) break;
      const dv = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
      const kind = this.buf[0];
      const len = dv.getUint32(1, true);
      if (len > 8_000_000) throw new Error("voice frame too large");
      if (this.buf.length < 5 + len) break;
      const payload = this.buf.slice(5, 5 + len);
      this.buf = this.buf.slice(5 + len);
      if (kind === 1) {
        const obj = JSON.parse(new TextDecoder().decode(payload)) as StreamStart | StreamChunk | StreamEnd;
        if (obj.type === "start") events.push({ kind: "start", start: obj });
        else if (obj.type === "chunk") this.pending = obj;
        else if (obj.type === "end") events.push({ kind: "end", end: obj });
      } else if (kind === 2) {
        if (!this.pending) throw new Error("voice audio frame with no chunk header");
        const even = payload.length - (payload.length % 2);
        const pcm = new Int16Array(payload.buffer.slice(payload.byteOffset, payload.byteOffset + even));
        events.push({ kind: "chunk", chunk: this.pending, pcm });
        this.pending = null;
      } else if (kind === 3) {
        if (!this.pending) throw new Error("voice audio frame with no chunk header");
        events.push({ kind: "chunkMp3", chunk: this.pending, mp3: payload });
        this.pending = null;
      } else {
        throw new Error("unknown voice frame");
      }
    }
    return events;
  }
}

/** Where the signal starts in a decoded MP3 that has no gapless header (LAME encoder delay 576 + decoder delay 529). */
export const MP3_DELAY_SAMPLES = 1105;

/**
 * Which part of a decoded kind 3 chunk is the audio: [from, to) in the decoded buffer's own samples.
 * `samples` is the chunk's exact PCM length at `srcRate`; `decodedRate` is the rate decodeAudioData gave back (the
 * context's, which may differ from the stream's). The MP3 has no gapless header, so a decoder either leaves the
 * delay in front and padding behind (the decoded file is at least 576 samples longer than the chunk) or has
 * stripped it already (the lengths agree): both are handled, so every browser plays the same audio.
 */
export function mp3Window(decodedLength: number, decodedRate: number, srcRate: number, samples: number): [number, number] {
  const scale = decodedRate / srcRate;
  const keep = Math.max(1, Math.round(samples * scale));
  const stripped = decodedLength - keep < 288 * scale;
  const from = stripped ? 0 : Math.min(Math.round(MP3_DELAY_SAMPLES * scale), Math.max(0, decodedLength - 1));
  return [from, Math.min(decodedLength, from + keep)];
}

export function pcm16ToFloat32(pcm: Int16Array): Float32Array {
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32768;
  return out;
}

/** Longest wait, after the first chunk, before a line starts even if it might still have a gap in the middle. */
export const MAX_BUFFER_WAIT_MS = 4000;
/** A safety margin on the estimate of how long the rest of the line takes to make. */
const RATE_SAFETY = 1.2;

export interface BufferState {
  /** Audio held and not yet played, in ms. */
  bufferedMs: number;
  /** Whole line length as announced up front (an estimate). */
  estTotalMs: number;
  /** Audio received so far, in ms of the line's timeline. */
  receivedMs: number;
  /** How fast the server makes audio: ms of audio per ms of waiting, from the chunks so far. */
  makeRate: number;
  /** True once the whole line has arrived. */
  done: boolean;
  /** Time since the first chunk arrived. */
  sinceFirstChunkMs: number;
}

/**
 * Can playback start now without running dry before the rest of the line arrives?
 * The rest still to be made takes `remaining / rate` of waiting; the audio already held lasts `bufferedMs`.
 * Start when the held audio outlasts that wait (with a margin), when the line is all here, or after the longest
 * wait we allow. A fast server (the Mac, about 10 times real time) starts at once; a slow one waits.
 */
export function canStartPlayback(s: BufferState): boolean {
  if (s.done) return true;
  if (s.sinceFirstChunkMs >= MAX_BUFFER_WAIT_MS) return true;
  const remainingMs = Math.max(0, s.estTotalMs - s.receivedMs);
  if (remainingMs === 0) return true;
  const rate = s.makeRate > 0 ? s.makeRate : 1;
  return s.bufferedMs >= (remainingMs / rate) * RATE_SAFETY + 150;
}
