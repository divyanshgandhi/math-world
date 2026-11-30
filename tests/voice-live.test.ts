import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyError } from "@/core";
import { normalizeSpokenMath } from "@/infra/spokenMath";
import { canStartPlayback, FrameParser, MAX_BUFFER_WAIT_MS, mp3Window } from "@/infra/voiceStream";
import { VOICE_SPEC } from "@/infra/voiceSpec";
import { alignWordsPartial, alignWordsToText, AUTO_LESSON_LINE, BRIEFING_LINES, RETRY_LINE } from "@/infra/voiceText";
import { bakedInventory, hintInventory } from "@/infra/voiceInventory";
import { COOKIE_PLAYER, COOKIE_DEVICE_PLAYERS, signValue } from "@/server/cookies";
import { isKnownLine, MAX_LINE_CHARS } from "@/server/knownLine";
import {
  backendConfig,
  DownMemory,
  hasEndFrame,
  sharedDown,
  wasBusy,
  openVoiceStream,
  parseVoiceOrder,
  type VoiceBackendConfig,
} from "@/server/voiceBackends";
import { voiceCacheKey } from "@/server/voiceKey";

const ROOT = process.cwd();
const manifest = JSON.parse(readFileSync(path.join(ROOT, "public", "voice", "manifest.json"), "utf8")) as {
  lines: Record<string, unknown>;
};

/** Frames exactly as tools/voice/voice_core.py writes them. */
function frame(kind: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.length);
  new DataView(out.buffer).setUint32(1, payload.length, true);
  out[0] = kind;
  out.set(payload, 5);
  return out;
}
const jframe = (o: object) => frame(1, new TextEncoder().encode(JSON.stringify(o)));
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
function oneChunkBody(text = "Too small! You need 58 more.", ms = 100): Uint8Array {
  const pcm = new Uint8Array((24000 * ms) / 1000 * 2);
  return concat(
    jframe({ type: "start", v: "1", key: "k", sampleRate: 24000, chunks: 1, estMs: ms }),
    jframe({ type: "chunk", i: 0, text, startMs: 0, ms, genMs: 10, words: [["Too", 0, 40]] }),
    frame(2, pcm),
    jframe({ type: "end", ms })
  );
}

