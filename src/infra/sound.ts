"use client";

import { alignWordsPartial, alignWordsToText, voiceKey } from "./voiceText";
import { canStartPlayback, FrameParser, mp3Window, pcm16ToFloat32, type StreamChunk } from "./voiceStream";
import { VOICE_SPEC } from "./voiceSpec";

export interface WordTiming {
  word: string;
  startMs: number;
  endMs: number;
}

export interface PreparedSpeech {
  text: string;
  buffer: AudioBuffer | null;
  durationMs: number;
  words: WordTiming[];
  provider: string;
  /** A line that is still arriving from /api/voice. Once it has all arrived it is folded into `buffer` and removed. */
  live?: LiveLine;
}

export interface SpeechProgress {
  currentMs: number;
  durationMs: number;
  progress: number; // 0..1
  activeWordIdx: number;
  activeWord: string;
}

/** One recorded line in /voice/manifest.json (written by scripts/bake-voice.ts). */
interface BakedLine {
  src: string;
  ms: number;
  words?: { w: string; s: number; e: number }[];
}

interface BakedManifest {
  lines: Record<string, BakedLine>;
}

/** Decoded audio is big (about 1 MB a line on a phone), so only this many lines are kept; the oldest go first. */
const MAX_PREPARED = 40;
/** No first sound from the live voice within this long means captions only, at reading speed. */
export const FIRST_SOUND_TIMEOUT_MS = 5000;
/** After a live line fails, other live lines are not tried for this long (they would each wait the same 2.5 s). */
const LIVE_COOLDOWN_MS = 20_000;
/** How many clips are fetched at once when a lesson opens. */
const PREFETCH_PARALLEL = 3;

/**
 * THE SEAM between recorded and live: a line with a clip in the manifest plays from the clip (always first, instant),
 * any other line is streamed live from /api/voice (the Mac, then the hosted Kokoro), and if that gives no sound in
 * 2.5 s the line is captions only. No other voice ever plays.
 */
function sourceFor(key: string, manifest: Map<string, BakedLine> | null): BakedLine | null {
  return manifest?.get(key) ?? null;
}


interface LiveChunk {
  startMs: number;
  ms: number;
  buffer: AudioBuffer;
}

interface LiveMarks {
  requestAt: number;
  headersAt: number;
  firstChunkAt: number;
  firstSoundAt: number;
  doneAt: number;
  backend: string;
  failed: string;
}

/**
 * One line being streamed from /api/voice: chunks are decoded as they arrive (16-bit PCM straight into an
 * AudioBuffer, no codec), and the word times grow with them. `firstChunk` settles true when there is something
 * to play, false when the voice failed or did not answer in time (the caller then shows captions only).
 */
export class LiveLine {
  readonly chunks: LiveChunk[] = [];
  readonly spoken: WordTiming[] = [];
  readonly ctl = new AbortController();
  logEntry?: Record<string, unknown>;
  readonly marks: LiveMarks = { requestAt: 0, headersAt: 0, firstChunkAt: 0, firstSoundAt: 0, doneAt: 0, backend: "", failed: "" };
  estMs = 0;
  totalMs = 0;
  done = false;
  failed = false;
  aborted = false;
  receivedMs = 0;
  private audioMs = 0;
  private genMs = 0;
  private listeners = new Set<() => void>();
  private settleFirst!: (ok: boolean) => void;
  readonly firstChunk = new Promise<boolean>((r) => (this.settleFirst = r));
  private settleEnd!: () => void;
  readonly finished = new Promise<void>((r) => (this.settleEnd = r));

  constructor(readonly text: string) {}

  /** Audio ms made per ms of waiting, from the chunks so far (the server times each one). */
  get makeRate(): number {
    return this.genMs > 0 ? this.audioMs / this.genMs : 0;
  }

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private poke() {
    this.listeners.forEach((fn) => fn());
  }

  addChunk(c: LiveChunk, spoken: WordTiming[], genMs: number, gapMs: number) {
    this.chunks.push(c);
    this.spoken.push(...spoken);
    this.receivedMs = c.startMs + c.ms;
    this.audioMs += Math.max(0, c.ms - gapMs);
    this.genMs += Math.max(1, genMs);
    if (this.chunks.length === 1) {
      this.marks.firstChunkAt = performance.now();
      this.settleFirst(true);
    }
    this.poke();
  }

