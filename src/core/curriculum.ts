export interface Fact {
  a: number;
  b: number;
}

export interface LevelInfo {
  id: number;
  name: string;
  shortName: string;
  description: string;
  fastMs: number;
}

export const LEVELS: LevelInfo[] = [
  { id: 0, name: "Level 0 · Zeros & Ones", shortName: "L0 · ×0, ×1", description: "Zero groups and single groups", fastMs: 4000 },
  { id: 1, name: "Level 1 · 2s, 5s & 10s", shortName: "L1 · ×2, ×5, ×10", description: "Friendly anchor tables", fastMs: 4500 },
  { id: 2, name: "Level 2 · 3s & 4s", shortName: "L2 · ×3, ×4", description: "Doubles and adding one more group", fastMs: 5500 },
  { id: 3, name: "Level 3 · 6s, 7s, 8s & 9s", shortName: "L3 · ×6–×9", description: "Splitting at 5, squares & near-10s", fastMs: 6500 },
  { id: 4, name: "Level 4 · 2-Digit × 1-Digit", shortName: "L4 · 2d × 1d", description: "Break tens and ones apart", fastMs: 14000 },
  { id: 5, name: "Level 5 · 2-Digit × 2-Digit", shortName: "L5 · 2d × 2d", description: "4-part place-value area model", fastMs: 28000 },
  { id: 6, name: "Level 6 · 3-Digit × 1–2 Digit", shortName: "L6 · 3d × 1–2d", description: "Hundreds, tens, and ones", fastMs: 45000 },
];

export const MAX_LEVEL = LEVELS.length - 1;

export const factKey = (a: number, b: number) => `${Math.min(a, b)}x${Math.max(a, b)}`;

export function parseFactKey(key: string): Fact | null {
  const m = /^(\d+)x(\d+)$/.exec(key);
  if (!m) return null;
  return { a: Number(m[1]), b: Number(m[2]) };
}

/**
 * Exact disjoint level membership rule.
 * Every multiplication pair belongs to AT MOST ONE level (Li ∩ Lj === ∅).
 * - L0: ×0, ×1 (up to 10)
 * - L1: ×2, ×5, ×10 (with 2..10)
 * - L2: ×3, ×4 with {3, 4, 6, 7, 8} (strictly ×3/×4 strategies, zero ×9!)
 * - L3: all remaining single-digit facts (3×9, 4×9, and {6..9}×{6..9})
 * - L4–L6: multi-digit without multiples of 10
 */
export function levelOf(a: number, b: number): number | null {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (lo <= 1 && hi <= 10) return 0;
  if (lo >= 2 && hi <= 10) {
    if (lo === 2 || hi === 2 || lo === 5 || hi === 5 || lo === 10 || hi === 10) return 1;
    if ((lo === 3 || lo === 4) && hi <= 8) return 2;
    if (hi === 9 || (lo >= 6 && hi <= 8)) return 3;
    return null;
  }
  if (lo >= 2 && lo <= 9 && hi >= 12 && hi <= 99 && hi % 10 !== 0) return 4;
  if (lo >= 12 && lo <= 99 && hi >= 12 && hi <= 99 && lo % 10 !== 0 && hi % 10 !== 0) return 5;
  if (lo >= 3 && lo <= 49 && lo % 10 !== 0 && hi >= 105 && hi <= 999 && hi % 10 !== 0) return 6;
  return null;
}

const poolCache = new Map<number, Fact[]>();

export function factsForLevel(level: number): Fact[] {
  const clamped = Math.max(0, Math.min(MAX_LEVEL, level));
  if (poolCache.has(clamped)) return poolCache.get(clamped)!;

  const out: Fact[] = [];
  if (clamped <= 3) {
    for (let a = 0; a <= 10; a++) {
      for (let b = a; b <= 10; b++) {
        if (a === 0 && b === 0) continue;
        if (levelOf(a, b) === clamped) out.push({ a, b });
      }
    }
  } else if (clamped === 4) {
    const pairs: [number, number][] = [
      [2, 13], [2, 16], [2, 24], [3, 12], [3, 14], [3, 18], [3, 25],
      [4, 13], [4, 15], [4, 18], [4, 23], [4, 26], [5, 14], [5, 16],
      [5, 24], [6, 13], [6, 15], [6, 24], [6, 32], [7, 14], [7, 16],
      [7, 23], [8, 13], [8, 19], [8, 24], [9, 14], [9, 18], [6, 34],
    ];
    for (const [a, b] of pairs) if (levelOf(a, b) === 4) out.push({ a, b });
  } else if (clamped === 5) {
    const pairs: [number, number][] = [
      [12, 13], [12, 14], [12, 16], [13, 15], [14, 15], [14, 16],
      [15, 18], [16, 23], [16, 24], [18, 25], [14, 19], [13, 22],
      [17, 23], [17, 24], [14, 25], [18, 26], [19, 28], [15, 32],
    ];
    for (const [a, b] of pairs) if (levelOf(a, b) === 5) out.push({ a, b });
  } else {
    const pairs: [number, number][] = [
      [3, 124], [4, 125], [5, 142], [6, 134], [7, 125], [8, 132],
      [4, 216], [5, 218], [6, 245], [12, 114], [14, 125], [15, 124],
    ];
    for (const [a, b] of pairs) if (levelOf(a, b) === 6) out.push({ a, b });
  }

  poolCache.set(clamped, out);
  return out;
}

