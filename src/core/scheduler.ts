import { buildPracticeChoices } from "./choices";
import {
  factKey,
  factsForLevel,
  levelOf,
  parseFactKey,
  selectStrategy,
  superpowerOf,
  type Fact,
  type StrategyId,
  type SuperpowerId,
} from "./curriculum";
import { nextCalibrationProbeLevel, type GameState } from "./fold";
import { masteryBand } from "./mastery";

export interface NextQuestion {
  a: number;
  b: number;
  level: number;
  strategy: StrategyId;
  superpower: SuperpowerId;
  reason: "calibration" | "transfer" | "anchor" | "practice";
  isTransfer: boolean;
  isAnchor: boolean;
}

export interface PracticeCard {
  a: number;
  b: number;
  key: string;
  level: number;
  strategy: StrategyId;
  superpower: SuperpowerId;
  choices: number[];
  isPrereqGap: boolean;
}

function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function orientFact(f: Fact, level: number, seed: number): Fact {
  if (level >= 4) return { a: Math.min(f.a, f.b), b: Math.max(f.a, f.b) };
  if (f.a === f.b) return f;
  return seed % 3 === 0 ? { a: f.b, b: f.a } : { a: f.a, b: f.b };
}

function pickFromLevel(state: GameState, targetLevel: number, salt: number): Fact {
  const pool = factsForLevel(targetLevel).filter((f) => levelOf(f.a, f.b) === targetLevel);
  const candidates = pool.filter((f) => factKey(f.a, f.b) !== state.lastKey);
  const list = candidates.length > 0 ? candidates : pool;

  const sorted = [...list].sort((x, y) => {
    const mx = state.facts[factKey(x.a, x.b)]?.m ?? 0.25;
    const my = state.facts[factKey(y.a, y.b)]?.m ?? 0.25;
    if (Math.abs(mx - my) > 0.04) return mx - my;
    const hx = stableHash(`${factKey(x.a, x.b)}:${state.totalSolved}:${salt}`);
    const hy = stableHash(`${factKey(y.a, y.b)}:${state.totalSolved}:${salt}`);
    return hx - hy;
  });

  return orientFact(sorted[0], targetLevel, state.totalSolved + salt);
}

/**
 * Deterministic next-question selector for Adaptive Mission mode.
 * Hard Invariants:
 * - Post-calibration `practice` & `transfer` questions strictly satisfy `levelOf(q.a, q.b) === state.level`.
 * - Periodic `anchor` checks strictly satisfy `levelOf(q.a, q.b) === state.level - 1`.
 */
