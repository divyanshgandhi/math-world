import {
  LEVELS,
  MAX_LEVEL,
  prereqsOf,
  SUPERPOWERS,
  type SuperpowerId,
} from "./curriculum";

export type MasteryBand = "unseen" | "practicing" | "understood" | "mastered";

export interface FactMastery {
  m: number; // EWMA 0..1
  seen: number;
  misses: number;
  avgMs: number;
  fastWins: number; // Typed fast clean solves
  choiceFastWins: number; // Quick-tap choice fast clean solves (5 fast taps earns Mastered!)
}

export interface StrategyMastery {
  m: number;
  seen: number;
  transferChecks: number;
  transferPasses: number;
}

export function initialFactMastery(): FactMastery {
  return {
    m: 0.25,
    seen: 0,
    misses: 0,
    avgMs: 0,
    fastWins: 0,
    choiceFastWins: 0,
  };
}

export function initialStrategyMap(): Record<SuperpowerId, StrategyMastery> {
  const out = {} as Record<SuperpowerId, StrategyMastery>;
  for (const sp of SUPERPOWERS) {
    out[sp.id] = { m: 0.25, seen: 0, transferChecks: 0, transferPasses: 0 };
  }
  return out;
}

/**
 * Mastery Band:
 * - Mastered (Green): EWMA >= 0.82 AND either >= 1 typed fast clean win OR >= 5 fast quick-tap wins!
 * - Getting It (Gold): EWMA >= 0.55
 * - Learning (Red): seen > 0 and EWMA < 0.55
 */
export function masteryBand(stat?: FactMastery): MasteryBand {
  if (!stat || stat.seen === 0) return "unseen";
  if (stat.m >= 0.82 && (stat.fastWins >= 1 || stat.choiceFastWins >= 5)) return "mastered";
  if (stat.m >= 0.55) return "understood";
  return "practicing";
}

export function updateFactMastery(
  prev: FactMastery | undefined,
  opts: {
    attempts: number;
    usedLesson: boolean;
    latencyMs: number;
    level: number;
    inputMode?: "typed" | "choice";
  }
): { next: FactMastery; isFastClean: boolean; isCleanFirstTry: boolean } {
  const cur: FactMastery = prev ? { ...prev } : initialFactMastery();
  const fastLimit = LEVELS[Math.max(0, Math.min(MAX_LEVEL, opts.level))].fastMs;
  const isChoice = opts.inputMode === "choice";

  const isCleanFirstTry = opts.attempts === 1 && !opts.usedLesson;
  const isFastClean = isCleanFirstTry && opts.latencyMs <= fastLimit;

  // Choice taps use a gentler alpha (0.28) so 1-2 lucky guesses never fake Mastery,
  // while 5 fast clean choice taps smoothly lift a shaky fact (0.24 -> 0.82+) to Green!
  const alpha = isChoice ? 0.28 : 0.38;
  const obs = opts.usedLesson
    ? 0.22
    : isFastClean
    ? isChoice
      ? 0.96
      : 1.0
    : isCleanFirstTry
    ? isChoice
      ? 0.82
      : 0.86
    : 0.58;

  const nextM = Math.max(0.05, Math.min(1, cur.m + alpha * (obs - cur.m)));
  const newSeen = cur.seen + 1;
  const nextAvgMs =
    cur.avgMs > 0 ? Math.round((cur.avgMs * cur.seen + opts.latencyMs) / newSeen) : Math.round(opts.latencyMs);

  return {
    next: {
      m: nextM,
      seen: newSeen,
      misses: cur.misses + Math.max(0, opts.attempts - 1),
      avgMs: nextAvgMs,
      fastWins: cur.fastWins + (!isChoice && isFastClean ? 1 : 0),
      choiceFastWins: cur.choiceFastWins + (isChoice && isFastClean ? 1 : 0),
    },
    isFastClean,
    isCleanFirstTry,
  };
}

/**
 * FIRe (Fractional Implicit Repetition):
 * Solving a higher fact cleanly gives gentle fractional EWMA credit (`alpha = 0.14`)
 * to its single-digit prerequisite building blocks (e.g., 6×24 credits 6×4 and 2×6).
 */
export function applyFireCredit(
  facts: Record<string, FactMastery>,
  a: number,
  b: number,
  isFastClean: boolean
) {
  const prereqs = prereqsOf(a, b);
  const obs = isFastClean ? 0.95 : 0.85;
  const alpha = 0.14;
  for (const pKey of prereqs) {
    const cur = facts[pKey] ? { ...facts[pKey] } : initialFactMastery();
    cur.m = Math.max(0.05, Math.min(1, cur.m + alpha * (obs - cur.m)));
    if (cur.seen === 0) cur.seen = 1;
    if (isFastClean) cur.fastWins = Math.max(cur.fastWins, 1);
    facts[pKey] = cur;
  }
}

/**
 * We-Do Sub-Step Diagnostic Update:
 * Missing a We-Do anchor (e.g. `6 × 5` inside `6 × 8`) drops that anchor's EWMA and flags a
 * concrete prerequisite gap. Note: retrying the same We-Do step right after seeing the hint
 * does NOT erase the gap — it stays flagged until solved cleanly on its own in Practice or Battle!
 */
export function applyWeDoDiagnostic(
  facts: Record<string, FactMastery>,
  prereqGaps: Set<string>,
  prereqKey: string,
  correct: boolean
) {
  const cur = facts[prereqKey] ? { ...facts[prereqKey] } : initialFactMastery();
  cur.seen += 1;
  if (correct) {
    // Only boost confidence if it wasn't just missed inside this We-Do flow
    if (!prereqGaps.has(prereqKey)) {
      cur.m = Math.min(1, cur.m + 0.14 * (0.85 - cur.m));
    }
  } else {
    cur.misses += 1;
    cur.m = Math.max(0.08, cur.m + 0.35 * (0.15 - cur.m));
    prereqGaps.add(prereqKey);
  }
  facts[prereqKey] = cur;
}

export function updateStrategyMastery(
  strategies: Record<SuperpowerId, StrategyMastery>,
  sp: SuperpowerId,
  opts: { isFastClean: boolean; isCleanFirstTry: boolean; usedLesson: boolean; isTransfer: boolean }
) {
  const cur = { ...(strategies[sp] ?? { m: 0.25, seen: 0, transferChecks: 0, transferPasses: 0 }) };
  const obs = opts.usedLesson ? 0.28 : opts.isFastClean ? 1.0 : opts.isCleanFirstTry ? 0.88 : 0.55;
  cur.seen += 1;
  cur.m = Math.max(0.05, Math.min(1, cur.m + 0.28 * (obs - cur.m)));
  if (opts.isTransfer) {
    cur.transferChecks += 1;
    if (opts.isCleanFirstTry) cur.transferPasses += 1;
  }
  strategies[sp] = cur;
}
