/**
 * Every line the game can say without knowing the child's numbers, built from the code that says them.
 * Used by scripts/bake-voice.ts and by the tests. Wrong-answer hints (errors.ts) are here too, for every guess a
 * child is likely to make: see hintInventory. A hint with a gap past HINT_GAP_MAX is the only thing spoken live.
 * Question prompts ("Box 2: 10 × 9 = ?") are on screen only: the step's own line already says what to do.
 */
import { classifyError, compileLesson, factsForLevel, MAX_LEVEL, type ErrorKind } from "@/core";
import { SHELL_LINES, voiceKey } from "./voiceText";

/** line (as the client asks for it) -> where it comes from (for the bake report). */
export function voiceInventory(): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  const add = (text: string | undefined, source: string) => {
    if (!text) return;
    const key = voiceKey(text);
    if (!key) return;
    (out.get(key) ?? out.set(key, new Set()).get(key)!).add(source);
  };

  for (const line of SHELL_LINES) add(line, "shell");

  for (let level = 0; level <= MAX_LEVEL; level++) {
    for (const { a, b } of factsForLevel(level)) {
      // Both orders and both first-time flags, so a fact reached any way round is covered.
      for (const [x, y] of [[a, b], [b, a]] as const) {
        for (const isFirstTimeTrick of [true, false]) {
          const lesson = compileLesson(x, y, { isFirstTimeTrick });
          for (const step of lesson.steps) {
            add(step.say, `lesson L${level}`);
            add(step.ask?.hint, `lesson L${level}`);
          }
        }
      }
    }
  }
  return new Map([...out].map(([k, v]) => [k, [...v].sort()]));
}

/** Hints are recorded for every gap up to this size. A bigger gap is spoken live (the bake cannot cover every number). */
export const HINT_GAP_MAX = 120;

/**
 * The wrong-answer hints that can be known ahead of time. Every text comes from classifyError itself, called with
 * the guess that triggers it, so what is recorded is word for word what the game shows.
 *  - for every fact the scheduler can serve, in both orders: added_instead (guess = a + b) and place_value
 *    (guess = answer x 10, and guess = answer / 10 rounded down);
 *  - close_low and close_high for gaps 1 to 5, too_low and too_high for gaps 6 to HINT_GAP_MAX. Those four read the
 *    same for any fact, so one fact that can produce each gap is used.
 */
export function hintInventory(): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  const add = (text: string, source: string) => {
    const key = voiceKey(text);
    (out.get(key) ?? out.set(key, new Set()).get(key)!).add(source);
  };
  const facts: [number, number][] = [];
  for (let level = 0; level <= MAX_LEVEL; level++) {
    for (const { a, b } of factsForLevel(level)) facts.push([a, b], [b, a]);
  }

  for (const [a, b] of facts) {
    const answer = a * b;
    for (const guess of [a + b, answer * 10, Math.floor(answer / 10)]) {
      if (guess === answer || guess < 0) continue;
      const fb = classifyError(a, b, guess);
      if (fb.kind === "added_instead" || fb.kind === "place_value") add(fb.tutorLine, `hint ${fb.kind}`);
    }
  }

  const wanted = (gap: number, high: boolean): ErrorKind =>
    gap <= 5 ? (high ? "close_high" : "close_low") : high ? "too_high" : "too_low";
  for (const high of [false, true]) {
    for (let gap = 1; gap <= HINT_GAP_MAX; gap++) {
      const kind = wanted(gap, high);
      let found = false;
      for (const [a, b] of facts) {
        const guess = a * b + (high ? gap : -gap);
        if (guess < 0) continue;
        const fb = classifyError(a, b, guess);
        if (fb.kind !== kind) continue;
        add(fb.tutorLine, `hint ${kind}`);
        found = true;
        break;
      }
      if (!found) throw new Error(`No fact can produce a ${kind} hint with gap ${gap}`);
    }
  }
  return new Map([...out].map(([k, v]) => [k, [...v].sort()]));
}

/** Every line that is recorded: the lessons and shell lines, then the hints. */
export function bakedInventory(): Map<string, string[]> {
  const all = voiceInventory();
  for (const [k, v] of hintInventory()) all.set(k, [...(all.get(k) ?? []), ...v].sort());
  return all;
}
