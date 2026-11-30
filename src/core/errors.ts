export type ErrorKind =
  | "added_instead"
  | "place_value"
  | "close_low"
  | "close_high"
  | "too_low"
  | "too_high";

export interface ErrorFeedback {
  kind: ErrorKind;
  shortTag: string;
  tutorLine: string;
}

/**
 * Classifies a wrong multiplication answer into warm, spoken-friendly feedback
 * with the exact numeric gap (no row/column jargon or ambiguous "too high" phrasing).
 */
export function classifyError(a: number, b: number, guess: number): ErrorFeedback {
  const answer = a * b;
  const diff = guess - answer;
  const gap = Math.abs(diff);

  if (a >= 2 && b >= 2 && guess === a + b) {
    return {
      kind: "added_instead",
      shortTag: `Need ${gap} more`,
      tutorLine: `Careful! ${guess} is ${a} plus ${b}, you have to multiply! You need ${gap} more.`,
    };
  }

  if (answer >= 10 && guess === answer * 10) {
    return {
      kind: "place_value",
      shortTag: `${gap} extra`,
      tutorLine: `Almost! Check the zero at the end, that's ${gap} extra.`,
    };
  }

  if (answer >= 10 && guess > 0 && guess === Math.floor(answer / 10)) {
    return {
      kind: "place_value",
      shortTag: `Need ${gap} more`,
      tutorLine: `Almost! Check the zero at the end, you need ${gap} more.`,
    };
  }

  if (diff < 0 && gap <= 5) {
    return {
      kind: "close_low",
      shortTag: `Need ${gap} more`,
      tutorLine: `So close! You need ${gap} more.`,
    };
  }

  if (diff > 0 && gap <= 5) {
    return {
      kind: "close_high",
      shortTag: `${gap} extra`,
      tutorLine: `So close! That's ${gap} extra, try ${gap} less.`,
    };
  }

  if (diff < 0) {
    return {
      kind: "too_low",
      shortTag: `Need ${gap} more`,
      tutorLine: `Too small! You need ${gap} more.`,
    };
  }

  return {
    kind: "too_high",
    shortTag: `${gap} extra`,
    tutorLine: `Too big! That's ${gap} extra, try a smaller number.`,
  };
}