export function pickNextQuestion(state: GameState, salt = 0): NextQuestion {
  // 1. Per-kid randomized bisection placement probes (first 4–8 questions)
  if (state.calibrating) {
    const targetLvl = nextCalibrationProbeLevel(state);
    const fullPool = factsForLevel(targetLvl).filter((f) => levelOf(f.a, f.b) === targetLvl);
    // Avoid trivial 0×0 / 1×1 during calibration warm-up so probes stay meaningful
    const meaningful =
      targetLvl === 0
        ? fullPool.filter((f) => Math.max(f.a, f.b) >= 3)
        : fullPool;
    const pool = meaningful.length > 0 ? meaningful : fullPool;

    const unseen = pool.filter(
      (f) => !state.facts[factKey(f.a, f.b)] && factKey(f.a, f.b) !== state.lastKey
    );
    const candidates =
      unseen.length > 0
        ? unseen
        : pool.filter((f) => factKey(f.a, f.b) !== state.lastKey);
    const list = candidates.length > 0 ? candidates : pool;

    const sorted = [...list].sort((x, y) => {
      const hx = stableHash(`${factKey(x.a, x.b)}:cal:${targetLvl}:${salt}:${state.calibrationStep}`);
      const hy = stableHash(`${factKey(y.a, y.b)}:cal:${targetLvl}:${salt}:${state.calibrationStep}`);
      return hx - hy;
    });

    const pick = orientFact(sorted[0], targetLvl, state.calibrationStep + salt);
    const strategy = selectStrategy(pick.a, pick.b);
    return {
      a: pick.a,
      b: pick.b,
      level: targetLvl,
      strategy,
      superpower: superpowerOf(strategy),
      reason: "calibration",
      isTransfer: false,
      isAnchor: false,
    };
  }

  // 2. Due sister Transfer Check (STRICTLY inside `state.level`)
  const due = state.transferQueue.find(
    (t) => t.dueAt <= state.totalSolved && t.level === state.level
  );
  if (due) {
    const pool = factsForLevel(state.level).filter(
      (f) =>
        levelOf(f.a, f.b) === state.level &&
        selectStrategy(f.a, f.b) === due.strategy &&
        factKey(f.a, f.b) !== due.avoidKey &&
        factKey(f.a, f.b) !== state.lastKey
    );
    if (pool.length > 0) {
      const chosen = pool[stableHash(`${state.totalSolved}:${salt}`) % pool.length];
      const oriented = orientFact(chosen, state.level, state.totalSolved + salt);
      return {
        a: oriented.a,
        b: oriented.b,
        level: state.level,
        strategy: due.strategy,
        superpower: superpowerOf(due.strategy),
        reason: "transfer",
        isTransfer: true,
        isAnchor: false,
      };
    }
  }

  // 3. Periodic level-below anchor check (every 5 main questions when level >= 1)
  if (state.level >= 1 && state.sinceAnchor >= 5) {
    const belowLevel = state.level - 1;
    const oriented = pickFromLevel(state, belowLevel, salt);
    if (levelOf(oriented.a, oriented.b) !== belowLevel) {
      throw new Error(
        `Anchor invariant violated: ${oriented.a}x${oriented.b} belongs to L${levelOf(oriented.a, oriented.b)}, not L${belowLevel}`
      );
    }
    const strategy = selectStrategy(oriented.a, oriented.b);
    return {
      a: oriented.a,
      b: oriented.b,
      level: belowLevel,
      strategy,
      superpower: superpowerOf(strategy),
      reason: "anchor",
      isTransfer: false,
      isAnchor: true,
    };
  }

  // 4. Adaptive Practice strictly inside `state.level`
  const oriented = pickFromLevel(state, state.level, salt);
  if (levelOf(oriented.a, oriented.b) !== state.level) {
    throw new Error(
      `Level invariant violated: ${oriented.a}x${oriented.b} belongs to L${levelOf(oriented.a, oriented.b)}, not L${state.level}`
    );
  }
  const strategy = selectStrategy(oriented.a, oriented.b);
  return {
    a: oriented.a,
    b: oriented.b,
    level: state.level,
    strategy,
    superpower: superpowerOf(strategy),
    reason: "practice",
    isTransfer: false,
    isAnchor: false,
  };
}

/** Counts weak/shaky 1–10 facts (flagged prereq gaps + Learning + Getting It). */
export function getWeakSpotKeys(state: GameState): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  for (const k of state.prereqGaps) {
    if (!seen.has(k)) {
      seen.add(k);
      ordered.push(k);
    }
  }

  const weakSeen = Object.entries(state.facts)
    .filter(([k, stat]) => {
      if (seen.has(k)) return false;
      const band = masteryBand(stat);
      return band === "practicing" || band === "understood";
    })
    .sort(([, x], [, y]) => x.m - y.m)
    .map(([k]) => k);

  for (const k of weakSeen) {
    seen.add(k);
    ordered.push(k);
  }

  return ordered;
}

/**
 * Builds a snappy, randomized 5-card Flashcard Practice deck:
 * - Samples randomly from the learner's priority weak spots (flagged prereq gaps + Learning + Getting It)
 * - Tops up with random facts from the learner's current level if < 5 weak spots exist yet
 * - Every card includes 4 smart diagnostic quick-answer options
 */
