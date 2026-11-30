import {
  factKey,
  levelOf,
  MAX_LEVEL,
  selectStrategy,
  superpowerOf,
  type StrategyId,
  type SuperpowerId,
} from "./curriculum";
import {
  applyFireCredit,
  applyWeDoDiagnostic,
  initialStrategyMap,
  updateFactMastery,
  updateStrategyMastery,
  type FactMastery,
  type StrategyMastery,
} from "./mastery";

export interface StoredEvent {
  id?: number;
  type: "attempt" | "lesson_done" | "we_do_attempt";
  payload: Record<string, unknown>;
  clientId?: string | null;
  createdAt?: string | { toISOString(): string };
}

export interface TransferItem {
  strategy: StrategyId;
  avoidKey: string;
  level: number;
  dueAt: number;
}

export interface RecentResult {
  key: string;
  level: number;
  cleanFirstTry: boolean;
  fastClean: boolean;
  usedLesson: boolean;
}

export interface GameState {
  level: number;
  calibrating: boolean;
  calibrationStep: number;
  calibrationHistory: Array<{ level: number; fast: boolean; effortless: boolean; clean: boolean }>;
  /** 7-state integer Bayesian frontier posterior over L0..L6 (sums to ~1,000,000). */
  levelPost: number[];
  /** Main in-level questions solved since entering the current planet (gates premature steady promotion). */
  levelSolvedCount: number;
  /** Main in-level questions served since the last level-below anchor check. */
  sinceAnchor: number;
  totalSolved: number;
  facts: Record<string, FactMastery>;
  strategies: Record<SuperpowerId, StrategyMastery>;
  seenStrategies: StrategyId[];
  prereqGaps: string[];
  recent: RecentResult[];
  cleanStreak: number;
  /** Consecutive clean first-try solves at effortless fluency speed (fast-tracks advanced kids). */
  effortlessStreak: number;
  transferQueue: TransferItem[];
  transferChecks: number;
  transferPasses: number;
  lastKey: string | null;
  lastSolved: { a: number; b: number; answer: number } | null;
  lastLevelChange: { from: number; to: number; reason: "calibrated" | "up" | "down" } | null;
}

// ============================================================================
// B-min+ Bayesian Frontier Filter (pure integer math, speed-agnostic)
// 3-tier observation likelihoods:
//   - level < f  (Known):     child already knows this table
//   - level === f (Frontier): child's sweet-spot learning zone
//   - level > f  (Too Hard):  above current frontier (prevents help-trap & 45-Q stalls!)
// ============================================================================
type ObsOutcome = "clean" | "slip" | "helped" | "failed";

const ONE = 1_000_000;
const FLOOR = 400;
const PRIOR: readonly number[] = [180_000, 210_000, 180_000, 150_000, 120_000, 90_000, 70_000];

const LIK_KNOWN: Record<ObsOutcome, number> = { clean: 900, slip: 55, helped: 32, failed: 13 };
const LIK_FRONTIER: Record<ObsOutcome, number> = { clean: 560, slip: 130, helped: 170, failed: 140 };
const LIK_FRONTIER_PLACING: Record<ObsOutcome, number> = { clean: 480, slip: 130, helped: 190, failed: 200 };
const LIK_TOO_HARD: Record<ObsOutcome, number> = { clean: 180, slip: 100, helped: 290, failed: 430 };
const LIK_TOP_CAP: Record<ObsOutcome, number> = { clean: 780, slip: 80, helped: 80, failed: 60 };

const UP_KNOWN_THRESHOLD = 900; // 90% posterior mass strictly above current level (for steady promotion)
const MIN_STEADY_SOLVES_IN_LEVEL = 8; // Dwell at least 8 in-level questions unless effortless fast-track triggers
const DOWN_MARGIN = 150_000; // 15% posterior lead for a lower frontier
const MAX_PLACEMENT_PROBES = 8;
const MIN_PLACEMENT_PROBES = 4;
const PLACEMENT_CONFIDENCE = 680_000;

/**
 * Effortless fluency speed ceiling (used ONLY for fast-tracking upward jumps — NEVER demotes slow kids!).
 * Single-digit tables (L0–L3): <= 12s; Multi-digit (L4–L6): <= 22s.
 */
export function isEffortlessLatency(level: number, latencyMs: number): boolean {
  return level <= 3 ? latencyMs <= 12_000 : latencyMs <= 22_000;
}

/**
 * Selects the next calibration probe level:
 * - Opens on L2 (×3, ×4)
 * - Gates the jump to L4 (2d × 1d) until the child has either 2 clean L3 probes OR an effortless L2 + L3 pair
 * - Gates the jump to L5 (2d × 2d) until the child has either 2 clean L4 probes OR an effortless L4 probe
 */