  finish(totalMs: number) {
    this.totalMs = totalMs;
    this.done = true;
    this.marks.doneAt = performance.now();
    this.settleEnd();
    this.poke();
  }

  fail(why: string, abort = true) {
    if (this.done || this.failed) return;
    this.failed = true;
    this.marks.failed = why;
    if (abort) this.ctl.abort();
    this.settleFirst(false);
    this.settleEnd();
    this.poke();
  }

  /** The child moved on: stop fetching. A line cut short is never kept. */
  abort() {
    if (this.done || this.failed) return;
    this.aborted = true;
    this.fail("aborted");
  }
}

declare global {
  interface Window {
    /** The last live lines with their hop times, for diagnosing the voice in a real browser. */
    __mwVoiceLog?: Array<Record<string, unknown>>;
  }
}

const MUTE_KEY = "mw:pref:muted";
const PENTATONIC = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99, 880.0];

/**
 * Safari-safe Web Audio SFX + Hybrid Word-Synced TTS Player.
 * - Fixed lines (lessons, briefing) are recorded clips from `/voice/manifest.json`: instant, no server voice call.
 * - Wrong-answer hints are recorded too (every fact's own hints, and every gap up to 120); only a hint with a gap
 *   past that goes to live `/api/voice`. A miss looks the hint up in the manifest first, before any network call.
 * - If a clip cannot be fetched the line shows as captions only. It never falls back to live for a recorded line.
 * - A live line is streamed with fetch and scheduled on Web Audio chunk by chunk, back to back. It waits only as
 *   long as it must for the rest to be made without a gap (see canStartPlayback), and a new line or a screen change
 *   (stopSpeech) aborts it.
 * - Supports clean offset-based Pause/Resume via `playSynced(prepared, onTick, { startMs })`.
 */
