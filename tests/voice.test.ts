import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifyError } from "@/core";
import { bakedInventory, HINT_GAP_MAX, hintInventory, voiceInventory } from "@/infra/voiceInventory";
import { alignWordsToText, AUTO_LESSON_LINE, BRIEFING_LINES, RETRY_LINE, voiceKey } from "@/infra/voiceText";
import { KOKORO_PROVIDER, KOKORO_SPEED, KOKORO_VOICE, normalizeSpokenMath } from "@/server/voice";

const VOICE_DIR = path.join(process.cwd(), "public", "voice");
const manifest = JSON.parse(readFileSync(path.join(VOICE_DIR, "manifest.json"), "utf8")) as {
  provider: string;
  speed?: number;
  voice: string;
  rate: string;
  lines: Record<string, { src: string; ms: number; words: { w: string; s: number; e: number }[] }>;
};

describe("voice key", () => {
  it("trims and collapses spaces, and is stable", () => {
    expect(voiceKey("  Nice   shot!\n")).toBe("Nice shot!");
    expect(voiceKey(voiceKey("a  b"))).toBe("a b");
  });
});

describe("spoken text", () => {
  it("turns symbols into words the same way for live and recorded lines", () => {
    expect(normalizeSpokenMath("What is 6 × 7?")).toBe("What is 6 times 7?");
    expect(normalizeSpokenMath("6 × 7 = 42")).toBe("6 times 7 equals 42");
    expect(normalizeSpokenMath("Easy — just double it")).toBe("Easy, just double it");
  });
  it("speaks the recorded voice's settings as chosen", () => {
    expect(KOKORO_VOICE).toBe("af_heart,af_heart,af_kore");
    expect(KOKORO_SPEED).toBe(0.95);
  });
});

describe("recorded lines (no network)", () => {
  const inventory = bakedInventory();

  it("lists the shell lines and a good number of lesson lines", () => {
    for (const l of [...BRIEFING_LINES, AUTO_LESSON_LINE, RETRY_LINE]) expect(inventory.has(voiceKey(l))).toBe(true);
    expect(inventory.size).toBeGreaterThan(500);
  });

  it("has a clip for every line (if this fails, run: bun run voice:bake)", () => {
    const missing = [...inventory.keys()].filter((t) => {
      const e = manifest.lines[t];
      return !e || !existsSync(path.join(VOICE_DIR, path.basename(e.src))) || statSync(path.join(VOICE_DIR, path.basename(e.src))).size < 800;
    });
    expect(missing.slice(0, 5)).toEqual([]);
  });

  it("has sane timings for every line", () => {
    for (const [text, e] of Object.entries(manifest.lines)) {
      expect(e.ms, text).toBeGreaterThan(300);
      expect(e.words.length, text).toBeGreaterThan(0);
      let prev = -1;
      for (const w of e.words) {
        expect(w.s).toBeGreaterThanOrEqual(prev);
        expect(w.e).toBeGreaterThanOrEqual(w.s);
        prev = w.s;
      }
    }
  });

  it("records with the Kokoro voice settings", () => {
    expect(manifest.provider).toBe(KOKORO_PROVIDER);
    expect(manifest.voice).toBe(KOKORO_VOICE);
    expect(manifest.speed).toBe(KOKORO_SPEED);
  });

  it("keeps no clip nobody asks for", () => {
    const used = new Set(Object.values(manifest.lines).map((l) => path.basename(l.src)));
    const extra = readdirSync(VOICE_DIR).filter((f) => f.endsWith(".mp3") && !used.has(f));
    expect(extra).toEqual([]);
  });

  it("records the hints a child can trigger, word for word from classifyError", () => {
    const hints = hintInventory();
    for (const [a, b, guess] of [[6, 7, 13], [6, 7, 420], [6, 7, 4], [6, 7, 41], [6, 7, 40], [6, 7, 60], [12, 14, 100], [3, 124, 300]] as const) {
      const line = voiceKey(classifyError(a, b, guess).tutorLine);
      expect(hints.has(line) || Math.abs(guess - a * b) > HINT_GAP_MAX, line).toBe(true);
      if (Math.abs(guess - a * b) <= HINT_GAP_MAX) expect(inventory.has(line), line).toBe(true);
    }
  });

  it("leaves a hint with a gap past the recorded range to /api/voice", () => {
    expect(inventory.has(voiceKey(classifyError(6, 7, 1000).tutorLine))).toBe(false);
    expect(inventory.has(voiceKey(classifyError(6, 7, 200).tutorLine))).toBe(false);
    expect(voiceInventory().has(voiceKey(classifyError(6, 7, 13).tutorLine))).toBe(false);
  });

  it("covers every gap up to the limit, both ways", () => {
    for (let gap = 1; gap <= HINT_GAP_MAX; gap++) {
      expect(inventory.has(voiceKey(`${gap <= 5 ? "So close! You need" : "Too small! You need"} ${gap} more.`)), `low ${gap}`).toBe(true);
      expect(
        inventory.has(voiceKey(gap <= 5 ? `So close! That's ${gap} extra, try ${gap} less.` : `Too big! That's ${gap} extra, try a smaller number.`)),
        `high ${gap}`
      ).toBe(true);
    }
  });
});

