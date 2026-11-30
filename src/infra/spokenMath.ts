/**
 * What a child hears for a line: symbols become words and a dash becomes a comma pause. The one TypeScript
 * definition; tools/voice/spoken.py is its twin, and tests/voice-live.test.ts proves they agree on every line in
 * public/voice/manifest.json. Used by the bake, the /api/voice route and the tests.
 */
export function normalizeSpokenMath(raw: string): string {
  return raw
    .replace(/(\d)\s*×\s*(\d)/g, "$1 times $2")
    .replace(/×/g, " times ")
    .replace(/(\d)\s*−\s*(\d)/g, "$1 minus $2")
    .replace(/−/g, " minus ")
    .replace(/(\d)\s*\+\s*(\d)/g, "$1 plus $2")
    .replace(/\s*=\s*/g, " equals ")
    .replace(/\s*—\s*/g, ", ")
    // "100 and 30 and 2" is read as one number ("132") when run together, so a three part split becomes a list.
    .replace(/(\d+) and (\d+) and (\d+)/g, "$1, $2, and $3")
    .replace(/\s+/g, " ")
    .trim();
}
