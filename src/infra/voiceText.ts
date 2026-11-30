/**
 * Fixed spoken lines that live in the shell, and the one rule for turning a line into a lookup key.
 * Both the game and scripts/bake-voice.ts import this file, so what is recorded is what is asked for.
 */

/** The three briefing beats. They never contain the child's name. */
export const BRIEFING_LINES: readonly string[] = [
  `Welcome aboard, cadet! Alien fleets fly in neat rows. Here are 3 rows with 4 ships in each row. That's 3 times 4.`,
  `Type the total number of ships to charge your rocket, then press Fire. Hit the exact count, 12, and the whole fleet clears in one volley.`,
  `Never guess in the dark. Tap Show me how anytime and I will walk you through an easy trick so you actually understand it. Ready to fly?`,
];

/** Spoken before a lesson opens by itself after the third miss. */
export const AUTO_LESSON_LINE = "Let's walk through this trick together.";

/** Spoken when a practice miss has no hint of its own. */
export const RETRY_LINE = "Try again, or tap Show me how.";

/** Every constant line a shell speaks, besides the lesson scripts. */
export const SHELL_LINES: readonly string[] = [...BRIEFING_LINES, AUTO_LESSON_LINE, RETRY_LINE];

/**
 * The key a line is stored and looked up under: the text the child sees, trimmed, with runs of spaces
 * collapsed. The client and the bake both call this, so the two sides cannot drift apart.
 */
export function voiceKey(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export interface TimedWord {
  word: string;
  startMs: number;
  endMs: number;
}

/** What the voice says for a symbol the caption shows (the bake turns + into "plus" and so on). */
const SPOKEN_SYMBOL: Record<string, string> = { "+": "plus", "=": "equals", "×": "times", "−": "minus", "-": "minus" };

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Makes the timings line up with what the child reads: exactly one entry per space-separated token of `text`, in order.
 * The voice engine does not report words the way the caption shows them. It merges some ("4 ships in each row" comes
 * back as one word), says symbols as words ("+" is "plus") and says nothing for "?" or a dash. The caption lights
 * word number i, so index i must mean token i. A merged word is split by letter count. A token that is not spoken
 * gets a zero-length entry. If the two cannot be matched, the line is spread evenly over its tokens.
 */
export function alignWordsToText(text: string, spoken: readonly TimedWord[], durationMs: number): TimedWord[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  const exact = matchTokens(tokens, flattenSpoken(spoken));
  if (exact) return exact;

  const dur = Math.max(1, durationMs);
  return tokens.map((word, i) => ({
    word,
    startMs: Math.round((i / tokens.length) * dur),
    endMs: Math.round(((i + 1) / tokens.length) * dur),
  }));
}

/**
 * For a line that is still arriving: the timings of as many leading caption tokens as the spoken words so far
 * account for exactly. The rest of the tokens are spread evenly from the last matched word to `durationMs`.
 * Once the whole line is here, call alignWordsToText instead.
 */
export function alignWordsPartial(text: string, spoken: readonly TimedWord[], durationMs: number): TimedWord[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  const flat = flattenSpoken(spoken);
  for (let k = tokens.length; k >= 1; k--) {
    const head = matchTokens(tokens.slice(0, k), flat, true);
    if (!head) continue;
    const rest = tokens.slice(k);
    const from = head.length ? head[head.length - 1].endMs : 0;
    const span = Math.max(1, durationMs - from);
    return [
      ...head,
      ...rest.map((word, i) => ({
        word,
        startMs: Math.round(from + (i / rest.length) * span),
        endMs: Math.round(from + ((i + 1) / rest.length) * span),
      })),
    ];
  }
  const dur = Math.max(1, durationMs);
  return tokens.map((word, i) => ({
    word,
    startMs: Math.round((i / tokens.length) * dur),
    endMs: Math.round(((i + 1) / tokens.length) * dur),
  }));
}

/** Split merged words into one entry per word, sharing the span by letter count. */
function flattenSpoken(spoken: readonly TimedWord[]): TimedWord[] {
  const flat: TimedWord[] = [];
  for (const w of spoken) {
    const parts = w.word.split(/\s+/).filter(Boolean);
    if (parts.length <= 1) {
      flat.push(w);
      continue;
    }
    const total = parts.reduce((n, p) => n + p.length, 0) || 1;
    let at = w.startMs;
    for (const p of parts) {
      const len = Math.round(((w.endMs - w.startMs) * p.length) / total);
      flat.push({ word: p, startMs: at, endMs: at + len });
      at += len;
    }
  }
  return flat;
}

/**
 * One entry per token, or null when the tokens and the spoken words do not match. With `prefix` the spoken words
 * may run on past the last token (more of the line has arrived than these tokens cover).
 */
function matchTokens(tokens: string[], flat: TimedWord[], prefix = false): TimedWord[] | null {
  const out: TimedWord[] = [];
  let j = 0;
  for (const tk of tokens) {
    const n = norm(tk);
    const edge = out.length ? out[out.length - 1].endMs : 0;
    const zero = (): TimedWord => {
      const at = flat[j]?.startMs ?? edge;
      return { word: tk, startMs: Math.max(edge, at), endMs: Math.max(edge, at) };
    };
    if (!n) {
      const sym = SPOKEN_SYMBOL[tk];
      if (sym && flat[j] && norm(flat[j].word) === sym) out.push({ ...flat[j++], word: tk });
      else out.push(zero());
      continue;
    }
    const sp = flat[j];
    // A three part split ("100 and 20 and 4") is spoken as a list ("100, 20, and 4"), so the first "and" is not heard.
    if (n === "and" && (!sp || norm(sp.word) !== n) && /\d/.test(tokens[out.length - 1] ?? "") && /\d/.test(tokens[out.length + 1] ?? "")) {
      out.push(zero());
      continue;
    }
    if (sp && norm(sp.word) === n) {
      out.push({ word: tk, startMs: sp.startMs, endMs: sp.endMs });
      j++;
    } else {
      return null;
    }
  }
  return prefix || j === flat.length ? out : null;
}
