import {
  factKey,
  selectStrategy,
  SUPERPOWER_BY_ID,
  superpowerOf,
  TRICK_INFO,
  type StrategyId,
  type SuperpowerId,
} from "./curriculum";

export type PointerTarget =
  | "none"
  | "left-axis"
  | "top-axis"
  | "sweep-rows"
  | "sweep-cols"
  | "left-half"
  | "right-half"
  | "top-half"
  | "bottom-half"
  | "ghost-col"
  | "pairs-ten"
  | "extra-row"
  | "area-0"
  | "area-1"
  | "area-2"
  | "area-3"
  | "equation";

export interface PhraseCue {
  at: number;
  word?: string;
  pointer: PointerTarget;
  pulse?: "rows" | "cols" | "left" | "right" | "top" | "bottom" | "ghosts" | "all";
}

export interface DotVisualState {
  kind: "dots";
  rows: number;
  cols: number;
  splitCol?: number;
  splitRow?: number;
  ghostCols?: number;
  ghostsCoral?: boolean;
  pairRowsOfFive?: boolean;
  rowCounts?: number[];
  dimPart?: "none" | "right" | "bottom" | "left" | "top" | "ghosts";
  partLabelA?: string;
  partLabelB?: string;
  topSplitLabels?: [string, string];
  leftSplitLabels?: [string, string];
}

export interface AreaBox {
  id: number;
  rowPart: number;
  colPart: number;
  product: number;
  revealed: boolean;
  active: boolean;
  tone: "cyan" | "amber" | "violet" | "emerald";
}

export interface AreaVisualState {
  kind: "area";
  rowParts: number[];
  colParts: number[];
  boxes: AreaBox[];
}

export interface IntroVisualState {
  kind: "intro";
  trickName: string;
  shortHook: string;
  a: number;
  b: number;
  isFirstTime: boolean;
}

export type LessonVisual = DotVisualState | AreaVisualState | IntroVisualState;

export interface InteractiveAsk {
  prompt: string;
  answer: number;
  hint: string;
  /** Optional underlying prerequisite anchor fact (e.g. "5x6" for 6×5 inside 6×8) for FIRe / Gap Detection. */
  prereqKey?: string;
  /** True on the closing You-Do step where the child enters the final product `a × b` themselves. */
  isYouDo?: boolean;
}

export interface LessonStep {
  id: string;
  say: string;
  equation?: string;
  visual: LessonVisual;
  cues: PhraseCue[];
  ask?: InteractiveAsk;
}

export interface CompiledLesson {
  a: number;
  b: number;
  answer: number;
  strategy: StrategyId;
  superpower: SuperpowerId;
  title: string;
  /** Specific kid-memorable trick name (e.g. "Split at 5", "Make 10, Take Back"). */
  trickName: string;
  /** Plain 1-line explanation of WHY the trick works. */
  trickHook: string;
  /** Whether this is the learner's first encounter with this trick (badge flair only — WHY is ALWAYS shown!). */
  isFirstTimeTrick: boolean;
  steps: LessonStep[];
}

function splitPlaceValue(n: number): number[] {
  const digits = String(n).split("");
  const parts: number[] = [];
  digits.forEach((d, idx) => {
    const val = Number(d) * 10 ** (digits.length - 1 - idx);
    if (val > 0) parts.push(val);
  });
  return parts;
}

function areaPrereqKey(rp: number, cp: number): string | undefined {
  const d1 = Number(String(rp).replace(/0+$/, ""));
  const d2 = Number(String(cp).replace(/0+$/, ""));
  if (d1 >= 2 && d1 <= 10 && d2 >= 2 && d2 <= 10) {
    return factKey(d1, d2);
  }
  return undefined;
}

export interface CompileLessonOptions {
  /** Badge flair: true on first time seeing this trick. Note: WHY intro is ALWAYS included in full every time! */
  isFirstTimeTrick?: boolean;
}