class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;

  private muted = false;
  private cache = new Map<string, Promise<PreparedSpeech>>();
  private manifestPromise: Promise<Map<string, BakedLine> | null> | null = null;
  private warmed = false;
  private activeSource: AudioBufferSourceNode | null = null;
  private liveSources: AudioBufferSourceNode[] = [];
  private playingLive: LiveLine | null = null;
  private rafId: number | null = null;
  private runId = 0;
  private listeners = new Set<() => void>();

  constructor() {
    if (typeof window !== "undefined") {
      try {
        this.muted = localStorage.getItem(MUTE_KEY) === "1";
      } catch {
        this.muted = false;
      }
      this.installLifecycle();
      this.loadManifestWhenIdle();
    }
  }

  /** The list of recorded lines is small; fetch it once the page has painted, so it never competes with first paint. */
  private loadManifestWhenIdle() {
    const go = () => {
      const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void })
        .requestIdleCallback;
      if (idle) idle(() => void this.loadManifest(), { timeout: 3000 });
      else window.setTimeout(() => void this.loadManifest(), 800);
    };
    if (document.readyState === "complete") go();
    else window.addEventListener("load", go, { once: true });
  }

  /**
   * Browsers only let audio start after a touch, click or key, so the first one of any kind unlocks it.
   * When the tab is hidden the context is suspended (the line pauses with it) and resumes when it is visible.
   */
  private installLifecycle() {
    const unlockOnce = () => this.unlock();
    for (const type of ["pointerdown", "touchend", "click", "keydown"]) {
      window.addEventListener(type, unlockOnce, { capture: true, passive: true });
    }
    const hide = () => {
      if (this.ctx && this.ctx.state === "running") void this.ctx.suspend().catch(() => {});
    };
    const show = () => {
      if (!document.hidden && this.ctx && (this.ctx.state as string) !== "running") void this.ctx.resume().catch(() => {});
    };
    document.addEventListener("visibilitychange", () => (document.hidden ? hide() : show()));
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit() {
    this.listeners.forEach((fn) => fn());
  }

  isMuted() {
    return this.muted;
  }

  setMuted(next: boolean) {
    this.muted = next;
    try {
      localStorage.setItem(MUTE_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(next ? 0 : 0.95, this.ctx.currentTime, 0.03);
    }
    this.emit();
  }

  toggleMute() {
    this.setMuted(!this.muted);
  }

  unlock() {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.95;
      this.master.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.42;
      this.sfxGain.connect(this.master);

      this.voiceGain = this.ctx.createGain();
      this.voiceGain.gain.value = 1.0;
      this.voiceGain.connect(this.master);
    }
    if ((this.ctx.state as string) !== "running" && !document.hidden) {
      void this.ctx.resume().catch(() => {});
    }
  }

  stopSpeech() {
    this.runId++;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.activeSource) {
      try {
        this.activeSource.onended = null;
        this.activeSource.stop();
      } catch {
        // already stopped
      }
      this.activeSource = null;
    }
    for (const src of this.liveSources) {
      try {
        src.onended = null;
        src.stop();
      } catch {
        // already stopped
      }
    }
    this.liveSources = [];
    // A line still arriving is cut off, and a half-made line is never kept for next time.
    const playing = this.playingLive;
    this.playingLive = null;
    if (playing && !playing.done) {
      playing.abort();
      for (const [k, v] of this.cache) {
        void v.then((p) => {
          if (p.live === playing && this.cache.get(k) === v) this.cache.delete(k);
        });
      }
    }
  }

  private loadManifest(): Promise<Map<string, BakedLine> | null> {
    if (this.manifestPromise) return this.manifestPromise;
    const attempt = async (): Promise<Map<string, BakedLine> | null> => {
      for (let i = 0; i < 2; i++) {
        try {
          // Default caching: the browser revalidates, so a re-baked list is picked up.
          const res = await fetch("/voice/manifest.json");
          if (!res.ok) continue;
          const m = (await res.json()) as BakedManifest;
          if (m && m.lines && typeof m.lines === "object") return new Map(Object.entries(m.lines));
        } catch {
          // try once more, then run without recordings
        }
      }
      return null;
    };
    const p = attempt();
    this.manifestPromise = p;
    // A failed load is not kept: the next line tries again.
    void p.then((m) => {
      if (!m && this.manifestPromise === p) this.manifestPromise = null;
    });
    return p;
  }

  private remember(key: string, promise: Promise<PreparedSpeech>) {
    this.cache.delete(key);
    this.cache.set(key, promise);
    while (this.cache.size > MAX_PREPARED) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined || oldest === key) break;
      this.cache.delete(oldest);
    }
  }

  private async decode(bytes: ArrayBuffer): Promise<AudioBuffer | null> {
    this.unlock();
    if (!this.ctx) return null;
    return this.ctx.decodeAudioData(bytes);
  }

  private async prepareBaked(key: string, entry: BakedLine, fallback: PreparedSpeech): Promise<PreparedSpeech> {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * attempt));
      try {
        const res = await fetch(entry.src);
        if (!res.ok) continue;
        const buffer = await this.decode(await res.arrayBuffer());
        if (!buffer) break;
        const durationMs = Math.max(600, Math.round(buffer.duration * 1000));
        const words = entry.words?.length
          ? alignWordsToText(key, entry.words.map((w) => ({ word: w.w, startMs: w.s, endMs: w.e })), durationMs)
          : undefined;
        return {
          text: key,
          buffer,
          durationMs,
          words: words ?? fallback.words,
          provider: "static",
        };
      } catch {
        // retry the clip, never the live voice: a recorded line must sound the same everywhere
      }
    }
    return fallback;
  }

  private liveCoolUntil = 0;
  private liveSeq = 0;

  /** Starts streaming `key` from /api/voice. Returns at once; `firstChunk` says when there is sound to play. */
  private startLive(key: string, prefetch = false): LiveLine {
    const live = new LiveLine(key);
    live.marks.requestAt = performance.now();
    this.unlock();
    const timer = window.setTimeout(() => live.fail(`no first sound in ${FIRST_SOUND_TIMEOUT_MS} ms`), FIRST_SOUND_TIMEOUT_MS);
    const gapMs = VOICE_SPEC.sentenceGapMs;
    void (async () => {
      try {
        const url = `/api/voice?v=${encodeURIComponent(VOICE_SPEC.version)}&text=${encodeURIComponent(key)}`;
        const res = await fetch(url, { signal: live.ctl.signal, headers: prefetch ? { "x-voice-prefetch": "1" } : undefined });
        live.marks.headersAt = performance.now();
        live.marks.backend = res.headers.get("x-voice-backend") ?? "cache";
        if (res.status === 429) {
          live.fail("busy", false); // the voice is busy, not down: no cooldown
          return;
        }
        if (!res.ok) throw new Error(`status ${res.status}`);
        const parser = new FrameParser();
        const addChunk = (chunk: StreamChunk, buffer: AudioBuffer) => {
          const words = chunk.words.map(([word, startMs, endMs]) => ({ word, startMs, endMs }));
          live.addChunk({ startMs: chunk.startMs, ms: chunk.ms, buffer }, words, chunk.genMs, chunk.i > 0 ? gapMs : 0);
        };
        // Kind 3 chunks decode asynchronously; they are added, and the end is told, strictly in arrival order.
        let tail: Promise<void> = Promise.resolve();
        const queue = (step: () => void | Promise<void>) => {
          tail = tail.then(() => (live.failed ? undefined : step())).catch((e: Error) => {
            if (live.aborted) return;
            this.liveCoolUntil = Date.now() + LIVE_COOLDOWN_MS;
            live.fail(e.message || "decode failed"); // stops the fetch too
          });
        };
        const handle = (bytes: Uint8Array) => {
          for (const ev of parser.push(bytes)) {
            if (ev.kind === "start") live.estMs = ev.start.estMs;
            else if (ev.kind === "chunk") {
              if (!this.ctx) throw new Error("no audio");
              const sr = VOICE_SPEC.sampleRate;
              const buffer = this.ctx.createBuffer(1, Math.max(1, ev.pcm.length), sr);
              buffer.copyToChannel(pcm16ToFloat32(ev.pcm) as Float32Array<ArrayBuffer>, 0);
              const chunk = ev.chunk;
              queue(() => addChunk(chunk, buffer));
            } else if (ev.kind === "chunkMp3") {
              const ctx = this.ctx;
              if (!ctx) throw new Error("no audio");
              const copy = ev.mp3.slice().buffer as ArrayBuffer; // decodeAudioData detaches what it is given
              const chunk = ev.chunk;
              const decoded = ctx.decodeAudioData(copy);
              decoded.catch(() => {}); // its failure is handled in the queued step
              queue(async () => {
                const full = await decoded;
                const srcRate = VOICE_SPEC.sampleRate;
                const samples = chunk.samples ?? Math.round((chunk.ms / 1000) * srcRate);
                const [from, to] = mp3Window(full.length, full.sampleRate, srcRate, samples);
                const buffer = ctx.createBuffer(1, Math.max(1, to - from), full.sampleRate);
                buffer.copyToChannel(full.getChannelData(0).subarray(from, to) as Float32Array<ArrayBuffer>, 0);
                addChunk(chunk, buffer);
              });
            } else queue(() => live.finish(ev.end.ms));
          }
        };
        if (res.body) {
          const reader = res.body.getReader();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) handle(value);
          }
        } else {
          handle(new Uint8Array(await res.arrayBuffer()));
        }
        await tail;
        if (!live.done) throw new Error("the line stopped before its end");
      } catch (e) {
        if (!live.aborted) {
          this.liveCoolUntil = Date.now() + LIVE_COOLDOWN_MS;
          live.fail((e as Error).message || "failed", false);
        }
      } finally {
        window.clearTimeout(timer);
        this.logLive(live);
      }
    })();
    return live;
  }

  /** Keeps the hop times of a live line in window.__mwVoiceLog (the last 50), filled in as each hop happens. */
  private logLive(live: LiveLine) {
    const m = live.marks;
    const log = (window.__mwVoiceLog ??= []);
    let entry = live.logEntry;
    if (!entry) {
      entry = live.logEntry = { line: live.text.slice(0, 80) };
      log.push(entry);
      if (log.length > 50) log.splice(0, log.length - 50);
    }
    Object.assign(entry, {
      backend: m.backend,
      headersMs: m.headersAt ? Math.round(m.headersAt - m.requestAt) : null,
      firstChunkMs: m.firstChunkAt ? Math.round(m.firstChunkAt - m.requestAt) : null,
      firstSoundMs: m.firstSoundAt ? Math.round(m.firstSoundAt - m.requestAt) : null,
      doneMs: m.doneAt ? Math.round(m.doneAt - m.requestAt) : null,
      failed: m.failed || null,
    });
  }

  /** Once every chunk is here, a live line becomes an ordinary prepared line (one buffer, exact word times). */
  private foldLive(prepared: PreparedSpeech) {
    const live = prepared.live;
    if (!live || !live.done || !this.ctx) return;
    const total = live.chunks.reduce((n, c) => n + c.buffer.length, 0);
    const sr = live.chunks[0]?.buffer.sampleRate ?? VOICE_SPEC.sampleRate;
    if (live.chunks.some((c) => c.buffer.sampleRate !== sr)) return; // mixed rates: keep it as chunks
    const whole = this.ctx.createBuffer(1, Math.max(1, total), sr);
    let at = 0;
    for (const c of live.chunks) {
      whole.copyToChannel(c.buffer.getChannelData(0) as Float32Array<ArrayBuffer>, 0, at);
      at += c.buffer.length;
    }
    const durationMs = Math.max(600, Math.round(whole.duration * 1000));
    prepared.buffer = whole;
    prepared.durationMs = durationMs;
    prepared.words = alignWordsToText(prepared.text, live.spoken, durationMs);
    prepared.live = undefined;
  }

  private async prepareLive(key: string, fallback: PreparedSpeech, promise: () => Promise<PreparedSpeech> | null, prefetch: boolean): Promise<PreparedSpeech> {
    if (Date.now() < this.liveCoolUntil) return fallback; // the voice just failed: do not make the child wait again
    const live = this.startLive(key, prefetch);
    if (!(await live.firstChunk)) {
      if (this.cache.get(key) === promise()) this.cache.delete(key);
      return fallback;
    }
    const prepared: PreparedSpeech = {
      text: key,
      buffer: null,
      durationMs: Math.max(600, live.estMs),
      words: alignWordsPartial(key, live.spoken, Math.max(600, live.estMs)),
      provider: "live",
      live,
    };
    void live.finished.then(() => {
      if (live.done) this.foldLive(prepared);
      else if (this.cache.get(key) === promise()) this.cache.delete(key); // never keep a line cut short
    });
    return prepared;
  }

  /**
   * Gets a line ready to play (fetched and decoded), so step changes are instant and word-synced.
   * A recorded line comes from /voice/*.mp3. Any other line (a hint with the child's numbers) is streamed from /api/voice.
   * With neither, the result has no audio and the caller shows captions only.
   */
  prepareSpeech(text: string): Promise<PreparedSpeech> {
    return this.prepare(text);
  }

  private prefetching = new Set<string>();

  private prepare(text: string): Promise<PreparedSpeech> {
    const key = voiceKey(text);
    const existing = this.cache.get(key);
    if (existing) {
      this.remember(key, existing); // most recently used
      return existing;
    }

    let promise: Promise<PreparedSpeech> | null = null;
    promise = (async (): Promise<PreparedSpeech> => {
      const fallbackDuration = Math.max(1200, Math.round((key.split(/\s+/).length / 2.4) * 1000));
      const fallback: PreparedSpeech = {
        text: key,
        buffer: null,
        durationMs: fallbackDuration,
        words: key
          .split(/\s+/)
          .filter(Boolean)
          .map((word, idx, arr) => ({
            word,
            startMs: Math.round((idx / arr.length) * fallbackDuration),
            endMs: Math.round(((idx + 1) / arr.length) * fallbackDuration),
          })),
        provider: "caption",
      };

      const manifest = await this.loadManifest();
      const baked = sourceFor(key, manifest);
      const result = baked ? await this.prepareBaked(key, baked, fallback) : await this.prepareLive(key, fallback, () => promise, this.prefetching.has(key));
      // Never keep a failed, silent result: the next Replay or step tries again.
      if (!result.buffer && !result.live && this.cache.get(key) === promise) this.cache.delete(key);
      return result;
    })();

    this.remember(key, promise);
    return promise;
  }

  /** Gets many recorded lines ready in the background, a few at a time, in the order they will be needed. */
  prefetch(lines: readonly string[]): void {
    if (typeof window === "undefined") return;
    const queue = [...new Set(lines.map(voiceKey).filter(Boolean))];
    const run = async () => {
      const manifest = await this.loadManifest();
      if (!manifest) return;
      for (;;) {
        const key = queue.shift();
        if (key === undefined) return;
        if (!manifest.has(key) || this.cache.has(key)) continue; // only recordings: live lines cost server time
        await this.prepareSpeech(key).catch(() => {});
      }
    };
    for (let i = 0; i < PREFETCH_PARALLEL; i++) void run();
  }

  private liveQueue: string[] = [];
  private liveRunning = false;

  /**
   * Gets lines that have NO recording ready in the memory cache by streaming them quietly from /api/voice, one at a
   * time so a line the child is waiting for is never queued behind them. A recorded line is skipped (it is the
   * instant tier), and nothing is asked while the live voice is known to be down. Failures are silent.
   */
  prefetchLive(lines: readonly string[]): void {
    if (typeof window === "undefined") return;
    for (const l of lines) {
      const key = voiceKey(l);
      if (key && !this.liveQueue.includes(key)) this.liveQueue.push(key);
    }
    if (this.liveRunning || !this.liveQueue.length) return;
    this.liveRunning = true;
    void (async () => {
      try {
        const manifest = await this.loadManifest();
        if (!manifest) return; // cannot tell which lines are recorded yet
        for (;;) {
          const key = this.liveQueue.shift();
          if (key === undefined || Date.now() < this.liveCoolUntil) {
            this.liveQueue = [];
            return;
          }
          if (manifest.has(key) || this.cache.has(key)) continue;
          this.prefetching.add(key);
          const prepared = await this.prepare(key).catch(() => null);
          this.prefetching.delete(key);
          if (prepared?.live) await Promise.race([prepared.live.finished, new Promise((r) => setTimeout(r, 6000))]);
        }
      } finally {
        this.liveRunning = false;
      }
    })();
  }

  private warmedClips = new Set<string>();
  private warmQueue: string[] = [];
  private warmRunning = false;

  /**
   * Downloads recordings into the browser's HTTP cache only (no decoding, so no memory cost), one at a time and
   * quietly, so a lesson can still speak if the connection drops after the question is on screen.
   */
  warmClips(lines: readonly string[]): void {
    if (typeof window === "undefined") return;
    for (const l of lines) {
      const key = voiceKey(l);
      if (key && !this.warmedClips.has(key)) {
        this.warmedClips.add(key);
        this.warmQueue.push(key);
      }
    }
    if (this.warmRunning || !this.warmQueue.length) return;
    this.warmRunning = true;
    void (async () => {
      try {
        const manifest = await this.loadManifest();
        for (;;) {
          const key = this.warmQueue.shift();
          if (key === undefined) break;
          const src = sourceFor(key, manifest)?.src;
          if (!src || this.cache.has(key)) continue;
          try {
            const res = await fetch(src);
            if (res.ok) await res.arrayBuffer();
          } catch {
            this.warmedClips.delete(key); // offline right now: ask again with the next question
          }
        }
      } finally {
        this.warmRunning = false;
      }
    })();
  }

  /** Fire-and-forget voice readout for hints and prompts (cleanly interrupts prior voice). */
  async speakNow(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || this.muted) return;
    this.stopSpeech();
    this.unlock();
    const myRun = this.runId;
    const prepared = await this.prepareSpeech(trimmed);
    if (this.runId !== myRun || this.muted || (!prepared.buffer && !prepared.live)) return;
    await this.playSynced(prepared, () => {});
  }

  /**
   * Plays prepared speech (optionally resuming from `startMs`) and drives `onTick`
   * every animation frame strictly from the live AudioContext hardware clock.
   * Resolves `true` when finished cleanly, `false` if interrupted/paused.
   */
  async playSynced(
    prepared: PreparedSpeech,
    onTick: (p: SpeechProgress) => void,
    opts: { startMs?: number } = {}
  ): Promise<boolean> {
    this.stopSpeech();
    this.unlock();
    const myRun = this.runId;
    if (prepared.live && !prepared.live.failed && !this.muted && !(opts.startMs && opts.startMs > 0)) {
      const live = await this.playLive(prepared, prepared.live, onTick, myRun);
      if (live !== "captions") return live;
      if (this.runId !== myRun) return false;
    }
    const durationMs = Math.max(600, prepared.durationMs);
    const offsetMs = Math.max(0, Math.min(durationMs - 80, opts.startMs ?? 0));
    const words = prepared.words;

    if (!this.muted && this.ctx && (this.ctx.state as string) !== "running" && !document.hidden) {
      try {
        await Promise.race([this.ctx.resume(), new Promise((r) => setTimeout(r, 180))]);
      } catch {
        // ignore autoplay rejection; captions still run smoothly on wall clock
      }
      if (this.runId !== myRun) return false;
    }

    const findWordIdx = (ms: number) => {
      let best = -1;
      for (let i = 0; i < words.length; i++) {
        if (ms >= words[i].startMs - 40) best = i;
      }
      return best;
    };

    return new Promise<boolean>((resolve) => {
      let startedCtxTime = 0;
      let wallStart = performance.now();
      let baseMs = offsetMs; // where the line stood when the current clock took over
      let usingHardwareAudio = false;
      let lastCtxTime = -1;
      let lastCtxAdvanceWall = performance.now();

      const startBuffer = (fromMs: number): boolean => {
        if (this.muted || !this.ctx || this.ctx.state !== "running" || !this.voiceGain || !prepared.buffer) return false;
        try {
          const src = this.ctx.createBufferSource();
          src.buffer = prepared.buffer;
          src.connect(this.voiceGain);
          this.activeSource = src;
          startedCtxTime = this.ctx.currentTime;
          src.onended = () => {
            if (this.activeSource === src) this.activeSource = null;
          };
          src.start(startedCtxTime, fromMs / 1000);
          baseMs = fromMs;
          lastCtxTime = startedCtxTime;
          lastCtxAdvanceWall = performance.now();
          return true;
        } catch {
          return false;
        }
      };
      usingHardwareAudio = startBuffer(offsetMs);

      const tick = () => {
        if (this.runId !== myRun) {
          resolve(false);
          return;
        }
        const nowWall = performance.now();
        let elapsedMs: number;
        if (usingHardwareAudio && this.ctx) {
          const ct = this.ctx.currentTime;
          if (ct !== lastCtxTime) {
            lastCtxTime = ct;
            lastCtxAdvanceWall = nowWall;
          }
          if (this.ctx.state !== "running" && nowWall - lastCtxAdvanceWall > 1200) {
            // The audio clock stopped (phone call, app switch). Keep the captions moving on the wall clock
            // from where the line stands, so a step never waits forever on a frozen clock.
            const at = baseMs + Math.max(0, (ct - startedCtxTime) * 1000);
            try {
              this.activeSource?.stop();
            } catch {
              // already stopped
            }
            this.activeSource = null;
            usingHardwareAudio = false;
            baseMs = at;
            wallStart = nowWall;
            elapsedMs = at;
          } else {
            elapsedMs = baseMs + Math.max(0, (ct - startedCtxTime) * 1000);
          }
        } else {
          elapsedMs = baseMs + Math.max(0, nowWall - wallStart);
          // The audio came back (tab shown again, context resumed): pick the voice up from where the captions are.
          if (
            this.ctx?.state === "running" &&
            elapsedMs < durationMs - 600 &&
            startBuffer(elapsedMs)
          ) {
            usingHardwareAudio = true;
          }
        }

        const clamped = Math.min(durationMs, elapsedMs);
        const idx = findWordIdx(clamped);
        onTick({
          currentMs: clamped,
          durationMs,
          progress: Math.min(1, clamped / durationMs),
          activeWordIdx: idx,
          activeWord: idx >= 0 ? words[idx].word : "",
        });

        if (elapsedMs >= durationMs + 140) {
          this.rafId = null;
          resolve(true);
          return;
        }
        this.rafId = requestAnimationFrame(tick);
      };

      this.rafId = requestAnimationFrame(tick);
    });
  }

  /**
   * Plays a line that is still arriving. Chunks are scheduled on the audio clock back to back, each as it arrives
   * (a chunk that comes late starts when the last one ends, never earlier), and the caption follows the audio
   * clock chunk by chunk. Playback waits only as long as canStartPlayback says it must to avoid a gap.
   * Resolves true when the line finishes, false when it is stopped. "captions" means the audio could not run, and
   * the caller should run the captions on their own.
   */
  private async playLive(
    prepared: PreparedSpeech,
    live: LiveLine,
    onTick: (p: SpeechProgress) => void,
    myRun: number
  ): Promise<boolean | "captions"> {
    const ctx = this.ctx;
    if (!ctx || !this.voiceGain) return "captions";
    if ((ctx.state as string) !== "running" && !document.hidden) {
      try {
        await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 180))]);
      } catch {
        // autoplay refused: captions only
      }
    }
    if (this.runId !== myRun) return false;
    if ((ctx.state as string) !== "running") return "captions";

    this.playingLive = live;
    const sched: { at: number; startMs: number; ms: number }[] = [];
    let scheduled = 0;
    let nextAt = 0;
    let started = false;
    let words: WordTiming[] = prepared.words;
    let wordsFor = 0;

    const schedule = () => {
      while (scheduled < live.chunks.length) {
        const c = live.chunks[scheduled++];
        const src = ctx.createBufferSource();
        src.buffer = c.buffer;
        src.connect(this.voiceGain!);
        const at = Math.max(nextAt, ctx.currentTime + 0.03);
        src.start(at);
        this.liveSources.push(src);
        sched.push({ at, startMs: c.startMs, ms: c.ms });
        nextAt = at + c.buffer.duration;
        if (!live.marks.firstSoundAt) {
          live.marks.firstSoundAt = performance.now() + (at - ctx.currentTime) * 1000;
          this.logLive(live);
        }
      }
    };

    return new Promise<boolean>((resolve) => {
      const heardAtMs = (): number => {
        const ct = ctx.currentTime;
        let cur = -1;
        for (let i = 0; i < sched.length; i++) if (sched[i].at <= ct) cur = i;
        if (cur < 0) return 0;
        return Math.min(sched[cur].startMs + sched[cur].ms, sched[cur].startMs + (ct - sched[cur].at) * 1000);
      };
      const tick = () => {
        if (this.runId !== myRun) {
          resolve(false);
          return;
        }
        if (!started) {
          const first = live.marks.firstChunkAt;
          const buffered = live.receivedMs;
          if (
            live.done ||
            live.failed ||
            canStartPlayback({
              bufferedMs: buffered,
              estTotalMs: live.estMs,
              receivedMs: live.receivedMs,
              makeRate: live.makeRate,
              done: live.done,
              sinceFirstChunkMs: performance.now() - first,
            })
          ) {
            started = true;
            nextAt = ctx.currentTime + 0.05;
          }
        }
        if (started) schedule();

        if (live.chunks.length !== wordsFor) {
          wordsFor = live.chunks.length;
          words = live.done
            ? alignWordsToText(prepared.text, live.spoken, live.totalMs)
            : alignWordsPartial(prepared.text, live.spoken, Math.max(live.estMs, live.receivedMs));
        }
        const durationMs = Math.max(600, live.done ? live.totalMs : Math.max(live.estMs, live.receivedMs));
        const ms = started ? Math.min(durationMs, heardAtMs()) : 0;
        let idx = -1;
        for (let i = 0; i < words.length; i++) if (ms >= words[i].startMs - 40) idx = i;
        onTick({
          currentMs: ms,
          durationMs,
          progress: Math.min(1, ms / durationMs),
          activeWordIdx: started ? idx : -1,
          activeWord: started && idx >= 0 ? words[idx].word : "",
        });

        const over = started && scheduled === live.chunks.length && ctx.currentTime >= nextAt + 0.14;
        if (over && (live.done || live.failed)) {
          this.rafId = null;
          if (this.playingLive === live) this.playingLive = null;
          resolve(true);
          return;
        }
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    });
  }

  /* =========================================================================
     CRISP, CALM PROCEDURAL SFX (Zero background music loops)
     ========================================================================= */
  private tone(freq: number, endFreq: number, dur: number, type: OscillatorType = "sine", peak = 0.22, delay = 0) {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  playDigit(d: number) {
    this.unlock();
    const f = PENTATONIC[d % PENTATONIC.length];
    this.tone(f, f * 1.12, 0.1, "triangle", 0.18);
  }

  playBackspace() {
    this.unlock();
    this.tone(310, 210, 0.08, "triangle", 0.14);
  }

  playBolt(idx: number, total: number) {
    this.unlock();
    const frac = total > 1 ? idx / (total - 1) : 0;
    const f = 560 + frac * 180;
    this.tone(f, f * 0.45, 0.075, "triangle", 0.12);
  }

  playPop(idx: number, total: number) {
    this.unlock();
    const frac = total > 1 ? idx / (total - 1) : 0.5;
    const f = 330 + frac * 520;
    this.tone(150, 62, 0.065, "triangle", 0.16);
    this.tone(f, f * 1.45, 0.1, "sine", 0.16);
  }

  playWin(isFast: boolean) {
    this.unlock();
    const notes = isFast ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
    notes.forEach((f, i) => this.tone(f, f * 1.01, 0.32, "triangle", 0.16, i * 0.055));
  }

  playMiss() {
    this.unlock();
    this.tone(330, 240, 0.18, "triangle", 0.16);
  }

  playWeDoCorrect() {
    this.unlock();
    this.tone(523.25, 659.25, 0.16, "triangle", 0.18);
    this.tone(659.25, 783.99, 0.22, "sine", 0.15, 0.07);
  }

  playLevelUp() {
    this.unlock();
    [392, 493.88, 587.33, 783.99, 987.77].forEach((f, i) =>
      this.tone(f, f, 0.36, "triangle", 0.18, i * 0.065)
    );
  }
}

export const sound = new SoundEngine();
