import { describe, expect, it } from "vitest";
import { foldEvents, levelOf, pickNextQuestion, type StoredEvent } from "../src/core";

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

interface ChildPersona {
  name: string;
  trueFrontier: number;
  latencyMs: number;
  learnsAfterLessons?: boolean;
  /** Probability of clean answer when q.level < frontier, === frontier, > frontier */
  pKnown: number;
  pFrontier: number;
  pHard: number;
}

function simulateChild(persona: ChildPersona, questions: number, seed: number) {
  const rng = makeRng(seed);
  const events: StoredEvent[] = [];
  let frontier = persona.trueFrontier;
  let lessonsAtFrontier = 0;
  let onLevel = 0;
  let tooHard = 0;
  let postCalCount = 0;
  let maxLevelJump = 0;

  for (let i = 0; i < questions; i++) {
    const state = foldEvents(events);
    const q = pickNextQuestion(state);

    if (!state.calibrating && !q.isAnchor) {
      postCalCount++;
      if (q.level === frontier) onLevel++;
      else if (q.level > frontier) tooHard++;
    }

    const pClean =
      q.level < frontier ? persona.pKnown : q.level === frontier ? persona.pFrontier : persona.pHard;
    const roll = rng();

    let attempts = 1;
    let usedLesson = false;
    if (roll < pClean) {
      attempts = 1;
    } else if (roll < pClean + 0.18) {
      attempts = 2;
    } else {
      attempts = 3;
      usedLesson = rng() < 0.65;
    }

    if (usedLesson) {
      events.push({
        type: "lesson_done",
        payload: { a: q.a, b: q.b, strategy: q.strategy, completedFull: true, introShown: true },
      });
      if (persona.learnsAfterLessons && q.level === frontier) {
        lessonsAtFrontier++;
        if (lessonsAtFrontier >= 2 && frontier < 6) {
          frontier += 1;
          lessonsAtFrontier = 0;
        }
      }
    }

    events.push({
      type: "attempt",
      payload: {
        a: q.a,
        b: q.b,
        guess: q.a * q.b,
        correct: true,
        attempts,
        usedLesson,
        latencyMs: persona.latencyMs,
        isTransfer: q.isTransfer,
        isAnchor: q.isAnchor,
        mode: "adaptive",
        inputMode: "typed",
      },
    });

    const nextState = foldEvents(events);
    if (!state.calibrating && !nextState.calibrating) {
      maxLevelJump = Math.max(maxLevelJump, Math.abs(nextState.level - state.level));
    }
  }

  const finalState = foldEvents(events);
  return {
    finalLevel: finalState.level,
    expectedFrontier: frontier,
    onLevelRate: postCalCount > 0 ? onLevel / postCalCount : 0,
    tooHardRate: postCalCount > 0 ? tooHard / postCalCount : 0,
    maxLevelJump,
  };
}

describe("Simulated-Child Levelling Lab (B-min+ Frontier Verification)", () => {
  it("keeps slow-but-accurate, struggling, steady, and advanced simulated children on level with zero multi-level jumps", () => {
    const personas: ChildPersona[] = [
      { name: "struggling-L1", trueFrontier: 1, latencyMs: 9500, pKnown: 0.9, pFrontier: 0.45, pHard: 0.08 },
      { name: "slow-accurate-L3", trueFrontier: 3, latencyMs: 14000, pKnown: 0.92, pFrontier: 0.55, pHard: 0.12 },
      { name: "steady-L4", trueFrontier: 4, latencyMs: 6000, pKnown: 0.92, pFrontier: 0.55, pHard: 0.1 },
      { name: "strong-L6", trueFrontier: 6, latencyMs: 2500, pKnown: 0.95, pFrontier: 0.85, pHard: 0.85 },
      { name: "learns-from-lessons", trueFrontier: 2, latencyMs: 5500, learnsAfterLessons: true, pKnown: 0.92, pFrontier: 0.5, pHard: 0.1 },
    ];

    let totalOnLevel = 0;
    let totalTooHard = 0;
    let runs = 0;

    for (const persona of personas) {
      for (const seed of [11, 29, 47, 83, 101]) {
        const res = simulateChild(persona, 40, seed);
        expect(res.maxLevelJump, `${persona.name} jumped >1 level post-calibration`).toBeLessThanOrEqual(1);
        expect(
          Math.abs(res.finalLevel - res.expectedFrontier),
          `${persona.name} (seed ${seed}) ended at L${res.finalLevel}, expected ~L${res.expectedFrontier}`
        ).toBeLessThanOrEqual(1);
        totalOnLevel += res.onLevelRate;
        totalTooHard += res.tooHardRate;
        runs++;
      }
    }

    const avgOnLevel = totalOnLevel / runs;
    const avgTooHard = totalTooHard / runs;
    expect(avgOnLevel).toBeGreaterThanOrEqual(0.68);
    expect(avgTooHard).toBeLessThanOrEqual(0.2);
  });

  it("stays 100% deterministic and invariant-safe across 300 fuzzed random sessions", () => {
    for (let s = 1; s <= 300; s++) {
      const rng = makeRng(s * 997);
      const log: StoredEvent[] = [];
      for (let step = 0; step < 25; step++) {
        const st = foldEvents(log);
        const q = pickNextQuestion(st);
        if (!st.calibrating) {
          const expectedLvl = q.isAnchor ? st.level - 1 : st.level;
          expect(levelOf(q.a, q.b)).toBe(expectedLvl);
        }
        const r = rng();
        if (r < 0.15) {
          log.push({
            type: "we_do_attempt",
            payload: { prereqKey: "2x6", correct: rng() < 0.5 },
          });
        }
        if (r < 0.25) {
          log.push({
            type: "lesson_done",
            payload: { a: q.a, b: q.b, strategy: q.strategy, completedFull: true, introShown: true },
          });
        }
        log.push({
          type: "attempt",
          payload: {
            a: q.a,
            b: q.b,
            guess: rng() < 0.8 ? q.a * q.b : q.a * q.b + 1,
            correct: rng() < 0.8,
            attempts: rng() < 0.6 ? 1 : rng() < 0.8 ? 2 : 3,
            usedLesson: r < 0.25,
            latencyMs: Math.round(500 + rng() * 20000),
            isTransfer: q.isTransfer,
            isAnchor: q.isAnchor,
            mode: rng() < 0.15 ? "practice" : "adaptive",
            inputMode: rng() < 0.2 ? "choice" : "typed",
          },
        });
      }
      // Replay determinism: folding the same log twice yields byte-identical state
      expect(foldEvents(log)).toEqual(foldEvents([...log]));
    }
  });
});