function makeWhySay(a: number, b: number, strategy: StrategyId): string {
  switch (strategy) {
    case "zero":
      return "Any number multiplied by zero is always zero. Zero groups means there is nothing there at all.";
    case "one":
      return "Any number multiplied by 1 is that number itself. You just have one group, so the number stays the same.";
    case "double":
      return "Multiplying by 2 is easy — it just means doubling the number, or adding it to itself.";
    case "tens":
      return "Multiplying by 10 is super easy. Because every row has 10, you can count by tens or put a zero on the end.";
    case "fives":
      return "Here is a handy trick for multiplying by 5. Every two rows of 5 make an easy 10, so we can group them into tens.";
    case "double-twice":
      return "To multiply by 4 easily, remember that 4 is just 2 and 2. So we can double the number once, and then double it again.";
    case "near-ten":
      return "Multiplying by 9 feels tricky, but 9 is just 1 less than 10. So we multiply by 10 first, then take back the extras.";
    case "add-one-row":
      return a === 3 || b === 3
        ? "To make multiplying by 3 easier, start with 2 rows — which is just doubling — and then add 1 more row."
        : "To make multiplying by 6 easier, start with an easy 5 rows first, and then add 1 more row.";
    case "split-at-five": {
      const cols = Math.min(a, b);
      const rightC = cols - 5;
      return `To make multiplying ${a} times ${b} easier, we can split ${cols} into 5 and ${rightC}, which are much easier to work with.`;
    }
    case "place-value-1d":
      return "Big numbers get much easier when you break them into tens and ones, multiply each part, and add them up.";
    case "area-2d":
      return "When both numbers have two digits, split each number into tens and ones to make smaller, easy boxes.";
  }
}

function makeTurnStep(origA: number, origB: number, rows: number, cols: number): LessonStep {
  return {
    id: "turn-array",
    say: `First, let's turn ${origA} times ${origB} into ${rows} rows of ${cols}. Changing the order gives the exact same answer.`,
    equation: `${origA} × ${origB} = ${rows} × ${cols}`,
    visual: { kind: "dots", rows, cols },
    cues: [
      { at: 0.25, word: "rows", pointer: "left-axis", pulse: "rows" },
      { at: 0.65, word: "same", pointer: "top-axis", pulse: "cols" },
    ],
  };
}

/**
 * Compiles crisp, kitchen-table-simple, interactive Show Me How lessons for ANY fact (`0×0` to `3d×2d`).
 * - ALWAYS opens with WHY in plain words (never skips on repeat views).
 * - Explicitly explains any array rotation with a dedicated Turn Beat.
 * - Tags every intermediate We-Do step with `prereqKey` (strictly lower-level anchors for L2/L3).
 * - Ends with the child entering the final product themselves (`isYouDo: true`).
 */
export function compileLesson(a: number, b: number, opts: CompileLessonOptions = {}): CompiledLesson {
  const strategy = selectStrategy(a, b);
  const superpower = superpowerOf(strategy);
  const trick = TRICK_INFO[strategy];
  const isFirstTimeTrick = opts.isFirstTimeTrick !== false;
  const base = buildLessonSteps(a, b, strategy, superpower, trick.name, trick.shortHook, isFirstTimeTrick);

  const introStep: LessonStep = {
    id: "trick-intro",
    say: makeWhySay(a, b, strategy),
    visual: {
      kind: "intro",
      trickName: trick.name,
      shortHook: trick.shortHook,
      a,
      b,
      isFirstTime: isFirstTimeTrick,
    },
    cues: [{ at: 0.1, pointer: "none" }],
  };

  return {
    ...base,
    steps: [introStep, ...base.steps],
  };
}

