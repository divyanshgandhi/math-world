function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/**
 * Generates 4 smart, pedagogically realistic answer options for Weak-Spot Flashcard Practice:
 * - The exact answer (`a * b`)
 * - Off-by-one-row (`(a ± 1) * b`)
 * - Off-by-one-column (`a * (b ± 1)`)
 * - Classic misconception (`a + b` for small facts, or `±10` place-value slip for larger facts)
 * Guaranteed 4 unique non-negative integers, deterministically shuffled.
 */
export function buildPracticeChoices(a: number, b: number, seed = 0): number[] {
  const ans = a * b;
  const set = new Set<number>([ans]);

  const candidates: number[] = [];
  if (a > 0 && b > 0) {
    candidates.push((a + 1) * b);
    if (a > 1) candidates.push((a - 1) * b);
    candidates.push(a * (b + 1));
    if (b > 1) candidates.push(a * (b - 1));
    if (ans < 90 && a + b !== ans) candidates.push(a + b);
    if (ans >= 20) {
      candidates.push(ans + 10);
      if (ans > 10) candidates.push(ans - 10);
    }
    candidates.push(ans + 2, Math.max(0, ans - 2), ans + 1, Math.max(0, ans - 1));
  } else {
    // 0 × n or n × 0: classic distractors are the non-zero factor, 1, and n + 1
    const other = Math.max(a, b);
    candidates.push(other, 1, other + 1, other * 2, 10);
  }

  for (const c of candidates) {
    if (set.size >= 4) break;
    if (Number.isInteger(c) && c >= 0 && !set.has(c)) {
      set.add(c);
    }
  }

  // Fallback fill if ever < 4
  let bump = 1;
  while (set.size < 4) {
    if (!set.has(ans + bump)) set.add(ans + bump);
    bump++;
  }

  // Deterministic Fisher-Yates shuffle
  const arr = [...set];
  let h = stableHash(`${a}x${b}:${seed}`);
  for (let i = arr.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (i + 17), 16777619) >>> 0;
    const j = h % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
