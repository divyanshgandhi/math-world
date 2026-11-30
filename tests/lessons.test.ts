import { describe, expect, it } from "vitest";
import { compileLesson, factsForLevel, levelOf, parseFactKey } from "../src/core";

const BANNED_JARGON = ["mirror", "twin", "squadron pod", "pods of", "half of 70", "half of 50", "half of 30"];

const REPRESENTATIVE_FACTS: Array<[number, number, string, string]> = [
  [0, 6, "zero", "anchors"],
  [6, 0, "zero", "anchors"],
  [1, 8, "one", "anchors"],
  [7, 1, "one", "anchors"],
  [2, 7, "double", "anchors"],
  [6, 10, "tens", "anchors"],
  [10, 4, "tens", "anchors"],
  [5, 7, "fives", "anchors"],
  [5, 8, "fives", "anchors"],
  [4, 7, "double-twice", "double-twice"],
  [6, 9, "near-ten", "near-ten"],
  [9, 7, "near-ten", "near-ten"],
  [3, 7, "add-one-row", "split-parts"],
  [6, 8, "add-one-row", "split-parts"],
  [7, 8, "split-at-five", "split-parts"],
  [8, 7, "split-at-five", "split-parts"],
  [7, 7, "split-at-five", "split-parts"],
  [8, 8, "split-at-five", "split-parts"],
  [6, 24, "place-value-1d", "place-value"],
  [14, 16, "area-2d", "place-value"],
  [4, 125, "place-value-1d", "place-value"],
];

function checkEquationsInStep(eq: string | undefined, context: string) {
  if (!eq || eq.includes("?")) return;
  const m = /^(\d+)\s*([×+−])\s*(\d+)\s*=\s*(\d+)$/.exec(eq.trim());
  if (!m) return;
  const x = Number(m[1]);
  const op = m[2];
  const y = Number(m[3]);
  const z = Number(m[4]);
  const expected = op === "×" ? x * y : op === "+" ? x + y : x - y;
  expect(z, `False equation "${eq}" in ${context}`).toBe(expected);
}