function buildLessonSteps(
  a: number,
  b: number,
  strategy: StrategyId,
  superpower: SuperpowerId,
  trickName: string,
  trickHook: string,
  isFirstTimeTrick: boolean
): CompiledLesson {
  const answer = a * b;
  const title = SUPERPOWER_BY_ID[superpower].name;
  const steps: LessonStep[] = [];
  const finish = (): CompiledLesson => ({
    a,
    b,
    answer,
    strategy,
    superpower,
    title,
    trickName,
    trickHook,
    isFirstTimeTrick,
    steps,
  });

  if (strategy === "zero") {
    const other = a === 0 ? b : a;
    steps.push({
      id: "zero-1",
      say:
        a === 0
          ? `Zero times ${other} means zero rows, so there are no ships at all.`
          : `${other} rows with zero ships in each is still nothing, just zero.`,
      equation: `${a} × ${b}`,
      visual: { kind: "dots", rows: a, cols: b },
      cues: [{ at: 0.1, pointer: "equation", pulse: "all" }],
    });
    steps.push({
      id: "zero-youdo",
      say: `So what is ${a} times ${b}?`,
      equation: `${a} × ${b} = ?`,
      visual: { kind: "dots", rows: a, cols: b },
      cues: [{ at: 0.15, pointer: "equation" }],
      ask: {
        prompt: `What is ${a} × ${b}?`,
        answer: 0,
        hint: "Any number multiplied by zero is always 0.",
        isYouDo: true,
      },
    });
    return finish();
  }

  if (strategy === "one") {
    const n = a === 1 ? b : a;
    steps.push({
      id: "one-1",
      say:
        a === 1
          ? `Look: 1 row with ${b} ships across is just ${b}.`
          : `Look: ${a} rows with 1 ship in each row is just ${a}.`,
      equation: `${a} × ${b}`,
      visual: { kind: "dots", rows: a, cols: b },
      cues: [
        { at: 0.15, word: "row", pointer: "left-axis", pulse: "rows" },
        { at: 0.58, word: String(n), pointer: "top-axis", pulse: "cols" },
      ],
    });
    steps.push({
      id: "one-youdo",
      say: `So what is ${a} times ${b}?`,
      equation: `${a} × ${b} = ?`,
      visual: { kind: "dots", rows: a, cols: b, partLabelA: `${n} ships` },
      cues: [{ at: 0.2, pointer: "sweep-cols", pulse: "all" }],
      ask: {
        prompt: `What is ${a} × ${b}?`,
        answer: n,
        hint: `Any number multiplied by 1 is that number itself — so it is ${n}.`,
        isYouDo: true,
      },
    });
    return finish();
  }

  if (strategy === "tens") {
    const count = b === 10 ? a : b;
    const rows = count;
    const cols = 10;
    const counts = Array.from({ length: count }, (_, i) => (i + 1) * 10);

    if (a === 10 && b !== 10) {
      steps.push(makeTurnStep(a, b, rows, cols));
    }

    steps.push({
      id: "ten-1",
      say: `Here we have ${rows} rows, with 10 in every single row.`,
      equation: `${rows} rows of 10`,
      visual: { kind: "dots", rows, cols },
      cues: [
        { at: 0.2, word: "rows", pointer: "left-axis", pulse: "rows" },
        { at: 0.6, word: "10", pointer: "top-axis", pulse: "cols" },
      ],
    });
    steps.push({
      id: "ten-youdo",
      say: `Let's count by tens together: ${counts.slice(0, -1).join(", ")}... what comes next for ${a} times ${b}?`,
      equation: `${a} × ${b} = ?`,
      visual: { kind: "dots", rows, cols, rowCounts: counts.slice(0, -1) },
      cues: [{ at: 0.2, word: "count", pointer: "sweep-rows", pulse: "rows" }],
      ask: {
        prompt: `What is ${a} × ${b}?`,
        answer,
        hint: `Add 10 to ${counts[counts.length - 2] ?? 0}, or put a 0 after ${rows}.`,
        isYouDo: true,
      },
    });
    return finish();
  }

  if (strategy === "double") {
    const other = a === 2 ? b : a;
    if (b === 2 && a !== 2) {
      steps.push(makeTurnStep(a, b, 2, other));
    }
    steps.push({
      id: "dbl-youdo",
      say: `Here are 2 equal rows of ${other}: ${other} on top and ${other} below. What is ${other} plus ${other}?`,
      equation: `${other} + ${other} = ?`,
      visual: {
        kind: "dots",
        rows: 2,
        cols: other,
        splitRow: 1,
        leftSplitLabels: ["1", "1"],
        partLabelA: `${other}`,
        partLabelB: `${other}`,
      },
      cues: [
        { at: 0.25, word: "top", pointer: "top-half", pulse: "top" },
        { at: 0.6, word: "below", pointer: "bottom-half", pulse: "bottom" },
      ],
      ask: {
        prompt: `Double ${other}: what is ${a} × ${b}?`,
        answer,
        hint: `Add ${other} and ${other} together.`,
        isYouDo: true,
      },
    });
    return finish();
  }

  if (strategy === "fives") {
    const count = b === 5 ? a : b;
    const flipped = a === 5 && b !== 5;
    const pairs = Math.floor(count / 2);
    const hasLeftover = count % 2 === 1;
    const pairsTotal = pairs * 10;

    if (flipped) {
      steps.push(makeTurnStep(a, b, count, 5));
    }

    steps.push({
      id: "five-1",
      say: hasLeftover
        ? `Pair the rows into tens. That gives us ${pairs} ${pairs === 1 ? "group" : "groups"} of 10, with 1 row of 5 left over.`
        : `Pair every two rows of 5 together. That gives us ${pairs} neat groups of 10.`,
      equation: hasLeftover ? `${pairs === 1 ? "10" : `${pairs} × 10`} + 5` : `${pairs} × 10`,
      visual: {
        kind: "dots",
        rows: count,
        cols: 5,
        pairRowsOfFive: true,
        partLabelB: hasLeftover ? "+ 5" : undefined,
      },
      cues: [
        { at: 0.28, word: "10", pointer: "pairs-ten", pulse: "top" },
        ...(hasLeftover ? [{ at: 0.72, word: "5", pointer: "extra-row" as PointerTarget, pulse: "bottom" as const }] : []),
      ],
    });

    if (hasLeftover) {
      if (pairs >= 2) {
        steps.push({
          id: "five-2",
          say: `Let's count those ${pairs} groups of 10 first. What is ${pairs} times 10?`,
          equation: `${pairs} × 10 = ?`,
          visual: {
            kind: "dots",
            rows: count,
            cols: 5,
            pairRowsOfFive: true,
            dimPart: "bottom",
          },
          cues: [{ at: 0.2, pointer: "pairs-ten", pulse: "top" }],
          ask: {
            prompt: `What is ${pairs} × 10?`,
            answer: pairsTotal,
            hint: `Count ${pairs} tens: ${Array.from({ length: pairs }, (_, i) => (i + 1) * 10).join(", ")}.`,
            prereqKey: factKey(pairs, 10),
          },
        });
      }
      steps.push({
        id: "five-youdo",
        say: `Great! Now add that last row of 5. What is ${pairsTotal} plus 5?`,
        equation: `${pairsTotal} + 5 = ?`,
        visual: {
          kind: "dots",
          rows: count,
          cols: 5,
          pairRowsOfFive: true,
          partLabelB: `+ 5`,
        },
        cues: [{ at: 0.35, word: "5", pointer: "extra-row", pulse: "bottom" }],
        ask: {
          prompt: `Add the last row: ${pairsTotal} + 5 = ?`,
          answer,
          hint: `Start at ${pairsTotal} and add 5.`,
          isYouDo: true,
        },
      });
    } else {
      steps.push({
        id: "five-youdo",
        say: `Now count those ${pairs} groups of 10. What is ${a} times ${b}?`,
        equation: `${pairs} × 10 = ?`,
        visual: {
          kind: "dots",
          rows: count,
          cols: 5,
          pairRowsOfFive: true,
        },
        cues: [{ at: 0.2, pointer: "pairs-ten", pulse: "all" }],
        ask: {
          prompt: `What is ${a} × ${b}?`,
          answer,
          hint: `Count ${pairs} tens: ${Array.from({ length: pairs }, (_, i) => (i + 1) * 10).join(", ")}.`,
          prereqKey: pairs >= 2 ? factKey(pairs, 10) : undefined,
          isYouDo: true,
        },
      });
    }

    return finish();
  }

  if (strategy === "double-twice") {
    const other = a === 4 ? b : a;
    const half = 2 * other;
    if (b === 4 && a !== 4) {
      steps.push(makeTurnStep(a, b, 4, other));
    }

    steps.push({
      id: "d4-1",
      say: `Split the 4 rows right down the middle into 2 rows on top and 2 rows on the bottom.`,
      equation: `2 rows + 2 rows`,
      visual: { kind: "dots", rows: 4, cols: other, splitRow: 2, leftSplitLabels: ["2", "2"] },
      cues: [
        { at: 0.35, word: "top", pointer: "top-half", pulse: "top" },
        { at: 0.7, word: "bottom", pointer: "bottom-half", pulse: "bottom" },
      ],
    });
    steps.push({
      id: "d4-2",
      say: `Let's do the top half first. Double ${other} — what is 2 times ${other}?`,
      equation: `2 × ${other} = ?`,
      visual: {
        kind: "dots",
        rows: 4,
        cols: other,
        splitRow: 2,
        dimPart: "bottom",
        leftSplitLabels: ["2", "2"],
        partLabelA: `2 × ${other} = ?`,
      },
      cues: [{ at: 0.25, word: "top", pointer: "top-half", pulse: "top" }],
      ask: {
        prompt: `Top half: what is 2 × ${other}?`,
        answer: half,
        hint: `Double ${other}: ${other} + ${other}.`,
        prereqKey: factKey(2, other),
      },
    });
    steps.push({
      id: "d4-youdo",
      say: `Nice! Both halves are ${half}. Now double it one more time: what is ${half} plus ${half}?`,
      equation: `${half} + ${half} = ?`,
      visual: {
        kind: "dots",
        rows: 4,
        cols: other,
        splitRow: 2,
        leftSplitLabels: ["2", "2"],
        partLabelA: `${half}`,
        partLabelB: `${half}`,
      },
      cues: [
        { at: 0.15, word: "halves", pointer: "top-half", pulse: "top" },
        { at: 0.55, word: "double", pointer: "bottom-half", pulse: "bottom" },
      ],
      ask: {
        prompt: `Double again: ${half} + ${half} = ?`,
        answer,
        hint: `Add ${half} and ${half} together.`,
        isYouDo: true,
      },
    });
    return finish();
  }

  if (strategy === "near-ten") {
    const rows = b === 9 ? a : b;
    const big = rows * 10;
    if (a === 9 && b !== 9) {
      steps.push(makeTurnStep(a, b, rows, 9));
    }

    steps.push({
      id: "n9-1",
      say: `Let's add 1 pretend ship to each row so all ${rows} rows have 10 instead of 9.`,
      equation: `${rows} × 10 (with ${rows} extra)`,
      visual: { kind: "dots", rows, cols: 9, ghostCols: 1, topSplitLabels: ["9", "+1"] },
      cues: [
        { at: 0.3, word: "pretend", pointer: "ghost-col", pulse: "ghosts" },
        { at: 0.75, word: "10", pointer: "top-axis", pulse: "cols" },
      ],
    });
    steps.push({
      id: "n9-2",
      say: `Now every row has 10. That's easy — what is ${rows} times 10?`,
      equation: `${rows} × 10 = ?`,
      visual: { kind: "dots", rows, cols: 9, ghostCols: 1, topSplitLabels: ["9", "+1"], partLabelA: `${rows} × 10 = ?` },
      cues: [{ at: 0.25, word: "10", pointer: "top-axis", pulse: "all" }],
      ask: {
        prompt: `What is ${rows} × 10?`,
        answer: big,
        hint: `Put a zero after ${rows}.`,
        prereqKey: factKey(rows, 10),
      },
    });
    steps.push({
      id: "n9-youdo",
      say: `Now take back the ${rows} extra ships we added on the right. What is ${big} minus ${rows}?`,
      equation: `${big} − ${rows} = ?`,
      visual: {
        kind: "dots",
        rows,
        cols: 9,
        ghostCols: 1,
        ghostsCoral: true,
        topSplitLabels: ["9", "−1"],
        partLabelA: `${big}`,
        partLabelB: `− ${rows}`,
      },
      cues: [{ at: 0.25, word: "extra", pointer: "ghost-col", pulse: "ghosts" }],
      ask: {
        prompt: `Take back ${rows}: ${big} − ${rows} = ?`,
        answer,
        hint: `Count back ${rows} from ${big}.`,
        isYouDo: true,
      },
    });
    return finish();
  }

  if (strategy === "add-one-row") {
    let anchorRows: number;
    let cols: number;
    if (a === 3 || b === 3) {
      anchorRows = 2;
      cols = a === 3 ? b : a;
    } else {
      anchorRows = 5;
      cols = a === 6 ? b : a;
    }
    const totalRows = anchorRows + 1;
    const anchorVal = anchorRows * cols;

    if (a !== totalRows) {
      steps.push(makeTurnStep(a, b, totalRows, cols));
    }

    steps.push({
      id: "j1-1",
      say: `We can break ${totalRows} rows into ${anchorRows} easy rows on top, plus 1 extra row at the bottom.`,
      equation: `${anchorRows} rows + 1 row`,
      visual: {
        kind: "dots",
        rows: totalRows,
        cols,
        splitRow: anchorRows,
        leftSplitLabels: [String(anchorRows), "+1"],
      },
      cues: [
        { at: 0.35, word: "top", pointer: "top-half", pulse: "top" },
        { at: 0.72, word: "bottom", pointer: "extra-row", pulse: "bottom" },
      ],
    });
    steps.push({
      id: "j1-2",
      say: `Let's solve the blue top part first. What is ${anchorRows} times ${cols}?`,
      equation: `${anchorRows} × ${cols} = ?`,
      visual: {
        kind: "dots",
        rows: totalRows,
        cols,
        splitRow: anchorRows,
        dimPart: "bottom",
        leftSplitLabels: [String(anchorRows), "+1"],
        partLabelA: `${anchorRows} × ${cols} = ?`,
      },
      cues: [{ at: 0.25, word: "top", pointer: "top-half", pulse: "top" }],
      ask: {
        prompt: `Top part: what is ${anchorRows} × ${cols}?`,
        answer: anchorVal,
        hint: anchorRows === 2 ? `Double ${cols}: ${cols} + ${cols}.` : `Count ${cols} fives.`,
        prereqKey: factKey(anchorRows, cols),
      },
    });
    steps.push({
      id: "j1-youdo",
      say: `Now add that last gold row of ${cols} at the bottom. What is ${anchorVal} plus ${cols}?`,
      equation: `${anchorVal} + ${cols} = ?`,
      visual: {
        kind: "dots",
        rows: totalRows,
        cols,
        splitRow: anchorRows,
        leftSplitLabels: [String(anchorRows), "+1"],
        partLabelA: `${anchorVal}`,
        partLabelB: `+ ${cols}`,
      },
      cues: [{ at: 0.3, word: "bottom", pointer: "extra-row", pulse: "bottom" }],
      ask: {
        prompt: `Add the last row: ${anchorVal} + ${cols} = ?`,
        answer,
        hint: `Start at ${anchorVal} and add ${cols}.`,
        isYouDo: true,
      },
    });
    return finish();
  }

  if (strategy === "split-at-five") {
    const rows = Math.max(a, b);
    const cols = Math.min(a, b);
    const leftC = 5;
    const rightC = cols - 5;
    const p1 = rows * leftC;
    const p2 = rows * rightC;

    if (a !== rows) {
      steps.push(makeTurnStep(a, b, rows, cols));
    }

    steps.push({
      id: "sp-1",
      say: `Split each row of ${cols} into 5 on the left and ${rightC} on the right.`,
      equation: `${cols} = 5 + ${rightC}`,
      visual: { kind: "dots", rows, cols, splitCol: leftC, topSplitLabels: ["5", String(rightC)] },
      cues: [
        { at: 0.3, word: "left", pointer: "left-half", pulse: "left" },
        { at: 0.65, word: "right", pointer: "right-half", pulse: "right" },
      ],
    });
    steps.push({
      id: "sp-2",
      say: `Let's find the blue left part first. What is ${rows} times 5?`,
      equation: `${rows} × 5 = ?`,
      visual: {
        kind: "dots",
        rows,
        cols,
        splitCol: leftC,
        dimPart: "right",
        topSplitLabels: ["5", String(rightC)],
        partLabelA: `${rows} × 5 = ?`,
      },
      cues: [{ at: 0.25, word: "left", pointer: "left-half", pulse: "left" }],
      ask: {
        prompt: `Left part: what is ${rows} × 5?`,
        answer: p1,
        hint: `Count by 5s, ${rows} times.`,
        prereqKey: factKey(rows, 5),
      },
    });
    steps.push({
      id: "sp-3",
      say: `Great! Now let's find the gold right part. What is ${rows} times ${rightC}?`,
      equation: `${rows} × ${rightC} = ?`,
      visual: {
        kind: "dots",
        rows,
        cols,
        splitCol: leftC,
        dimPart: "left",
        topSplitLabels: ["5", String(rightC)],
        partLabelA: `${p1}`,
        partLabelB: `${rows} × ${rightC} = ?`,
      },
      cues: [{ at: 0.3, word: "right", pointer: "right-half", pulse: "right" }],
      ask: {
        prompt: `Right part: what is ${rows} × ${rightC}?`,
        answer: p2,
        hint: rightC === 2 ? `Double ${rows}: ${rows} + ${rows}.` : `Add ${rows} together ${rightC} times.`,
        prereqKey: rightC >= 2 ? factKey(rows, rightC) : undefined,
      },
    });
    steps.push({
      id: "sp-youdo",
      say: `Now put both parts back together. What is ${p1} plus ${p2}?`,
      equation: `${p1} + ${p2} = ?`,
      visual: {
        kind: "dots",
        rows,
        cols,
        splitCol: leftC,
        topSplitLabels: ["5", String(rightC)],
        partLabelA: `${p1}`,
        partLabelB: `${p2}`,
      },
      cues: [
        { at: 0.25, word: String(p1), pointer: "left-half", pulse: "left" },
        { at: 0.65, word: String(p2), pointer: "right-half", pulse: "right" },
      ],
      ask: {
        prompt: `Put both parts together: ${p1} + ${p2} = ?`,
        answer,
        hint: `Add ${p1} and ${p2}.`,
        isYouDo: true,
      },
    });
    return finish();
  }

  // MULTI-DIGIT PLACE-VALUE AREA MODEL (L4–L6)
  const small = Math.min(a, b);
  const big = Math.max(a, b);
  const rowParts = small >= 11 ? splitPlaceValue(small) : [small];
  const colParts = splitPlaceValue(big);
  const tones: Array<"cyan" | "amber" | "violet" | "emerald"> = ["cyan", "amber", "violet", "emerald"];

  const makeBoxes = (revealedUpTo: number, activeIdx: number): AreaBox[] => {
    const list: AreaBox[] = [];
    let idx = 0;
    for (const rp of rowParts) {
      for (const cp of colParts) {
        list.push({
          id: idx,
          rowPart: rp,
          colPart: cp,
          product: rp * cp,
          revealed: idx < revealedUpTo,
          active: idx === activeIdx,
          tone: tones[idx % tones.length],
        });
        idx++;
      }
    }
    return list;
  };

  const allBoxes = makeBoxes(0, -1);

  steps.push({
    id: "area-intro",
    say:
      rowParts.length === 1
        ? `Break ${big} across the top into ${colParts.join(" and ")}, with ${small} along the side.`
        : `Break ${small} down the side into ${rowParts.join(" and ")}, and ${big} across the top into ${colParts.join(" and ")}.`,
    equation:
      rowParts.length === 1
        ? `${small} × (${colParts.join(" + ")})`
        : `(${rowParts.join(" + ")}) × (${colParts.join(" + ")})`,
    visual: { kind: "area", rowParts, colParts, boxes: makeBoxes(0, -1) },
    cues: [
      { at: 0.35, word: "top", pointer: "top-axis", pulse: "cols" },
      { at: 0.7, word: "side", pointer: "left-axis", pulse: "rows" },
    ],
  });

  allBoxes.forEach((bx, idx) => {
    const ptr = (`area-${Math.min(3, idx)}`) as PointerTarget;
    steps.push({
      id: `area-box-${idx}`,
      say: `Let's solve box ${idx + 1}. What is ${bx.rowPart} times ${bx.colPart}?`,
      equation: `${bx.rowPart} × ${bx.colPart} = ?`,
      visual: { kind: "area", rowParts, colParts, boxes: makeBoxes(idx, idx) },
      cues: [{ at: 0.25, pointer: ptr }],
      ask: {
        prompt: `Box ${idx + 1}: ${bx.rowPart} × ${bx.colPart} = ?`,
        answer: bx.product,
        hint: `Multiply the leading digits, then attach the zeros.`,
        prereqKey: areaPrereqKey(bx.rowPart, bx.colPart),
      },
    });
  });

  const sumExpr = allBoxes.map((x) => x.product).join(" + ");
  steps.push({
    id: "area-youdo",
    say: `Now add all the boxes together to get the final answer: what is ${sumExpr}?`,
    equation: `${sumExpr} = ?`,
    visual: { kind: "area", rowParts, colParts, boxes: makeBoxes(allBoxes.length, -1) },
    cues: [{ at: 0.25, pointer: "equation", pulse: "all" }],
    ask: {
      prompt: `Add all the boxes: ${sumExpr} = ?`,
      answer,
      hint: `Add the partial products carefully.`,
      isYouDo: true,
    },
  });

  return finish();
}