export function nextCalibrationProbeLevel(
  state: Pick<GameState, "calibrationStep" | "calibrationHistory" | "levelPost">
): number {
  if (state.calibrationStep === 0) return 2;
  const raw = splitFrontierProbe(state.levelPost);
  const hist = state.calibrationHistory;

  if (raw >= 4) {
    const l3Clean = hist.filter((h) => h.level === 3 && h.clean).length;
    const effortlessL2 = hist.some((h) => h.level === 2 && h.clean && h.effortless);
    const effortlessL3 = hist.some((h) => h.level === 3 && h.clean && h.effortless);
    if (l3Clean < 2 && !(effortlessL2 && effortlessL3)) {
      return 3;
    }
  }

  if (raw >= 5) {
    const l4Clean = hist.filter((h) => h.level === 4 && h.clean).length;
    const effortlessL4 = hist.some((h) => h.level === 4 && h.clean && h.effortless);
    if (l4Clean < 2 && !effortlessL4) {
      return 4;
    }
  }

  return raw;
}

function sumSlice(w: readonly number[], from: number, to = w.length): number {
  let acc = 0;
  for (let i = from; i < to; i++) acc += w[i];
  return acc;
}

export function argmaxPost(w: readonly number[]): number {
  let best = 0;
  for (let i = 1; i < w.length; i++) {
    if (w[i] > w[best]) best = i;
  }
  return best;
}

/** Bisection probe selector: picks the level that splits posterior mass closest to 50/50. */
export function splitFrontierProbe(w: readonly number[]): number {
  let best = 0;
  let bestGap = Infinity;
  let acc = 0;
  for (let m = 0; m < MAX_LEVEL; m++) {
    acc += w[m];
    const gap = Math.abs(2 * acc - ONE);
    if (gap < bestGap) {
      bestGap = gap;
      best = m;
    }
  }
  return best;
}

function observeFrontier(
  post: readonly number[],
  qLevel: number,
  outcome: ObsOutcome,
  placing: boolean
): number[] {
  const frontierLik = placing ? LIK_FRONTIER_PLACING : LIK_FRONTIER;
  const weighted = post.map((p, f) => {
    const lik =
      qLevel < f
        ? LIK_KNOWN[outcome]
        : qLevel > f
        ? LIK_TOO_HARD[outcome]
        : f === MAX_LEVEL && qLevel === MAX_LEVEL
        ? LIK_TOP_CAP[outcome]
        : frontierLik[outcome];
    return Math.max(FLOOR, Math.floor((p * lik) / 1000));
  });
  const total = sumSlice(weighted, 0);
  if (total <= 0) return [...PRIOR];
  return weighted.map((x) => Math.floor((x * ONE) / total));
}

function nudgeFromLesson(post: readonly number[], qLevel: number): number[] {
  if (qLevel < 0 || qLevel >= MAX_LEVEL) return [...post];
  const shift = Math.floor(post[qLevel] * 0.14);
  const next = post.map((x, f) =>
    f === qLevel ? Math.max(FLOOR, x - shift) : f === qLevel + 1 ? x + shift : x
  );
  const total = sumSlice(next, 0);
  return next.map((x) => Math.floor((x * ONE) / total));
}

function classifyOutcome(attempts: number, usedLesson: boolean): ObsOutcome {
  if (attempts === 1 && !usedLesson) return "clean";
  if (attempts === 2 && !usedLesson) return "slip";
  if (attempts >= 3 && usedLesson) return "failed";
  if (attempts >= 3) return "failed";
  return "helped";
}

export function initialGameState(): GameState {
  return {
    level: 2,
    calibrating: true,
    calibrationStep: 0,
    calibrationHistory: [],
    levelPost: [...PRIOR],
    levelSolvedCount: 0,
    sinceAnchor: 0,
    totalSolved: 0,
    facts: {},
    strategies: initialStrategyMap(),
    seenStrategies: [],
    prereqGaps: [],
    recent: [],
    cleanStreak: 0,
    effortlessStreak: 0,
    transferQueue: [],
    transferChecks: 0,
    transferPasses: 0,
    lastKey: null,
    lastSolved: null,
    lastLevelChange: null,
  };
}

/**
 * Pure deterministic event-sourced state folder.
 * Folds `attempt`, `we_do_attempt`, and `lesson_done` events into:
 * - Speed-agnostic Bayesian frontier levelling (`L0–L6`) with bisection placement & hysteresis
 * - Per-fact EWMA mastery + FIRe implicit prerequisite credit
 * - Per-strategy (5 Superpowers) mastery
 * - Flagged prerequisite gaps detected inside We-Do steps
 * - Protected same-level sister Transfer Check queue
 */
