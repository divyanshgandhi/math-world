import { buildPracticeChoices } from "./choices";
import { factKey, levelMeta, selectStrategy, type Fact } from "./curriculum";
import { classifyError, type ErrorFeedback } from "./errors";
import { foldEvents, type GameState, type StoredEvent } from "./fold";
import { compileLesson, type CompiledLesson } from "./lessons";
import { masteryBand } from "./mastery";
import {
  buildPracticeDeck,
  getWeakSpotKeys,
  pickNextQuestion,
  type NextQuestion,
  type PracticeCard,
} from "./scheduler";

export type SessionMode = "adaptive" | "practice";

/** Progressive miss ladder: 0=open, 1=hint, 2=4 smart choices, 3+=auto Show me how. */
export type MissRung = "none" | "hint" | "choices" | "lesson";

export function missRungFor(missesOnQuestion: number): MissRung {
  if (missesOnQuestion <= 0) return "none";
  if (missesOnQuestion === 1) return "hint";
  if (missesOnQuestion === 2) return "choices";
  return "lesson";
}

export interface PracticeRoundState {
  cards: PracticeCard[];
  index: number;
  correctFirstTry: number;
  improvedKeys: string[];
  greenedKeys: string[];
  done: boolean;
  focusTable?: number;
}

export interface CoreSnapshot {
  mode: SessionMode;
  state: GameState;
  question: NextQuestion;
  questionChoices: number[];
  practice: PracticeRoundState | null;
  weakSpotCount: number;
  activeLesson: CompiledLesson | null;
}

export interface SubmitOutcome {
  correct: boolean;
  answer: number;
  feedback?: ErrorFeedback;
  levelChange?: GameState["lastLevelChange"];
  event: StoredEvent;
  levelName?: string;
}

export interface MathCoreSessionOptions {
  initialEvents?: StoredEvent[];
  onEmitEvent?: (event: StoredEvent) => void;
  makeId?: () => string;
  seed?: string | number;
}