export type StrategyId =
  | "zero"
  | "one"
  | "double"
  | "tens"
  | "fives"
  | "double-twice"
  | "near-ten"
  | "add-one-row"
  | "split-at-five"
  | "place-value-1d"
  | "area-2d";

/** The 5 unified, kid-simple mental superpowers shown in UI and tracked in mastery! */
export type SuperpowerId =
  | "anchors"
  | "double-twice"
  | "near-ten"
  | "split-parts"
  | "place-value";

export interface SuperpowerMeta {
  id: SuperpowerId;
  name: string;
  shortRule: string;
}

export const SUPERPOWERS: SuperpowerMeta[] = [
  { id: "anchors", name: "Easy Anchors", shortRule: "×0, ×1, ×2, ×5 & ×10" },
  { id: "double-twice", name: "Double Twice", shortRule: "Split ×4 into 2 + 2" },
  { id: "near-ten", name: "Make 10, Take Back", shortRule: "Use ×10 for ×9, then subtract" },
  { id: "split-parts", name: "Split Into Easy Parts", shortRule: "Cut ×3, ×6, ×7, ×8 at 2 or 5" },
  { id: "place-value", name: "Break by Place Value", shortRule: "Split tens, ones & hundreds" },
];

export const SUPERPOWER_BY_ID: Record<SuperpowerId, SuperpowerMeta> = Object.fromEntries(
  SUPERPOWERS.map((s) => [s.id, s])
) as Record<SuperpowerId, SuperpowerMeta>;

export interface TrickInfo {
  strategy: StrategyId;
  name: string;
  shortHook: string;
  introSay: string;
}

/**
 * Named, memorable, plain-English tricks that explain WHY the trick works before jumping into steps.
 * Shown as a brief spoken intro card the FIRST time a learner sees a trick, and as a crisp callout thereafter.
 */
export const TRICK_INFO: Record<StrategyId, TrickInfo> = {
  zero: {
    strategy: "zero",
    name: "Multiplying by Zero",
    shortHook: "Any number multiplied by zero is always zero.",
    introSay: "Any number multiplied by zero is always zero. Zero groups means there is nothing there at all.",
  },
  one: {
    strategy: "one",
    name: "Multiplying by One",
    shortHook: "Any number multiplied by 1 is that number itself.",
    introSay: "Any number multiplied by 1 is that number itself. You just have one group, so the number stays the same.",
  },
  double: {
    strategy: "double",
    name: "Double It",
    shortHook: "Multiplying by 2 just means adding the number to itself.",
    introSay: "Multiplying by 2 is easy — it just means doubling the number, or adding it to itself.",
  },
  tens: {
    strategy: "tens",
    name: "Count by Tens",
    shortHook: "Every row has 10 — count by tens or put a zero on the end.",
    introSay: "Multiplying by 10 is super easy. Because every row has 10, you can just count by tens, or put a zero on the end.",
  },
  fives: {
    strategy: "fives",
    name: "Pairs of Fives Make Ten",
    shortHook: "Every two rows of 5 pair up into an easy 10.",
    introSay: "Here is a handy trick for multiplying by 5. Every two rows of 5 make an easy 10, so we can group them into tens.",
  },
  "double-twice": {
    strategy: "double-twice",
    name: "Double Twice",
    shortHook: "4 is just 2 and 2 — double the number once, then double it again.",
    introSay: "To multiply by 4 easily, remember that 4 is just 2 and 2. So we can double the number once, and then double it again.",
  },
  "near-ten": {
    strategy: "near-ten",
    name: "Make 10, Take Back",
    shortHook: "9 is 1 less than 10 — multiply by 10 first, then subtract the extras.",
    introSay: "Multiplying by 9 feels tricky, but 9 is just 1 less than 10. So we multiply by 10 first, then take back the extras.",
  },
  "add-one-row": {
    strategy: "add-one-row",
    name: "Easy Group + 1 Row",
    shortHook: "Start with a friendly table you already know, then add 1 more row.",
    introSay: "When a number is just 1 bigger than an easy table you know, start with the easy part and then add 1 more row.",
  },
  "split-at-five": {
    strategy: "split-at-five",
    name: "Split at 5",
    shortHook: "Break a big number into an easy 5 and a small piece, then add them up.",
    introSay: "To make bigger numbers easier to multiply, we can split one number into 5 and a smaller piece you already know, then add both parts.",
  },
  "place-value-1d": {
    strategy: "place-value-1d",
    name: "Break by Place Value",
    shortHook: "Break the big number into tens and ones, multiply each part, then add.",
    introSay: "Big numbers get much easier when you break them into tens and ones, multiply each part, and add them up.",
  },
  "area-2d": {
    strategy: "area-2d",
    name: "Break Both Numbers",
    shortHook: "Split both numbers into tens and ones to make smaller, easy boxes.",
    introSay: "When both numbers have two digits, split each number into tens and ones to make smaller, easy boxes.",
  },
};