export function foldEvents(events: StoredEvent[]): GameState {
  const s = initialGameState();
  const gapSet = new Set<string>();
  const seenStratSet = new Set<StrategyId>();

  for (const ev of events) {
    // 1. We-Do Diagnostic Telemetry (Prerequisite Gap Detection!)
    if (ev.type === "we_do_attempt") {
      const prereqKey = typeof ev.payload.prereqKey === "string" ? ev.payload.prereqKey : null;
      const correct = Boolean(ev.payload.correct);
      if (prereqKey) {
        applyWeDoDiagnostic(s.facts, gapSet, prereqKey, correct);
      }
      continue;
    }

    // 2. Lesson Completion -> Record Seen Trick + Lesson Nudge + Queue Transfer Check
    if (ev.type === "lesson_done") {
      const a = Number(ev.payload.a ?? 0);
      const b = Number(ev.payload.b ?? 0);
      const strategy = (ev.payload.strategy as StrategyId) ?? selectStrategy(a, b);
      if (ev.payload.introShown === true) {
        seenStratSet.add(strategy);
      }
      const mode = (ev.payload.mode as string) ?? "adaptive";
      if (s.calibrating || mode === "practice") continue;
      const key = factKey(a, b);
      const lvl = levelOf(a, b);
      if (lvl !== null && ev.payload.completedFull !== false) {
        s.levelPost = nudgeFromLesson(s.levelPost, lvl);
      }
      if (lvl === s.level && !s.transferQueue.some((t) => t.strategy === strategy && t.level === s.level)) {
        s.transferQueue.push({ strategy, avoidKey: key, level: s.level, dueAt: s.totalSolved + 1 });
      }
      continue;
    }

    if (ev.type !== "attempt") continue;

    const a = Number(ev.payload.a ?? 0);
    const b = Number(ev.payload.b ?? 0);
    const correct = Boolean(ev.payload.correct);
    const mode = (ev.payload.mode as "adaptive" | "practice") ?? "adaptive";
    const inputMode = (ev.payload.inputMode as "typed" | "choice") ?? "typed";
    const key = factKey(a, b);

    // Wrong in-progress guesses are logged for analytics/admin, while mastery & levelling fold on resolution
    if (!correct) continue;

    const attempts = Math.max(1, Number(ev.payload.attempts ?? 1));
    const usedLesson = Boolean(ev.payload.usedLesson);
    const latencyMs = Math.max(200, Number(ev.payload.latencyMs ?? 4000));
    const isTransfer = Boolean(ev.payload.isTransfer);
    const isAnchor = Boolean(ev.payload.isAnchor);
    const qLevel = levelOf(a, b) ?? s.level;
    const strat = selectStrategy(a, b);
    const sp = superpowerOf(strat);

    // Update Per-Fact EWMA
    const { next, isFastClean, isCleanFirstTry } = updateFactMastery(s.facts[key], {
      attempts,
      usedLesson,
      latencyMs,
      level: qLevel,
      inputMode,
    });
    s.facts[key] = next;

    // Clear prerequisite gap once solved cleanly on its own
    if (isCleanFirstTry) {
      gapSet.delete(key);
    }

    // Update Per-Strategy (Superpower) EWMA
    updateStrategyMastery(s.strategies, sp, {
      isFastClean,
      isCleanFirstTry,
      usedLesson,
      isTransfer,
    });

    // FIRe implicit credit on clean typed solves
    if (isCleanFirstTry && inputMode === "typed") {
      applyFireCredit(s.facts, a, b, isFastClean);
    }

    s.totalSolved += 1;
    s.lastKey = key;
    s.lastSolved = { a, b, answer: a * b };
    s.lastLevelChange = null;

    // Weak-Spot Flashcard Practice never disturbs Adaptive Mission Level
    if (mode === "practice") {
      continue;
    }

    // Transfer Check Tracking
    if (isTransfer) {
      s.transferChecks += 1;
      if (isCleanFirstTry) s.transferPasses += 1;
      const idx = s.transferQueue.findIndex((t) => t.strategy === strat && t.level === s.level);
      if (idx >= 0) s.transferQueue.splice(idx, 1);
    }

    if (usedLesson && !s.calibrating && qLevel === s.level) {
      if (!s.transferQueue.some((t) => t.strategy === strat && t.level === s.level)) {
        s.transferQueue.push({ strategy: strat, avoidKey: key, level: s.level, dueAt: s.totalSolved + 1 });
      }
    }

    // Speed-agnostic Bayesian posterior update!
    const outcome = classifyOutcome(attempts, usedLesson);
    s.levelPost = observeFrontier(s.levelPost, qLevel, outcome, s.calibrating);
    const mapFrontier = argmaxPost(s.levelPost);

    // PHASE 1: Bisection Placement Calibration (4–8 probes, gated before 2-digit jumps for slower solves)
    const effortless = isCleanFirstTry && isEffortlessLatency(qLevel, latencyMs);
    if (s.calibrating) {
      s.calibrationStep += 1;
      s.calibrationHistory.push({ level: qLevel, fast: isFastClean, effortless, clean: isCleanFirstTry });
      const done =
        s.calibrationStep >= MAX_PLACEMENT_PROBES ||
        (s.calibrationStep >= MIN_PLACEMENT_PROBES && s.levelPost[mapFrontier] >= PLACEMENT_CONFIDENCE);

      if (done) {
        const target = Math.max(0, Math.min(MAX_LEVEL, mapFrontier));
        s.lastLevelChange = { from: s.level, to: target, reason: "calibrated" };
        s.level = target;
        s.calibrating = false;
        s.levelSolvedCount = 0;
        s.sinceAnchor = 0;
        s.recent = [];
        s.cleanStreak = 0;
        s.effortlessStreak = 0;
        s.transferQueue = s.transferQueue.filter((t) => t.level === target);
      } else {
        s.level = nextCalibrationProbeLevel(s);
      }
      continue;
    }

    // PHASE 2: Continuous Adaptive Frontier (effortless kids fast-track; steady kids dwell >= 8 questions)
    if (isAnchor) {
      s.sinceAnchor = 0;
    } else if (!isTransfer) {
      s.sinceAnchor += 1;
    }
    if (qLevel === s.level) {
      s.levelSolvedCount += 1;
    }

    s.recent = [
      ...s.recent.slice(-7),
      { key, level: qLevel, cleanFirstTry: isCleanFirstTry, fastClean: isFastClean, usedLesson },
    ];
    s.cleanStreak = isCleanFirstTry ? s.cleanStreak + 1 : 0;
    s.effortlessStreak = effortless ? s.effortlessStreak + 1 : 0;

    // 1. Check UPWARD promotion (+1 max per step)
    const knownAbove = Math.floor(sumSlice(s.levelPost, s.level + 1) / 1000);
    const inLevelRecent = s.recent.filter((r) => r.level === s.level);
    const effortlessFastTrack =
      s.effortlessStreak >= 5 &&
      inLevelRecent.slice(-5).filter((r) => r.cleanFirstTry).length >= 5;
    const steadyReady =
      s.levelSolvedCount >= MIN_STEADY_SOLVES_IN_LEVEL &&
      ((mapFrontier > s.level && knownAbove >= UP_KNOWN_THRESHOLD) || s.cleanStreak >= 7);

    if (s.level < MAX_LEVEL && (effortlessFastTrack || steadyReady)) {
      const prev = s.level;
      s.level = prev + 1;
      s.levelSolvedCount = 0;
      s.sinceAnchor = 0;
      s.recent = [];
      s.cleanStreak = 0;
      s.effortlessStreak = 0;
      s.transferQueue = s.transferQueue.filter((t) => t.level === s.level);
      s.lastLevelChange = { from: prev, to: s.level, reason: "up" };
      continue;
    }

    // 2. Check DOWNWARD step-back (-1 max per step)
    //    - Bayesian margin lead below current level (works from BOTH main misses and failed anchor checks!)
    //    - Wall-escape: 3 consecutive non-clean solves in-level (even if lessons were used) escapes any help-trap!
    //    - Protection: a single lesson followed by a pending transfer check does NOT immediately demote.
    const last3InLevel = inLevelRecent.slice(-3);
    const wallHit = last3InLevel.length >= 3 && last3InLevel.every((r) => !r.cleanFirstTry);
    const bayesianDrop =
      mapFrontier < s.level && s.levelPost[mapFrontier] - s.levelPost[s.level] >= DOWN_MARGIN;
    const singleFreshLesson =
      usedLesson && !wallHit && s.transferQueue.some((t) => t.level === s.level);

    if (s.level > 0 && !singleFreshLesson && (bayesianDrop || wallHit)) {
      const prev = s.level;
      s.level = prev - 1;
      s.levelSolvedCount = 0;
      s.sinceAnchor = 0;
      s.recent = [];
      s.cleanStreak = 0;
      s.effortlessStreak = 0;
      s.transferQueue = s.transferQueue.filter((t) => t.level === s.level);
      s.lastLevelChange = { from: prev, to: s.level, reason: "down" };
    }
  }

  s.prereqGaps = [...gapSet].sort();
  s.seenStrategies = [...seenStratSet].sort() as StrategyId[];
  return s;
}