function hashSeed(seed: string | number | undefined): number {
  if (seed === undefined) return 0;
  if (typeof seed === "number" && Number.isFinite(seed)) return Math.abs(Math.floor(seed)) >>> 0;
  const s = String(seed);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/**
 * Pure, zero-UI Pedagogical Core Controller (`MathCoreSession`).
 * Uses zero browser/wall-clock globals inside `src/core/` so the entire core layer stays 100% deterministic.
 */
export class MathCoreSession {
  private events: StoredEvent[];
  private onEmitEvent?: (ev: StoredEvent) => void;
  private makeId: () => string;
  private salt: number;
  private seq = 0;
  private mode: SessionMode = "adaptive";
  private practice: PracticeRoundState | null = null;
  private activeLesson: CompiledLesson | null = null;
  private listeners = new Set<() => void>();

  constructor(opts: MathCoreSessionOptions = {}) {
    this.events = [...(opts.initialEvents ?? [])];
    this.onEmitEvent = opts.onEmitEvent;
    this.makeId = opts.makeId ?? (() => `evt-${++this.seq}-${this.events.length}`);
    this.salt = hashSeed(opts.seed);
  }

  /** Sets a per-player deterministic seed so every cadet sees a fresh question sequence. */
  setSeed(seed: string | number | undefined) {
    const next = hashSeed(seed);
    if (next !== this.salt) {
      this.salt = next;
      this.notify();
    }
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify() {
    this.listeners.forEach((fn) => fn());
  }

  replaceEvents(events: StoredEvent[]) {
    this.events = [...events];
    this.mode = "adaptive";
    this.practice = null;
    this.activeLesson = null;
    this.notify();
  }

  private pushEvent(type: StoredEvent["type"], payload: Record<string, unknown>): StoredEvent {
    const ev: StoredEvent = { type, payload, clientId: this.makeId() };
    this.events = [...this.events, ev];
    this.onEmitEvent?.(ev);
    return ev;
  }

  getState(): GameState {
    return foldEvents(this.events);
  }

  getSnapshot(): CoreSnapshot {
    const state = this.getState();
    const question = pickNextQuestion(state, this.salt);
    const questionChoices = buildPracticeChoices(question.a, question.b, state.totalSolved + 17 + (this.salt % 997));
    return {
      mode: this.mode,
      state,
      question,
      questionChoices,
      practice: this.practice,
      weakSpotCount: getWeakSpotKeys(state).length,
      activeLesson: this.activeLesson,
    };
  }

  /** Start a focused 5-card Weak-Spot (or single-table) Flashcard Practice round. */
  startPractice(count = 5, seed = 1, focusTable?: number): PracticeRoundState {
    const state = this.getState();
    const cards = buildPracticeDeck(state, count, seed + state.totalSolved * 31, focusTable);
    this.mode = "practice";
    this.activeLesson = null;
    this.practice = {
      cards,
      index: 0,
      correctFirstTry: 0,
      improvedKeys: [],
      greenedKeys: [],
      done: cards.length === 0,
      focusTable,
    };
    this.notify();
    return this.practice;
  }

  exitPractice() {
    this.mode = "adaptive";
    this.practice = null;
    this.activeLesson = null;
    this.notify();
  }

  /** Opens word-synced Show Me How — ALWAYS opens with WHY in full every time! */
  startShowMeHow(fact?: Fact): CompiledLesson {
    const state = this.getState();
    let target: Fact;
    if (fact) {
      target = fact;
    } else if (this.mode === "practice" && this.practice && !this.practice.done) {
      const card = this.practice.cards[this.practice.index];
      target = { a: card.a, b: card.b };
    } else {
      const q = pickNextQuestion(state, this.salt);
      target = { a: q.a, b: q.b };
    }
    const strategy = selectStrategy(target.a, target.b);
    const isFirstTimeTrick = !state.seenStrategies.includes(strategy);
    this.activeLesson = compileLesson(target.a, target.b, { isFirstTimeTrick });
    this.notify();
    return this.activeLesson;
  }

  exitShowMeHow() {
    this.activeLesson = null;
    this.notify();
  }

  /** Logs an intermediate We-Do check — updates prerequisite gaps & FIRe telemetry. */
  recordWeDoAttempt(opts: {
    parentKey: string;
    stepId: string;
    prereqKey?: string;
    expected: number;
    guess: number;
    correct: boolean;
    latencyMs: number;
  }): StoredEvent {
    const ev = this.pushEvent("we_do_attempt", opts);
    this.notify();
    return ev;
  }

  /** Marks Show Me How complete (only logs `completedFull: true` when child solved through You-Do). */
  completeShowMeHow(completedFull = true): { answer: number; event: StoredEvent } | null {
    if (!this.activeLesson) return null;
    const { a, b, answer, strategy } = this.activeLesson;
    const ev = this.pushEvent("lesson_done", {
      a,
      b,
      strategy,
      mode: this.mode,
      introShown: true,
      completedFull,
    });
    this.activeLesson = null;
    this.notify();
    return { answer, event: ev };
  }

  /** Records an Adaptive Mission attempt (typed or miss-ladder choice). */
  recordAdaptiveAttempt(opts: {
    a: number;
    b: number;
    guess: number;
    attempts: number;
    usedLesson: boolean;
    latencyMs: number;
    isTransfer: boolean;
    isAnchor?: boolean;
    inputMode?: "typed" | "choice";
  }): SubmitOutcome {
    const answer = opts.a * opts.b;
    const correct = opts.guess === answer;
    const feedback = correct ? undefined : classifyError(opts.a, opts.b, opts.guess);
    const ev = this.pushEvent("attempt", {
      ...opts,
      correct,
      mode: "adaptive",
      inputMode: opts.inputMode ?? "typed",
      ...(feedback ? { errorKind: feedback.kind } : {}),
    });
    const nextState = this.getState();
    this.notify();
    return {
      correct,
      answer,
      feedback,
      levelChange: nextState.lastLevelChange,
      levelName: nextState.lastLevelChange ? levelMeta(nextState.lastLevelChange.to).name : undefined,
      event: ev,
    };
  }

  /** Records a Weak-Spot Flashcard Practice attempt (quick-tap choice OR typed recall). */
  recordPracticeAttempt(opts: {
    guess: number;
    attempts: number;
    usedLesson: boolean;
    latencyMs: number;
    inputMode: "typed" | "choice";
  }): SubmitOutcome | null {
    if (!this.practice || this.practice.done) return null;
    const card = this.practice.cards[this.practice.index];
    const answer = card.a * card.b;
    const correct = opts.guess === answer;
    const beforeState = this.getState();
    const prevBand = masteryBand(beforeState.facts[card.key]);
    const prevM = beforeState.facts[card.key]?.m ?? 0.25;

    const feedback = correct ? undefined : classifyError(card.a, card.b, opts.guess);
    const ev = this.pushEvent("attempt", {
      a: card.a,
      b: card.b,
      guess: opts.guess,
      correct,
      attempts: opts.attempts,
      usedLesson: opts.usedLesson,
      latencyMs: opts.latencyMs,
      isTransfer: false,
      mode: "practice",
      inputMode: opts.inputMode,
      ...(feedback ? { errorKind: feedback.kind } : {}),
    });

    if (correct) {
      const afterState = this.getState();
      const nextBand = masteryBand(afterState.facts[card.key]);
      const nextM = afterState.facts[card.key]?.m ?? prevM;
      const nextIdx = this.practice.index + 1;
      const improved =
        nextM > prevM + 0.01
          ? [...new Set([...this.practice.improvedKeys, card.key])]
          : this.practice.improvedKeys;
      const greened =
        prevBand !== "mastered" && nextBand === "mastered"
          ? [...new Set([...this.practice.greenedKeys, card.key])]
          : this.practice.greenedKeys;

      this.practice = {
        ...this.practice,
        index: nextIdx,
        correctFirstTry: this.practice.correctFirstTry + (opts.attempts === 1 && !opts.usedLesson ? 1 : 0),
        improvedKeys: improved,
        greenedKeys: greened,
        done: nextIdx >= this.practice.cards.length,
      };
    }

    this.notify();
    return { correct, answer, feedback, event: ev };
  }

  /** Helper for inspecting any single 1–10 cell in My Progress. */
  inspectFact(a: number, b: number) {
    const state = this.getState();
    const key = factKey(a, b);
    const stat = state.facts[key];
    return {
      a,
      b,
      key,
      answer: a * b,
      band: masteryBand(stat),
      stat: stat ?? null,
      isPrereqGap: state.prereqGaps.includes(key),
    };
  }
}
