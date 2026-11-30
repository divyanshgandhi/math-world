import { describe, expect, it } from "vitest";
import {
  buildPracticeChoices,
  buildPracticeDeck,
  classifyError,
  factKey,
  factsForLevel,
  foldEvents,
  levelOf,
  masteryBand,
  MathCoreSession,
  MAX_LEVEL,
  missRungFor,
  pickNextQuestion,
  type StoredEvent,
} from "../src/core";

function makeSolve(
  a: number,
  b: number,
  opts: {
    attempts?: number;
    usedLesson?: boolean;
    latencyMs?: number;
    isTransfer?: boolean;
    isAnchor?: boolean;
    mode?: "adaptive" | "practice";
    inputMode?: "typed" | "choice";
  } = {}
): StoredEvent {
  return {
    type: "attempt",
    payload: {
      a,
      b,
      guess: a * b,
      correct: true,
      attempts: opts.attempts ?? 1,
      usedLesson: opts.usedLesson ?? false,
      latencyMs: opts.latencyMs ?? 1800,
      isTransfer: opts.isTransfer ?? false,
      isAnchor: opts.isAnchor ?? false,
      mode: opts.mode ?? "adaptive",
      inputMode: opts.inputMode ?? "typed",
    },
  };
}

describe("Headless Core: Disjoint Levels, B-min+ Bayesian Frontier, FIRe & Flashcard Practice", () => {
  it("keeps every level pool 100% disjoint (Li ∩ Lj === ∅)", () => {
    const seen = new Map<string, number>();
    for (let lvl = 0; lvl <= MAX_LEVEL; lvl++) {
      const pool = factsForLevel(lvl);
      expect(pool.length).toBeGreaterThan(0);
      for (const f of pool) {
        const key = factKey(f.a, f.b);
        expect(seen.has(key), `Duplicate fact ${key} in L${lvl} and L${seen.get(key)}`).toBe(false);
        expect(levelOf(f.a, f.b)).toBe(lvl);
        seen.set(key, lvl);
      }
    }
  });

  it("never leaks ×10 or multiples of 10 outside L0/L1", () => {
    for (let lvl = 2; lvl <= MAX_LEVEL; lvl++) {
      for (const f of factsForLevel(lvl)) {
        expect(f.a % 10).not.toBe(0);
        expect(f.b % 10).not.toBe(0);
      }
    }
  });

  it("places struggling 3rd grader on L0/L1, steady/slow-accurate 4th grader on L3, and strong learner on L5/L6", () => {
    // 1. Struggling 3rd grader (misses L1+, gets L0 right)
    const evLow: StoredEvent[] = [];
    for (let step = 0; step < 8 && foldEvents(evLow).calibrating; step++) {
      const q = pickNextQuestion(foldEvents(evLow));
      const knows = q.level === 0;
      evLow.push(
        makeSolve(q.a, q.b, {
          attempts: knows ? 1 : 3,
          usedLesson: !knows,
          latencyMs: 12000,
        })
      );
    }
    expect(foldEvents(evLow).level).toBeLessThanOrEqual(1);

    // 2. Slow-but-accurate 4th grader (knows L0–L2 taking 11s each, struggles L3+)
    const evSlowMid: StoredEvent[] = [];
    for (let step = 0; step < 8 && foldEvents(evSlowMid).calibrating; step++) {
      const q = pickNextQuestion(foldEvents(evSlowMid));
      const knows = q.level < 3;
      evSlowMid.push(
        makeSolve(q.a, q.b, {
          attempts: knows ? 1 : 3,
          usedLesson: !knows,
          latencyMs: 11500, // Slow! Speed MUST NOT demote an accurate learner!
        })
      );
    }
    expect(foldEvents(evSlowMid).level).toBe(3);

    // 3. Strong learner (gets everything clean)
    const evFast: StoredEvent[] = [];
    for (let step = 0; step < 8 && foldEvents(evFast).calibrating; step++) {
      const q = pickNextQuestion(foldEvents(evFast));
      evFast.push(makeSolve(q.a, q.b, { attempts: 1, latencyMs: 1200 }));
    }
    expect(foldEvents(evFast).level).toBeGreaterThanOrEqual(5);
  });

  it("does NOT immediately demote on a single Show Me How when the learner passes the sister transfer", () => {
    const events: StoredEvent[] = [];
    // Calibrate to L3 cleanly
    for (let step = 0; step < 8 && foldEvents(events).calibrating; step++) {
      const q = pickNextQuestion(foldEvents(events));
      const knows = q.level < 3;
      events.push(makeSolve(q.a, q.b, { attempts: knows ? 1 : 3, usedLesson: !knows, latencyMs: 5000 }));
    }
    expect(foldEvents(events).level).toBe(3);

    const q1 = pickNextQuestion(foldEvents(events));
    events.push({ type: "lesson_done", payload: { a: q1.a, b: q1.b, strategy: q1.strategy, completedFull: true } });
    events.push(makeSolve(q1.a, q1.b, { attempts: 2, usedLesson: true, latencyMs: 12000 }));
    expect(foldEvents(events).level).toBe(3);

    const q2 = pickNextQuestion(foldEvents(events));
    expect(q2.isTransfer).toBe(true);
    events.push(makeSolve(q2.a, q2.b, { attempts: 1, latencyMs: 4000, isTransfer: true }));
    expect(foldEvents(events).level).toBe(3);
  });

  it("escapes the help-trap & steps DOWN when a learner hits a genuine wall (3 consecutive struggles even with lessons)", () => {
    const events: StoredEvent[] = [];
    for (let step = 0; step < 8 && foldEvents(events).calibrating; step++) {
      const q = pickNextQuestion(foldEvents(events));
      events.push(makeSolve(q.a, q.b, { attempts: 1, latencyMs: 1200 }));
    }
    const startLvl = foldEvents(events).level;
    expect(startLvl).toBeGreaterThanOrEqual(4);

    // Learner repeatedly fails & uses lessons -> MUST step down (no help-trap!)
    for (let i = 0; i < 4; i++) {
      const q = pickNextQuestion(foldEvents(events));
      events.push({ type: "lesson_done", payload: { a: q.a, b: q.b, strategy: q.strategy, completedFull: true } });
      events.push(makeSolve(q.a, q.b, { attempts: 3, usedLesson: true, latencyMs: 25000, isAnchor: q.isAnchor }));
    }
    const after = foldEvents(events);
    expect(after.level).toBeLessThan(startLvl);
  });

  it("enforces strict levelOf(q) === state.level (and state.level - 1 for anchor) across 300 mixed adaptive steps", () => {
    const events: StoredEvent[] = [];
    for (let i = 0; i < 300; i++) {
      const state = foldEvents(events);
      const q = pickNextQuestion(state);
      if (!state.calibrating) {
        if (q.isAnchor) {
          expect(q.level).toBe(state.level - 1);
          expect(levelOf(q.a, q.b)).toBe(state.level - 1);
        } else {
          expect(q.level).toBe(state.level);
          expect(levelOf(q.a, q.b), `Leak at step ${i}: ${q.a}×${q.b} in L${state.level}`).toBe(state.level);
        }
      }
      const strugglePhase = Math.floor(i / 7) % 2 === 1;
      if (strugglePhase && i % 2 === 0) {
        events.push({ type: "lesson_done", payload: { a: q.a, b: q.b, strategy: q.strategy, completedFull: true } });
      }
      events.push(
        makeSolve(q.a, q.b, {
          attempts: strugglePhase ? 3 : 1,
          usedLesson: strugglePhase && i % 2 === 0,
          latencyMs: strugglePhase ? 18000 : 1200,
          isTransfer: q.isTransfer,
          isAnchor: q.isAnchor,
        })
      );
    }
  });

  it("applies FIRe upward implicit credit on clean multi-digit solves (6×24 credits 6×4 & 2×6)", () => {
    const state = foldEvents([makeSolve(6, 24, { attempts: 1, latencyMs: 4000 })]);
    expect(state.facts["4x6"]).toBeDefined();
    expect(state.facts["4x6"].m).toBeGreaterThan(0.25);
    expect(state.facts["2x6"]).toBeDefined();
    expect(state.facts["2x6"].m).toBeGreaterThan(0.25);
    expect(state.strategies["place-value"].seen).toBe(1);
  });

  it("flags a prerequisite gap on a missed We-Do anchor (6×5 inside 6×8) and clears it when mastered", () => {
    const events: StoredEvent[] = [
      {
        type: "we_do_attempt",
        payload: {
          parentKey: "6x8",
          stepId: "j1-2",
          prereqKey: "5x6",
          expected: 30,
          guess: 25,
          correct: false,
          latencyMs: 3200,
        },
      },
      {
        type: "we_do_attempt",
        payload: {
          parentKey: "6x8",
          stepId: "j1-2",
          prereqKey: "5x6",
          expected: 30,
          guess: 30,
          correct: true,
          latencyMs: 2400,
        },
      },
    ];
    const flagged = foldEvents(events);
    expect(flagged.prereqGaps).toContain("5x6");
    expect(flagged.facts["5x6"].m).toBeLessThan(0.25);

    const deck = buildPracticeDeck(flagged, 5, 42);
    expect(deck.length).toBe(5);
    expect(deck[0].key).toBe("5x6");
    expect(deck[0].isPrereqGap).toBe(true);

    events.push(makeSolve(5, 6, { attempts: 1, latencyMs: 1800, mode: "practice", inputMode: "typed" }));
    expect(foldEvents(events).prereqGaps).not.toContain("5x6");
  });

  it("turns a fact Green (Mastered) after exactly 5 fast quick-tap choice answers in Practice", () => {
    const events: StoredEvent[] = [];
    events.push(makeSolve(7, 8, { attempts: 2, usedLesson: true, latencyMs: 9000 }));
    expect(masteryBand(foldEvents(events).facts["7x8"])).toBe("practicing");

    for (let tap = 1; tap <= 4; tap++) {
      events.push(makeSolve(7, 8, { attempts: 1, latencyMs: 1400, mode: "practice", inputMode: "choice" }));
      expect(masteryBand(foldEvents(events).facts["7x8"])).not.toBe("mastered");
    }

    events.push(makeSolve(7, 8, { attempts: 1, latencyMs: 1400, mode: "practice", inputMode: "choice" }));
    expect(masteryBand(foldEvents(events).facts["7x8"])).toBe("mastered");
  });

  it("generates 4 unique diagnostic quick-answer options containing the exact answer", () => {
    for (const [a, b] of [[0, 6], [1, 8], [3, 4], [5, 7], [6, 9], [7, 8], [6, 24], [14, 16]]) {
      const choices = buildPracticeChoices(a, b, 7);
      expect(choices.length).toBe(4);
      expect(new Set(choices).size).toBe(4);
      expect(choices).toContain(a * b);
      for (const c of choices) expect(c).toBeGreaterThanOrEqual(0);
    }
  });

  it("escalates the progressive miss ladder cleanly (none -> hint -> choices -> lesson)", () => {
    expect(missRungFor(0)).toBe("none");
    expect(missRungFor(1)).toBe("hint");
    expect(missRungFor(2)).toBe("choices");
    expect(missRungFor(3)).toBe("lesson");
    expect(missRungFor(5)).toBe("lesson");
  });

  it("runs an end-to-end headless MathCoreSession across battle, Show Me How, and 5-card flashcards", () => {
    const emitted: StoredEvent[] = [];
    const session = new MathCoreSession({ onEmitEvent: (ev) => emitted.push(ev) });

    const round = session.startPractice(5, 123);
    expect(round.cards.length).toBe(5);
    expect(session.getSnapshot().mode).toBe("practice");

    for (let i = 0; i < 5; i++) {
      const snap = session.getSnapshot();
      const card = snap.practice!.cards[snap.practice!.index];
      const out = session.recordPracticeAttempt({
        guess: card.a * card.b,
        attempts: 1,
        usedLesson: false,
        latencyMs: 1300,
        inputMode: "choice",
      });
      expect(out?.correct).toBe(true);
    }

    const doneSnap = session.getSnapshot();
    expect(doneSnap.practice?.done).toBe(true);
    expect(doneSnap.practice?.correctFirstTry).toBe(5);
    expect(emitted.length).toBe(5);
    expect(doneSnap.state.calibrating).toBe(true);
  });

  it("builds a single-table focused 5-card flashcard deck when focusTable is passed", () => {
    const deck7 = buildPracticeDeck(foldEvents([]), 5, 19, 7);
    expect(deck7.length).toBe(5);
    for (const card of deck7) {
      expect(card.a).toBe(7);
      expect(card.b).toBeGreaterThanOrEqual(1);
      expect(card.b).toBeLessThanOrEqual(10);
      expect(card.choices).toContain(card.a * card.b);
    }
  });

  it("diagnoses common student errors cleanly with exact numeric gap and zero row/column jargon", () => {
    const added = classifyError(6, 8, 14);
    expect(added.kind).toBe("added_instead");
    expect(added.tutorLine).toBe("Careful! 14 is 6 plus 8, you have to multiply! You need 34 more.");

    const pvOver = classifyError(6, 8, 480);
    expect(pvOver.kind).toBe("place_value");
    expect(pvOver.tutorLine).toBe("Almost! Check the zero at the end, that's 432 extra.");

    const pvUnder = classifyError(6, 10, 6);
    expect(pvUnder.kind).toBe("place_value");
    expect(pvUnder.tutorLine).toBe("Almost! Check the zero at the end, you need 54 more.");

    const closeLow = classifyError(6, 8, 46);
    expect(closeLow.kind).toBe("close_low");
    expect(closeLow.tutorLine).toBe("So close! You need 2 more.");

    const closeHigh = classifyError(6, 8, 50);
    expect(closeHigh.kind).toBe("close_high");
    expect(closeHigh.tutorLine).toBe("So close! That's 2 extra, try 2 less.");

    const tooLow = classifyError(6, 8, 30);
    expect(tooLow.kind).toBe("too_low");
    expect(tooLow.tutorLine).toBe("Too small! You need 18 more.");

    const tooHigh = classifyError(6, 8, 70);
    expect(tooHigh.kind).toBe("too_high");
    expect(tooHigh.tutorLine).toBe("Too big! That's 22 extra, try a smaller number.");

    for (const sample of [added, pvOver, pvUnder, closeLow, closeHigh, tooLow, tooHigh]) {
      expect(sample.tutorLine).not.toMatch(/[—–-]/);
    }
  });

  it("gives different cadets distinct randomized starting calibration probes and gates L4 for slow L2/L3 solves", () => {
    const firstKeys = new Set<string>();
    for (let i = 1; i <= 12; i++) {
      const s = new MathCoreSession({ seed: `cadet-${i}` });
      const q = s.getSnapshot().question;
      expect(q.level).toBe(2);
      firstKeys.add(`${q.a}x${q.b}`);
    }
    expect(firstKeys.size).toBeGreaterThanOrEqual(4);

    // Slow L2 (20s) + slow L3 (45s) MUST NOT jump straight to L4 (2d × 1d) on Question #3!
    const slowLog: StoredEvent[] = [];
    const q1 = pickNextQuestion(foldEvents(slowLog), 101);
    slowLog.push(makeSolve(q1.a, q1.b, { attempts: 1, latencyMs: 20_000 }));
    const q2 = pickNextQuestion(foldEvents(slowLog), 101);
    expect(q2.level).toBe(3);
    slowLog.push(makeSolve(q2.a, q2.b, { attempts: 1, latencyMs: 45_000 }));
    const q3 = pickNextQuestion(foldEvents(slowLog), 101);
    expect(q3.level).toBe(3);

    // Effortless L2 (7s) + effortless L3 (6s) DOES fast-track straight to L4 on Question #3!
    const fastLog: StoredEvent[] = [];
    const fq1 = pickNextQuestion(foldEvents(fastLog), 101);
    fastLog.push(makeSolve(fq1.a, fq1.b, { attempts: 1, latencyMs: 7_000 }));
    const fq2 = pickNextQuestion(foldEvents(fastLog), 101);
    expect(fq2.level).toBe(3);
    fastLog.push(makeSolve(fq2.a, fq2.b, { attempts: 1, latencyMs: 6_000 }));
    const fq3 = pickNextQuestion(foldEvents(fastLog), 101);
    expect(fq3.level).toBe(4);
  });
});
