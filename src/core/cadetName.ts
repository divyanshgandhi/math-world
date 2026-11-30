/**
 * The cadet-name rules in one pure place, shared by the server (POST /api/player) and the sign-up screen.
 * A name is 1 to 24 characters of letters (any alphabet, accents included), digits, spaces, full stops, apostrophes and hyphens.
 * It is trimmed, inner runs of spaces collapse to one, and the first letter is shown capitalised.
 */
export const CADET_NAME_MAX = 24;

const ALLOWED = /^[\p{L}\p{M}\p{N}' .\-’]+$/u;
const chars = (s: string) => Array.from(s);

export type CadetNameProblem = "empty" | "long" | "symbols";

export type CadetNameResult =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly problem: CadetNameProblem };

/** Plain words for each problem, safe to show a child. */
export const CADET_NAME_WORDS: Readonly<Record<CadetNameProblem, string>> = {
  empty: "Type your name first.",
  long: `Names can be up to ${CADET_NAME_MAX} letters.`,
  symbols: "Use letters, numbers and spaces only.",
};

/** Trim and collapse runs of whitespace (including tabs and newlines) to one space. */
export function tidyCadetName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** Capitalise the first letter for display. Everything else is left as typed. */
export function displayCadetName(name: string): string {
  const c = chars(name);
  if (c.length === 0) return "";
  return c[0]!.toLocaleUpperCase() + c.slice(1).join("");
}

/** What an input field should hold: tidy at the edges and cut to the limit (never rejects). */
export function limitCadetName(raw: string): string {
  const spaced = raw.replace(/[\r\n\t]+/g, " ").replace(/^\s+/, "");
  return chars(spaced).slice(0, CADET_NAME_MAX).join("");
}

/** The name to save (already in display form), or the problem with it. */
export function checkCadetName(raw: unknown): CadetNameResult {
  if (typeof raw !== "string") return { ok: false, problem: "empty" };
  const name = tidyCadetName(raw);
  if (!name) return { ok: false, problem: "empty" };
  if (chars(name).length > CADET_NAME_MAX) return { ok: false, problem: "long" };
  if (!ALLOWED.test(name)) return { ok: false, problem: "symbols" };
  return { ok: true, name: displayCadetName(name) };
}