describe("spec and lexicon", () => {
  it("pins the model, the voice file, the speed and a version", () => {
    expect(VOICE_SPEC.version).toMatch(/\S/);
    expect(VOICE_SPEC.model.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(VOICE_SPEC.voiceFile.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(VOICE_SPEC.speed).toBe(0.95);
    expect(VOICE_SPEC.sampleRate).toBe(24000);
  });

  it("makes you raise the spec when the word fixes change", () => {
    const got = createHash("sha256").update(readFileSync(path.join(ROOT, "voice", "lexicon.json"))).digest("hex");
    // If this fails: put this value in voice/spec.json as lexiconSha256, and raise `version` so every key changes.
    expect(got).toBe(VOICE_SPEC.lexiconSha256);
  });
});

describe("one spoken-text rule, in TypeScript and Python", () => {
  const extra = [
    "6 × 7 = 42",
    "What is 12 × 12?",
    "9 − 4 = 5 and 3 + 4",
    "Easy — just double it",
    "100 and 30 and 2 makes 132",
    "  spaced   out \n line ",
    "10 − 3",
    "×",
    "No symbols at all.",
  ];
  const lines = [...Object.keys(manifest.lines), ...extra];
  let python: { spoken: string; key: string }[] = [];

  beforeAll(() => {
    const out = execFileSync("python3", ["-I", path.join(ROOT, "tools", "voice", "spoken.py")], {
      input: lines.map((l) => JSON.stringify(l)).join("\n") + "\n",
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    python = out
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
  });

  it("covers every recorded line", () => {
    expect(Object.keys(manifest.lines).length).toBeGreaterThan(1000);
    expect(python.length).toBe(lines.length);
  });

  it("agrees on the spoken text of every line in public/voice/manifest.json", () => {
    const bad = lines.filter((l, i) => normalizeSpokenMath(l) !== python[i].spoken);
    expect(bad.slice(0, 3)).toEqual([]);
  });

  it("agrees on the cache key of every line", () => {
    const bad = lines.filter((l, i) => voiceCacheKey(normalizeSpokenMath(l)) !== python[i].key);
    expect(bad.slice(0, 3)).toEqual([]);
  });

  it("writes the three part list rule the same way", () => {
    expect(normalizeSpokenMath("100 and 30 and 2")).toBe("100, 30, and 2");
    expect(python[lines.indexOf("100 and 30 and 2 makes 132")].spoken).toBe("100, 30, and 2 makes 132");
  });
});

describe("cache key", () => {
  it("is sha256 of the spec version, a newline and the spoken text", () => {
    const want = createHash("sha256").update(`${VOICE_SPEC.version}\nToo small! You need 58 more.`).digest("hex");
    expect(voiceCacheKey("Too small! You need 58 more.")).toBe(want);
  });
  it("changes with the text and with the spec version, so a new voice never reuses old audio", () => {
    const a = voiceCacheKey("Nice shot!");
    expect(voiceCacheKey("Nice shot")).not.toBe(a);
    expect(voiceCacheKey("Nice shot!", "2")).not.toBe(voiceCacheKey("Nice shot!", "1"));
    expect(voiceCacheKey("Nice shot!", VOICE_SPEC.version)).toBe(a);
  });
});

describe("known lines", () => {
  it("accepts the fixed lines", () => {
    for (const l of [...BRIEFING_LINES, AUTO_LESSON_LINE, RETRY_LINE]) expect(isKnownLine(l), l).toBe(true);
  });

  it("accepts every baked hint and lesson line", () => {
    const keys = [...bakedInventory().keys()];
    expect(keys.length).toBeGreaterThan(500);
    const bad = keys.filter((k) => !isKnownLine(k));
    expect(bad.slice(0, 3)).toEqual([]);
    expect([...hintInventory().keys()].every(isKnownLine)).toBe(true);
  });

  it("accepts a real hint with a gap past the recorded range, for every hint kind", () => {
    const lines = [
      classifyError(12, 12, 5).tutorLine, // too small, gap 139
      classifyError(12, 12, 700).tutorLine, // too big
      classifyError(7, 9, 100000).tutorLine,
      classifyError(12, 12, 24).tutorLine, // added instead
      classifyError(12, 12, 1440).tutorLine, // place value
      classifyError(12, 12, 14).tutorLine, // place value, a zero too few
      classifyError(12, 12, 141).tutorLine, // so close
      classifyError(12, 12, 146).tutorLine,
    ];
    for (const l of lines) expect(isKnownLine(l), l).toBe(true);
  });

  it("rejects text the game never says", () => {
    for (const l of [
      "",
      "   ",
      "Say anything you like",
      "Too small! You need many more.",
      "Too small! You need 58 more. Also read this out.",
      "Hello Maya",
      "Too small! You need 99999999999 more.",
      "Too small! You need 58 more.".repeat(20),
      "a".repeat(MAX_LINE_CHARS + 1),
    ])
      expect(isKnownLine(l), l.slice(0, 40)).toBe(false);
    expect(isKnownLine(undefined as unknown as string)).toBe(false);
  });
});

describe("the order of voices and what happens when a step fails", () => {
  const down = () => new DownMemory();
  const cfg = (over: Partial<VoiceBackendConfig> = {}): VoiceBackendConfig => ({
    order: ["mac", "vercel"],
    macUrl: "http://mac.test",
    token: "secret-token",
    vercelUrl: "http://fn.test/api/voice_py",
    macFirstByteMs: 40,
    vercelFirstByteMs: 40,
    ...over,
  });
  const ok = () => new Response(oneChunkBody() as BodyInit, { headers: { "x-voice-chunks": "1" } });
  /** A fetch that answers per host: a Response, "fail" (refused), or "hang" (no first byte until aborted). */
  const fakeFetch = (plan: Record<string, "ok" | "fail" | "hang" | number>) => {
    const calls: { url: string; auth: string | null }[] = [];
    const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
      const host = Object.keys(plan).find((h) => url.includes(h))!;
      const what = plan[host];
      if (what === "ok") return ok();
      if (typeof what === "number") return new Response("no", { status: what });
      if (what === "hang")
        return new Promise<Response>((_, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));
      throw new TypeError("connection refused");
    });
    return { f: f as unknown as typeof fetch, calls };
  };

  it("parses VOICE_ORDER, defaulting to mac then vercel", () => {
    expect(parseVoiceOrder(undefined)).toEqual(["mac", "vercel"]);
    expect(parseVoiceOrder("")).toEqual(["mac", "vercel"]);
    expect(parseVoiceOrder("vercel, mac")).toEqual(["vercel", "mac"]);
    expect(parseVoiceOrder("mac,mac,edge")).toEqual(["mac"]);
    expect(parseVoiceOrder("off")).toEqual([]);
  });

  it("uses the Mac first, with the token, when it answers", async () => {
    const { f, calls } = fakeFetch({ "mac.test": "ok", "fn.test": "ok" });
    const r = await openVoiceStream("Too small! You need 58 more.", cfg(), { fetchImpl: f, down: down() });
    expect(r.backend).toBe("mac");
    expect(calls).toHaveLength(1);
    expect(calls[0].auth).toBe("Bearer secret-token");
    expect(calls[0].url).toContain("text=Too%20small!%20You%20need%2058%20more.");
  });

  it("falls back to the hosted function when the Mac refuses", async () => {
    const { f, calls } = fakeFetch({ "mac.test": "fail", "fn.test": "ok" });
    const r = await openVoiceStream("x", cfg(), { fetchImpl: f, down: down() });
    expect(r.backend).toBe("vercel");
    expect(calls.map((c) => new URL(c.url).host)).toEqual(["mac.test", "fn.test"]);
    expect(r.attempts[0]).toMatchObject({ backend: "mac", ok: false });
  });

  it("asks a Mac that refused again on the next line (it may still be loading)", async () => {
    const mem = down();
    const { f } = fakeFetch({ "mac.test": "fail", "fn.test": "ok" });
    await openVoiceStream("x", cfg(), { fetchImpl: f, down: mem });
    expect(mem.isDown("mac", Date.now())).toBe(false);
  });

  it("falls back when the Mac gives no first byte in time, and remembers it is down", async () => {
    const mem = down();
    const { f, calls } = fakeFetch({ "mac.test": "hang", "fn.test": "ok" });
    const r = await openVoiceStream("x", cfg(), { fetchImpl: f, down: mem });
    expect(r.backend).toBe("vercel");
    expect(r.attempts[0].why).toMatch(/no first byte/);
    // the next line skips the dead Mac with no wait
    const again = await openVoiceStream("y", cfg(), { fetchImpl: f, down: mem });
    expect(again.backend).toBe("vercel");
    expect(again.attempts[0].why).toBe("marked down");
    expect(calls.filter((c) => c.url.includes("mac.test"))).toHaveLength(1);
  });

  it("treats a bad status like a failure", async () => {
    for (const code of [401, 429, 500]) {
      const { f } = fakeFetch({ "mac.test": code, "fn.test": "ok" });
      const r = await openVoiceStream("x", cfg(), { fetchImpl: f, down: down() });
      expect(r.backend, String(code)).toBe("vercel");
    }
  });

  it("gives up on a busy Mac for a prefetch (429) but tries the next voice for a line a child is waiting for", async () => {
    const a = fakeFetch({ "mac.test": 429, "fn.test": "ok" });
    const pre = await openVoiceStream("x", cfg(), { fetchImpl: a.f, down: down(), lowPriority: true });
    expect(pre.response).toBeNull();
    expect(wasBusy(pre)).toBe(true);
    expect(a.calls).toHaveLength(1);
    expect(a.calls[0].url).toContain("prio=low");
    const mem = down();
    const b = fakeFetch({ "mac.test": 429, "fn.test": "ok" });
    const real = await openVoiceStream("x", cfg(), { fetchImpl: b.f, down: mem });
    expect(real.backend).toBe("vercel");
    expect(mem.isDown("mac", Date.now())).toBe(false); // busy is not down
    expect(b.calls[0].url).not.toContain("prio=low");
  });

  it("returns nothing when every step fails, so the route answers 503 and the child sees captions", async () => {
    const { f } = fakeFetch({ "mac.test": "fail", "fn.test": 503 });
    const r = await openVoiceStream("x", cfg(), { fetchImpl: f, down: down() });
    expect(r.response).toBeNull();
    expect(r.backend).toBeNull();
    expect(r.attempts.map((a) => a.ok)).toEqual([false, false]);
  });

  it("skips a backend that is not configured", async () => {
    const { f, calls } = fakeFetch({ "mac.test": "fail", "fn.test": "ok" });
    const r = await openVoiceStream("x", cfg({ vercelUrl: null }), { fetchImpl: f, down: down() });
    expect(r.response).toBeNull();
    expect(r.attempts[1].why).toBe("not configured");
    expect(calls).toHaveLength(1);
  });

  it("honours the order (vercel first) and an empty order (captions only)", async () => {
    const a = fakeFetch({ "mac.test": "ok", "fn.test": "ok" });
    expect((await openVoiceStream("x", cfg({ order: ["vercel", "mac"] }), { fetchImpl: a.f, down: down() })).backend).toBe("vercel");
    const b = fakeFetch({ "mac.test": "ok", "fn.test": "ok" });
    const none = await openVoiceStream("x", cfg({ order: [] }), { fetchImpl: b.f, down: down() });
    expect(none.response).toBeNull();
    expect(b.calls).toHaveLength(0);
  });

  it("defaults to the local Mac off Vercel, and the same-site function on Vercel", () => {
    expect(backendConfig("http://localhost:3550", {})).toMatchObject({ macUrl: "http://127.0.0.1:3560", vercelUrl: null, order: ["mac", "vercel"] });
    expect(backendConfig("https://x.example", { VERCEL: "1", MAC_VOICE_URL: "https://mac.example/", MAC_VOICE_TOKEN: "t" })).toMatchObject({
      macUrl: "https://mac.example",
      vercelUrl: "https://x.example/api/voice_py",
      token: "t",
    });
    expect(backendConfig("https://x.example", { VERCEL: "1" }).macUrl).toBeNull();
  });

  it("recognises a whole stream, and refuses one cut short", () => {
    const body = oneChunkBody();
    expect(hasEndFrame(body)).toBe(true);
    expect(hasEndFrame(body.subarray(0, body.length - 3))).toBe(false);
    expect(hasEndFrame(body.subarray(0, body.length - 30))).toBe(false);
  });
});

describe("GET /api/voice", () => {
  const secret = "test-secret-key-at-least-16-chars";
  const PID = "11111111-2222-3333-4444-555555555555";
  const cookie = `${COOKIE_PLAYER}=${signValue(COOKIE_PLAYER, PID, 3600, secret)}; ${COOKIE_DEVICE_PLAYERS}=${signValue(COOKIE_DEVICE_PLAYERS, [PID], 3600, secret)}`;
  const call = async (text: string, headers: Record<string, string> = {}) => {
    const { GET } = await import("@/app/api/voice/route");
    return GET(new Request(`http://localhost:3550/api/voice?text=${encodeURIComponent(text)}`, { headers }));
  };

  beforeEach(() => sharedDown.clear("mac"));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("needs a signed cadet cookie", async () => {
    vi.stubEnv("SESSION_SECRET", secret);
    expect((await call("Try again, or tap Show me how.")).status).toBe(401);
  });

  it("refuses random text and over-long text with 400", async () => {
    vi.stubEnv("SESSION_SECRET", secret);
    expect((await call("Read me a poem", { cookie })).status).toBe(400);
    expect((await call("a".repeat(301), { cookie })).status).toBe(400);
    expect((await call("", { cookie })).status).toBe(400);
  });

  it("answers 503 when no voice answers, and never sets a long cache on it", async () => {
    vi.stubEnv("SESSION_SECRET", secret);
    vi.stubEnv("VOICE_ORDER", "mac,vercel");
    vi.stubEnv("MAC_VOICE_URL", "http://mac.invalid");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("refused"); }));
    const res = await call(RETRY_LINE, { cookie });
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("streams a good line, caches a whole one for a year by its key, and keeps the token server side", async () => {
    vi.stubEnv("SESSION_SECRET", secret);
    vi.stubEnv("MAC_VOICE_URL", "http://mac2.invalid");
    vi.stubEnv("MAC_VOICE_TOKEN", "server-only-token");
    const seen: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
        seen.push(new Headers(init?.headers).get("authorization") ?? "");
        return new Response(oneChunkBody() as BodyInit, { headers: { "x-voice-chunks": "1" } });
      })
    );
    const line = "Too small! You need 3456 more.";
    const res = await call(line, { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, s-maxage=31536000, immutable");
    expect(res.headers.get("x-voice-key")).toBe(voiceCacheKey(normalizeSpokenMath(line)));
    expect(res.headers.get("x-voice-backend")).toBe("mac");
    expect(seen).toEqual(["Bearer server-only-token"]);
    const body = new Uint8Array(await res.arrayBuffer());
    expect(hasEndFrame(body)).toBe(true);
    for (const [, v] of res.headers) expect(v).not.toContain("server-only-token");
  });

  it("never caches a stream of several chunks (it could be cut short)", async () => {
    vi.stubEnv("SESSION_SECRET", secret);
    vi.stubEnv("MAC_VOICE_URL", "http://mac3.invalid");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(oneChunkBody() as BodyInit, { headers: { "x-voice-chunks": "3" } })));
    const res = await call(BRIEFING_LINES[2], { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("reading the stream in the browser", () => {
  it("reads frames however the bytes are cut up", () => {
    const body = oneChunkBody("Too small! You need 58 more.", 100);
    const p = new FrameParser();
    const events = [];
    for (let i = 0; i < body.length; i += 7) events.push(...p.push(body.subarray(i, i + 7)));
    expect(events.map((e) => e.kind)).toEqual(["start", "chunk", "end"]);
    const chunk = events[1];
    if (chunk.kind !== "chunk") throw new Error("not a chunk");
    expect(chunk.pcm.length).toBe(2400);
    expect(chunk.chunk.words[0][0]).toBe("Too");
  });

  it("reads a kind 3 (MP3) chunk, and still reads kind 2, in one stream, however the bytes are cut up", () => {
    const mp3 = new Uint8Array([0xff, 0xf3, 0x64, 0xc4, 1, 2, 3, 4, 5, 6, 7]);
    const chunk = (i: number) => jframe({ type: "chunk", i, text: "x", startMs: 0, ms: 100, samples: 2400, genMs: 5, words: [["x", 0, 100]] });
    const body = concat(
      jframe({ type: "start", v: "1", key: "k", sampleRate: 24000, chunks: 2, estMs: 200 }),
      chunk(0),
      frame(3, mp3),
      chunk(1),
      frame(2, new Uint8Array(4800)),
      jframe({ type: "end", ms: 200 })
    );
    const p = new FrameParser();
    const events = [];
    for (let i = 0; i < body.length; i += 5) events.push(...p.push(body.subarray(i, i + 5)));
    expect(events.map((e) => e.kind)).toEqual(["start", "chunkMp3", "chunk", "end"]);
    const first = events[1];
    if (first.kind !== "chunkMp3") throw new Error("not mp3");
    expect(Array.from(first.mp3)).toEqual(Array.from(mp3));
    expect(first.chunk.samples).toBe(2400);
    expect(hasEndFrame(body)).toBe(true);
    expect(hasEndFrame(body.subarray(0, body.length - 3))).toBe(false);
  });

  it("reads what voice_core.py writes: a real MP3 chunk, about 8 times smaller than its PCM", () => {
    const py = path.join(process.env.HOME ?? "", ".local/share/mw-kokoro/.venv-onnx/bin/python");
    const script = [
      "import sys,numpy as np,voice_core as vc",
      "assert vc.mp3_available()",
      "pcm=(np.sin(np.arange(24000)*0.07)*9000).astype('<i2').tobytes()",
      "m=vc.encode_mp3(pcm,24000)",
      "sys.stdout.buffer.write(vc.jframe({'type':'chunk','i':0,'text':'x','startMs':0,'ms':1000,'samples':24000,'genMs':1,'words':[]})+vc.frame(vc.KIND_MP3,m)+vc.jframe({'type':'end','ms':1000}))",
    ].join("\n");
    if (!existsSync(py)) return; // no voice venv on this machine: the parser cases above still run
    const out = execFileSync(py, ["-c", script], { cwd: path.join(ROOT, "tools", "voice") });
    const events = new FrameParser().push(new Uint8Array(out));
    expect(events.map((e) => e.kind)).toEqual(["chunkMp3", "end"]);
    const e = events[0];
    if (e.kind !== "chunkMp3") throw new Error("not mp3");
    expect(e.chunk.samples).toBe(24000);
    expect(e.mp3[0]).toBe(0xff); // an MP3 frame sync
    expect(e.mp3.length).toBeLessThan(48000 / 7); // 24000 samples of PCM are 48000 bytes
    expect(hasEndFrame(new Uint8Array(out))).toBe(true);
  });

  it("picks the audio out of a decoded MP3 whether or not the decoder stripped its delay", () => {
    // 24 kHz context, as the stream: the file decodes 1105 samples late and padded to a whole frame
    expect(mp3Window(41825 + 1105 + 600, 24000, 24000, 41825)).toEqual([1105, 1105 + 41825]);
    // a decoder that honoured a gapless header
    expect(mp3Window(41825, 24000, 24000, 41825)).toEqual([0, 41825]);
    // a 48 kHz context: every length doubles
    expect(mp3Window(2 * (41825 + 1105 + 600), 48000, 24000, 41825)).toEqual([2210, 2210 + 83650]);
    expect(mp3Window(83650, 48000, 24000, 41825)).toEqual([0, 83650]);
    // never past the end
    expect(mp3Window(900, 24000, 24000, 41825)).toEqual([0, 900]);
  });

  it("refuses audio with no header and unknown frames", () => {
    expect(() => new FrameParser().push(frame(3, new Uint8Array(4)))).toThrow();
    expect(() => new FrameParser().push(frame(2, new Uint8Array(4)))).toThrow();
    expect(() => new FrameParser().push(frame(9, new Uint8Array(4)))).toThrow();
  });

  it("starts at once on a fast voice and waits on a slow one", () => {
    const base = { bufferedMs: 1950, estTotalMs: 9900, receivedMs: 1950, done: false, sinceFirstChunkMs: 0 };
    // the Mac: about 10 times real time, so the rest takes under a second
    expect(canStartPlayback({ ...base, makeRate: 10 })).toBe(true);
    // a slow CPU: 1.5 times real time, 8 s of audio still to make
    expect(canStartPlayback({ ...base, makeRate: 1.5 })).toBe(false);
    expect(canStartPlayback({ ...base, makeRate: 1.5, bufferedMs: 8200, receivedMs: 8200 })).toBe(true);
    // never wait for ever
    expect(canStartPlayback({ ...base, makeRate: 0.5, sinceFirstChunkMs: MAX_BUFFER_WAIT_MS })).toBe(true);
    expect(canStartPlayback({ ...base, makeRate: 0.5, done: true })).toBe(true);
  });

  it("lights caption words as chunks arrive, then settles to the exact times", () => {
    const text = "Never guess in the dark. Ready to fly?";
    const first = [
      { word: "Never", startMs: 0, endMs: 300 },
      { word: "guess", startMs: 300, endMs: 600 },
      { word: "in", startMs: 600, endMs: 700 },
      { word: "the", startMs: 700, endMs: 800 },
      { word: "dark.", startMs: 800, endMs: 1300 },
    ];
    const part = alignWordsPartial(text, first, 3000);
    expect(part.map((w) => w.word)).toEqual(text.split(" "));
    expect(part[4]).toMatchObject({ startMs: 800, endMs: 1300 });
    expect(part[5].startMs).toBeGreaterThanOrEqual(1300); // not yet heard: spread after what is known
    const all = [...first, { word: "Ready", startMs: 1480, endMs: 1800 }, { word: "to", startMs: 1800, endMs: 1900 }, { word: "fly?", startMs: 1900, endMs: 2400 }];
    expect(alignWordsToText(text, all, 2400)[5]).toMatchObject({ word: "Ready", startMs: 1480 });
    expect(alignWordsPartial(text, all, 2400)[7]).toMatchObject({ word: "fly?", startMs: 1900 });
  });
});
