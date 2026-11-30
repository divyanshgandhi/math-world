/**
 * Which lines /api/voice will speak. The endpoint must not be a free voice service for any text, so a line has to
 * be one the game itself can say:
 *   1. a fixed line: the briefing, the auto-lesson line, the retry line;
 *   2. a lesson script line (what a step says, or its hint), for every fact the game can serve;
 *   3. a wrong-answer hint: either one of the baked hints, or the SHAPE of a hint from classifyError with any whole
 *      number in it (a guess far from the answer makes a gap past the baked range).
 * The shapes are not typed in here: each is made by calling classifyError itself and turning its numbers into
 * digit slots, so if the hint wording ever changes this follows it. Anything else is refused.
 */
import { classifyError } from "@/core";
import { bakedInventory } from "@/infra/voiceInventory";
import { voiceKey } from "@/infra/voiceText";

export const MAX_LINE_CHARS = 300;
/** A number in a hint is at most this many digits (a guess is a whole number of a few digits). */
const MAX_DIGITS = 7;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A sample line of every hint kind, with distinct numbers, turned into a pattern with digit slots. */
function hintShapes(): RegExp[] {
  // a=7, b=9, answer 63. Each guess lands in one classifyError branch, and every number in a line differs.
  const samples = [
    classifyError(7, 9, 16), // added_instead (guess = a + b)
    classifyError(7, 9, 630), // place_value, a zero too many
    classifyError(7, 9, 6), // place_value, a zero too few
    classifyError(7, 9, 60), // close_low
    classifyError(7, 9, 66), // close_high
    classifyError(7, 9, 20), // too_low
    classifyError(7, 9, 100), // too_high
  ].map((f) => f.tutorLine);
  return samples.map((line) => {
    const body = line
      .split(/(\d+)/)
      .map((part, i) => (i % 2 === 1 ? `\\d{1,${MAX_DIGITS}}` : escapeRe(part)))
      .join("");
    return new RegExp(`^${body}$`);
  });
}

let known: Set<string> | null = null;
let shapes: RegExp[] | null = null;

/** True when `text` is a line the game can say. */
export function isKnownLine(text: string): boolean {
  if (typeof text !== "string") return false;
  const key = voiceKey(text);
  if (!key || key.length > MAX_LINE_CHARS) return false;
  known ??= new Set(bakedInventory().keys());
  if (known.has(key)) return true;
  shapes ??= hintShapes();
  return shapes.some((re) => re.test(key));
}