describe("shell speech", () => {
  it("never speaks a quoted constant that is not recorded", () => {
    const dir = path.join(process.cwd(), "src", "shells", "space-2d");
    const inventory = bakedInventory();
    const call = /sound\.(?:speakNow|prepareSpeech)\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g;
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".tsx"))) {
      const src = readFileSync(path.join(dir, f), "utf8");
      for (const m of src.matchAll(call)) {
        expect(inventory.has(voiceKey(m[2])), `${f}: ${m[2]}`).toBe(true);
      }
    }
  });
});

describe("caption timing", () => {
  it("gives every caption word its own timing, for every recorded line", () => {
    let spread = 0;
    for (const [text, line] of Object.entries(manifest.lines)) {
      const tokens = text.split(/\s+/).filter(Boolean);
      const words = alignWordsToText(
        text,
        line.words.map((w) => ({ word: w.w, startMs: w.s, endMs: w.e })),
        line.ms
      );
      expect(words.map((w) => w.word)).toEqual(tokens);
      for (let i = 1; i < words.length; i++) expect(words[i].startMs).toBeGreaterThanOrEqual(words[i - 1].startMs);
      // An even spread means the words could not be matched; the baked lines should all match.
      if (tokens.length > 2 && words[1].startMs === Math.round((1 / tokens.length) * line.ms) && words[0].startMs === 0) spread++;
    }
    expect(spread).toBe(0);
  });

  it("lights the right words on the briefing line that the voice merges", () => {
    const text = BRIEFING_LINES[0];
    const line = manifest.lines[text];
    const words = alignWordsToText(
      text,
      line.words.map((w) => ({ word: w.w, startMs: w.s, endMs: w.e })),
      line.ms
    );
    const at = (token: string, nth = 0) => words.filter((w) => w.word === token)[nth];
    // "That's" starts after "row." and "ships" is heard before "in each row."
    expect(at("ships").startMs).toBeLessThan(at("in", 1).startMs);
    expect(at("That's").startMs).toBeGreaterThanOrEqual(at("row.", 0).endMs - 1);
    expect(at("times").startMs).toBeGreaterThan(at("That's").startMs);
  });

  it("handles symbols the voice says as words, and marks that are not spoken", () => {
    const w = alignWordsToText("Add 1 + 2 = ?", [
      { word: "Add", startMs: 0, endMs: 100 },
      { word: "1", startMs: 100, endMs: 200 },
      { word: "plus", startMs: 200, endMs: 300 },
      { word: "2", startMs: 300, endMs: 400 },
      { word: "equals", startMs: 400, endMs: 500 },
    ], 500);
    expect(w.map((x) => x.word)).toEqual(["Add", "1", "+", "2", "=", "?"]);
    expect(w[2].startMs).toBe(200);
    expect(w[4].startMs).toBe(400);
    expect(w[5].endMs).toBe(w[5].startMs);
  });
});