export function buildPracticeDeck(
  state: GameState,
  count = 5,
  seed = 1,
  focusTable?: number
): PracticeCard[] {
  const gapSet = new Set(state.prereqGaps);
  const pickedKeys: string[] = [];
  const used = new Set<string>();

  const shuffleWithSeed = <T,>(items: T[], salt: string): T[] => {
    const arr = [...items];
    let h = stableHash(`${seed}:${salt}`);
    for (let i = arr.length - 1; i > 0; i--) {
      h = Math.imul(h ^ (i + 31), 16777619) >>> 0;
      const j = h % (i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  // Optional single-table focus (e.g. "Practice the 7s" from Resting Bay!)
  if (focusTable !== undefined && focusTable >= 1 && focusTable <= 10) {
    const tableFacts = Array.from({ length: 10 }, (_, idx) => {
      const n = idx + 1;
      const k = factKey(focusTable, n);
      const m = state.facts[k]?.m ?? 0.25;
      return { a: focusTable, b: n, key: k, m };
    });
    const weakFirst = [
      ...shuffleWithSeed(tableFacts.filter((f) => f.m < 0.82), "tbl-weak"),
      ...shuffleWithSeed(tableFacts.filter((f) => f.m >= 0.82), "tbl-strong"),
    ].slice(0, count);

    return weakFirst.map((f, idx) => {
      const lvl = levelOf(f.a, f.b) ?? state.level;
      const strategy = selectStrategy(f.a, f.b);
      return {
        a: f.a,
        b: f.b,
        key: f.key,
        level: lvl,
        strategy,
        superpower: superpowerOf(strategy),
        choices: buildPracticeChoices(f.a, f.b, seed + idx),
        isPrereqGap: gapSet.has(f.key),
      };
    });
  }

  for (const k of shuffleWithSeed(state.prereqGaps, "gaps")) {
    if (pickedKeys.length >= count) break;
    if (!used.has(k)) {
      used.add(k);
      pickedKeys.push(k);
    }
  }

  const learningKeys = Object.entries(state.facts)
    .filter(([k, st]) => !used.has(k) && masteryBand(st) === "practicing")
    .map(([k]) => k);
  for (const k of shuffleWithSeed(learningKeys, "learning")) {
    if (pickedKeys.length >= count) break;
    used.add(k);
    pickedKeys.push(k);
  }

  const understoodKeys = Object.entries(state.facts)
    .filter(([k, st]) => !used.has(k) && masteryBand(st) === "understood")
    .map(([k]) => k);
  for (const k of shuffleWithSeed(understoodKeys, "understood")) {
    if (pickedKeys.length >= count) break;
    used.add(k);
    pickedKeys.push(k);
  }

  const fallbackPool = [
    ...factsForLevel(state.level),
    ...factsForLevel(2),
    ...factsForLevel(3),
    ...factsForLevel(1),
  ].map((f) => factKey(f.a, f.b));

  for (const k of shuffleWithSeed([...new Set(fallbackPool)], "fallback")) {
    if (pickedKeys.length >= count) break;
    if (!used.has(k)) {
      used.add(k);
      pickedKeys.push(k);
    }
  }

  return pickedKeys.map((k, idx) => {
    const parsed = parseFactKey(k) ?? { a: 3, b: 4 };
    const lvl = levelOf(parsed.a, parsed.b) ?? state.level;
    const oriented = orientFact(parsed, lvl, seed + idx);
    const strategy = selectStrategy(oriented.a, oriented.b);
    return {
      a: oriented.a,
      b: oriented.b,
      key: k,
      level: lvl,
      strategy,
      superpower: superpowerOf(strategy),
      choices: buildPracticeChoices(oriented.a, oriented.b, seed + idx),
      isPrereqGap: gapSet.has(k),
    };
  });
}