export function selectStrategy(a: number, b: number): StrategyId {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (lo === 0) return "zero";
  if (lo === 1) return "one";
  if (lo >= 11 && hi >= 11) return "area-2d";
  if (hi >= 11) return "place-value-1d";
  if (lo === 10 || hi === 10) return "tens";
  if (lo === 2 || hi === 2) return "double";
  if (lo === 5 || hi === 5) return "fives";
  if (lo === 9 || hi === 9) return "near-ten";
  if (lo === 4 || hi === 4) return "double-twice";
  if (lo === 3 || lo === 6) return "add-one-row";
  return "split-at-five"; // Strictly 7×7, 7×8, 8×8 -> always split at 5 into strictly easier anchors!
}

export function superpowerOf(strategy: StrategyId): SuperpowerId {
  switch (strategy) {
    case "zero":
    case "one":
    case "double":
    case "tens":
    case "fives":
      return "anchors";
    case "double-twice":
      return "double-twice";
    case "near-ten":
      return "near-ten";
    case "add-one-row":
    case "split-at-five":
      return "split-parts";
    case "place-value-1d":
    case "area-2d":
      return "place-value";
  }
}

export function superpowerForFact(a: number, b: number): SuperpowerId {
  return superpowerOf(selectStrategy(a, b));
}

export function levelMeta(level: number): LevelInfo {
  return LEVELS[Math.max(0, Math.min(MAX_LEVEL, level))];
}

/**
 * Prerequisite anchor facts used by FIRe (Fractional Implicit Repetition).
 * Solving a higher fact cleanly gives gentle implicit credit to its single-digit building blocks!
 */
export function prereqsOf(a: number, b: number): string[] {
  const strat = selectStrategy(a, b);
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const keys = new Set<string>();

  if (strat === "double-twice") {
    const other = a === 4 ? b : a;
    if (other >= 2 && other <= 10) keys.add(factKey(2, other));
  } else if (strat === "near-ten") {
    const other = a === 9 ? b : a;
    if (other >= 2 && other <= 10) keys.add(factKey(other, 10));
  } else if (strat === "add-one-row") {
    if (a === 3 || b === 3) {
      const other = a === 3 ? b : a;
      if (other <= 10) keys.add(factKey(2, other));
    } else {
      const other = a === 6 ? b : a;
      if (other <= 10) keys.add(factKey(5, other));
    }
  } else if (strat === "split-at-five") {
    // Splits `lo` (7 or 8) into 5 + (lo - 5), keeping both sub-parts strictly below L3!
    keys.add(factKey(hi, 5));
    if (lo - 5 >= 2) keys.add(factKey(hi, lo - 5));
  } else if (strat === "place-value-1d" || strat === "area-2d") {
    // Non-zero leading digits of multi-digit factors map directly to 1-10 core facts!
    const digitsOf = (n: number) =>
      String(n)
        .split("")
        .map(Number)
        .filter((d) => d >= 2);
    const da = digitsOf(lo);
    const db = digitsOf(hi);
    for (const x of da) {
      for (const y of db) {
        if (x <= 10 && y <= 10) keys.add(factKey(x, y));
      }
    }
  }

  keys.delete(factKey(a, b));
  return [...keys];
}