describe("Word-Synced Interactive Show Me How Lessons (Engagement Bar + 169-Fact Audit)", () => {
  it("compiles concise, jargon-free, WHY-first, You-Do-ending lessons across all strategies", () => {
    for (const [a, b, expectedStrategy, expectedSuperpower] of REPRESENTATIVE_FACTS) {
      const lesson = compileLesson(a, b);
      expect(lesson.strategy).toBe(expectedStrategy);
      expect(lesson.superpower).toBe(expectedSuperpower);
      expect(lesson.answer).toBe(a * b);
      expect(lesson.steps.length).toBeGreaterThanOrEqual(2);

      // Step 0 ALWAYS opens with WHY
      expect(lesson.steps[0].id).toBe("trick-intro");
      expect(lesson.steps[0].visual.kind).toBe("intro");

      // Closing step ALWAYS asks the child to enter the final answer themselves (You-Do)
      const last = lesson.steps[lesson.steps.length - 1];
      expect(last.ask?.isYouDo, `Last step for ${a}×${b} must be You-Do`).toBe(true);
      expect(last.ask?.answer).toBe(a * b);

      for (const step of lesson.steps) {
        expect(step.say.trim().length).toBeGreaterThan(8);
        expect(step.cues.length).toBeGreaterThanOrEqual(1);
        checkEquationsInStep(step.equation, `${a}×${b}/${step.id}`);
        const lower = `${step.say} ${step.equation ?? ""} ${step.ask?.prompt ?? ""}`.toLowerCase();
        for (const bad of BANNED_JARGON) {
          expect(lower, `Banned jargon "${bad}" found in ${a}×${b}`).not.toContain(bad);
        }
      }
    }
  });

  it("verifies ALL 169 facts (0..12 × 0..12) + all L4–L6 facts for true math, WHY-first, You-Do end & word length", () => {
    const allFacts: Array<[number, number]> = [];
    for (let a = 0; a <= 12; a++) {
      for (let b = 0; b <= 12; b++) {
        allFacts.push([a, b]);
      }
    }
    for (const lvl of [4, 5, 6]) {
      for (const f of factsForLevel(lvl)) {
        allFacts.push([f.a, f.b]);
      }
    }

    for (const [a, b] of allFacts) {
      const lesson = compileLesson(a, b);
      expect(lesson.answer).toBe(a * b);
      expect(lesson.steps[0].id).toBe("trick-intro");
      expect(lesson.steps[0].say.trim().length).toBeGreaterThan(20);

      const last = lesson.steps[lesson.steps.length - 1];
      expect(last.ask?.isYouDo, `${a}×${b} must end on You-Do`).toBe(true);
      expect(last.ask?.answer).toBe(a * b);

      for (const step of lesson.steps) {
        const wordCount = step.say.trim().split(/\s+/).length;
        expect(wordCount, `Step ${step.id} for ${a}×${b} too wordy (${wordCount}): "${step.say}"`).toBeLessThanOrEqual(30);
        checkEquationsInStep(step.equation, `${a}×${b}/${step.id}`);
      }
    }

    // Verify natural human wording on ×1 and ×0
    expect(compileLesson(1, 6).steps[0].say).toContain("Any number multiplied by 1 is that number itself");
    expect(compileLesson(0, 6).steps[0].say).toContain("Any number multiplied by zero is always zero");
  });

  it("includes an explicit Turn Beat whenever an array rotates (e.g. 10×4, 5×7, 7×8, 9×6)", () => {
    for (const [a, b] of [[10, 4], [5, 7], [7, 4], [9, 6], [7, 8]]) {
      const lesson = compileLesson(a, b);
      expect(
        lesson.steps.some((s) => s.id === "turn-array"),
        `Expected explicit turn-array beat for ${a}×${b}`
      ).toBe(true);
    }
    // Non-rotated 8×7 should NOT add a redundant turn beat
    expect(compileLesson(8, 7).steps.some((s) => s.id === "turn-array")).toBe(false);
  });

  it("tags We-Do anchor steps with prereqKey for FIRe & prerequisite gap detection", () => {
    const lesson6x8 = compileLesson(6, 8);
    expect(lesson6x8.steps.some((s) => s.ask?.prereqKey === "5x8")).toBe(true);

    const lesson4x7 = compileLesson(4, 7);
    expect(lesson4x7.steps.some((s) => s.ask?.prereqKey === "2x7")).toBe(true);

    const lesson6x9 = compileLesson(6, 9);
    expect(lesson6x9.steps.some((s) => s.ask?.prereqKey === "6x10")).toBe(true);

    const lesson6x24 = compileLesson(6, 24);
    expect(lesson6x24.steps.some((s) => s.ask?.prereqKey === "2x6")).toBe(true);
    expect(lesson6x24.steps.some((s) => s.ask?.prereqKey === "4x6")).toBe(true);
  });

  it("guarantees every L2 and L3 We-Do sub-step ONLY relies on strictly easier (lower-level) anchor facts", () => {
    for (const lvl of [2, 3]) {
      for (const f of factsForLevel(lvl)) {
        const lesson = compileLesson(f.a, f.b);
        for (const step of lesson.steps) {
          if (!step.ask?.prereqKey) continue;
          const p = parseFactKey(step.ask.prereqKey);
          expect(p).not.toBeNull();
          const prereqLvl = levelOf(p!.a, p!.b);
          expect(
            prereqLvl,
            `Lesson for ${f.a}×${f.b} (L${lvl}) asked for ${step.ask.prereqKey} (L${prereqLvl}), which is NOT strictly easier!`
          ).toBeLessThan(lvl);
        }
      }
    }

    const l8x7 = compileLesson(8, 7);
    expect(l8x7.steps.some((s) => s.ask?.answer === 40 && s.ask?.prereqKey === "5x8")).toBe(true);
    expect(l8x7.steps.some((s) => s.ask?.answer === 16 && s.ask?.prereqKey === "2x8")).toBe(true);
  });

  it("ALWAYS repeats the full WHY explanation on repeat views (never skips intro)", () => {
    const first = compileLesson(8, 7, { isFirstTimeTrick: true });
    const repeat = compileLesson(8, 7, { isFirstTimeTrick: false });

    expect(first.trickName).toBe("Split at 5");
    expect(repeat.trickName).toBe("Split at 5");
    expect(first.steps[0].id).toBe("trick-intro");
    expect(repeat.steps[0].id).toBe("trick-intro");
    expect(repeat.steps.length).toBe(first.steps.length);
  });
});
