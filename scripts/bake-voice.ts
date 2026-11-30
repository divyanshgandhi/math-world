/**
 * Records every fixed line the game speaks into public/voice, so it plays instantly and offline.
 *
 *   bun run voice:bake                     record what is missing (safe to stop and run again)
 *   bun run voice:bake --prune             also delete clips no line uses any more
 *   bun run voice:check                    no network: exits 1 if any current line has no clip
 *   bun run voice:bake --force             record everything again
 *
 * The voice is Kokoro-82M on this Mac (manifest name "kokoro-mlx"): it needs the Python venv from docs/VOICE.md
 * (path in KOKORO_PYTHON). No network is used.
 * The list of lines comes from the code (src/infra/voiceInventory.ts), never from a hand-kept copy: the lessons,
 * the shell lines and the wrong-answer hints for every fact (texts made by calling classifyError).
 * Clips are made by src/server/voice.ts, the constants live in src/server/voice.ts.
 * Hints with a gap past HINT_GAP_MAX are not recorded: they are spoken live by /api/voice (Kokoro).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { bakedInventory, HINT_GAP_MAX } from "../src/infra/voiceInventory";
import { KOKORO_FORMAT_NAME, KOKORO_PROVIDER, KOKORO_SPEED, KOKORO_VOICE, normalizeSpokenMath } from "../src/server/voice";
import { KokoroSidecar } from "../src/server/kokoroSidecar";

export interface ManifestLine {
  src: string;
  ms: number;
  words: { w: string; s: number; e: number }[];
}
export interface VoiceManifest {
  version: 1;
  /** "kokoro-mlx" */
  provider: string;
  voice: string;
  /** Speaking speed: "0.95" */
  rate: string;
  speed?: number;
  format: string;
  lines: Record<string, ManifestLine>;
}

const OUT_DIR = path.join(process.cwd(), "public", "voice");
const MANIFEST = path.join(OUT_DIR, "manifest.json");

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);

/** The name written in the manifest. */
const manifestProvider = KOKORO_PROVIDER;

const spec = { voice: KOKORO_VOICE, rate: String(KOKORO_SPEED), format: KOKORO_FORMAT_NAME, speed: KOKORO_SPEED };

/** Lines whose spoken form changed after they were first recorded get a new name, so browsers never reuse the old audio. */
function spokenSalt(text: string): string {
  return /(\d+) and (\d+) and (\d+)/.test(text) ? "\nlist-v2" : "";
}

/** The clip name depends on the voice settings too, so changing them never reuses an old voice. */
export function clipName(text: string): string {
  const h = createHash("sha1").update(`${manifestProvider}|${spec.voice}|${spec.rate}|${spec.format}\n${text}${spokenSalt(text)}`).digest("hex");
  return `${h.slice(0, 12)}.mp3`;
}

function readManifest(): VoiceManifest | null {
  try {
    const m = JSON.parse(readFileSync(MANIFEST, "utf8")) as Partial<VoiceManifest>;
    return m && m.lines && typeof m.lines === "object" ? (m as VoiceManifest) : null;
  } catch {
    return null;
  }
}

function clipOk(src: string): boolean {
  const file = path.join(OUT_DIR, path.basename(src));
  return existsSync(file) && statSync(file).size > 0;
}

function writeManifest(lines: Record<string, ManifestLine>) {
  const m: VoiceManifest = { version: 1, provider: manifestProvider, ...spec, lines };
  const sorted = Object.fromEntries(Object.entries(lines).sort(([x], [y]) => x.localeCompare(y)));
  writeFileSync(MANIFEST, JSON.stringify({ ...m, lines: sorted }));
}

const inventory = bakedInventory();
const texts = [...inventory.keys()];
const existing = readManifest();
const chars = texts.reduce((n, t) => n + t.length, 0);

/* ------------------------------------------------------------------------------------------- --check */
if (flag("check")) {
  const lines = existing?.lines ?? {};
  const missing = texts.filter((t) => !lines[t] || !clipOk(lines[t].src));
  // The recordings must be in the voice the live hints will use, and each clip must belong to its line.
  const problems: string[] = [];
  if (existing && existing.provider !== KOKORO_PROVIDER) {
    problems.push(`the clips are ${existing.provider}, not ${KOKORO_PROVIDER} (run: bun run voice:bake --force --prune)`);
  }
  if (existing && existing.provider === manifestProvider && (existing.voice !== spec.voice || existing.rate !== spec.rate)) {
    problems.push(`the clips were made with voice ${existing.voice} at rate ${existing.rate}, not the current ${spec.voice} at ${spec.rate}`);
  }
  const renamed = texts.filter((t) => lines[t] && path.basename(lines[t].src) !== clipName(t));
  if (renamed.length) problems.push(`${renamed.length} clips do not match their line's voice settings (run: bun run voice:bake --force)`);
  console.log(`Voice check: ${texts.length - missing.length} of ${texts.length} lines have a clip.`);
  if (existing) console.log(`  clips are ${existing.provider}; hints with a gap past ${HINT_GAP_MAX} come live from /api/voice (Kokoro).`);
  if (missing.length) {
    for (const t of missing.slice(0, 15)) console.log(`  missing: ${t.slice(0, 90)}`);
    if (missing.length > 15) console.log(`  ... and ${missing.length - 15} more`);
    console.log("Run: bun run voice:bake");
    process.exit(1);
  }
  if (problems.length) {
    for (const p of problems) console.log(`  problem: ${p}`);
    process.exit(1);
  }
  process.exit(0);
}

/* ------------------------------------------------------------------------------------------- bake */
mkdirSync(OUT_DIR, { recursive: true });
const sameVoice =
  existing && existing.provider === manifestProvider && existing.voice === spec.voice && existing.rate === spec.rate;
const lines: Record<string, ManifestLine> = {};
const todo: string[] = [];
for (const t of texts) {
  const old = sameVoice && !flag("force") ? existing!.lines[t] : undefined;
  if (old && clipOk(old.src) && path.basename(old.src) === clipName(t)) lines[t] = old;
  else todo.push(t);
}
console.log(
  `${texts.length} lines (${chars.toLocaleString()} characters). ${texts.length - todo.length} already recorded, ${todo.length} to record with Kokoro.`
);

let done = 0;
let failed: string[] = [];
let lastError = "";
const started = Date.now();
const BACKOFF = [0, 800, 2000, 5000, 12000];

async function worker(kokoro: KokoroSidecar) {
  for (;;) {
    const text = todo.shift();
    if (text === undefined) return;
    const spoken = normalizeSpokenMath(text);
    let ok = false;
    for (const wait of BACKOFF) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      try {
        const r = await kokoro.synth(spoken);
        if (r.audio.length < 800) throw new Error("clip too small");
        const name = clipName(text);
        writeFileSync(path.join(OUT_DIR, name), r.audio);
        lines[text] = {
          src: `/voice/${name}`,
          ms: r.durationMs,
          words: r.words.map((w) => ({ w: w.word, s: w.startMs, e: w.endMs })),
        };
        ok = true;
        break;
      } catch (err) {
        if (!lastError) {
          lastError = String((err as Error)?.message ?? err);
          console.log(`  first error: ${lastError}`);
        }
      }
    }
    done++;
    if (!ok) failed.push(text);
    if (done % 25 === 0) {
      writeManifest(lines); // so a stopped run keeps its progress
      const secs = (Date.now() - started) / 1000;
      console.log(`  ${done}/${done + todo.length + 0} recorded in this run (${secs.toFixed(0)} s)${failed.length ? `, ${failed.length} failed` : ""}`);
    }
  }
}

if (todo.length) {
  const total = todo.length;
  const kokoro = new KokoroSidecar();
  // Kokoro is one process (the model is on the GPU), so one worker.
  await worker(kokoro);
  kokoro.close();
  console.log(`Recorded ${total - failed.length} of ${total} in ${((Date.now() - started) / 1000).toFixed(0)} s.`);
}

writeManifest(lines);

const referenced = new Set(Object.values(lines).map((l) => path.basename(l.src)));
const onDisk = readdirSync(OUT_DIR).filter((f) => f.endsWith(".mp3"));
const stale = onDisk.filter((f) => !referenced.has(f));
if (flag("prune")) {
  for (const f of stale) unlinkSync(path.join(OUT_DIR, f));
  console.log(`Pruned ${stale.length} unused clips.`);
} else if (stale.length) {
  console.log(`${stale.length} clips are no longer used. Run with --prune to delete them.`);
}

const bytes = [...referenced].reduce((n, f) => n + (existsSync(path.join(OUT_DIR, f)) ? statSync(path.join(OUT_DIR, f)).size : 0), 0);
const manifestKb = statSync(MANIFEST).size / 1024;
console.log(
  `Clips in use: ${referenced.size}, ${(bytes / 1048576).toFixed(2)} MB. Manifest: ${manifestKb.toFixed(0)} KB. Lines without a clip: ${failed.length}.`
);
if (failed.length) {
  for (const t of failed.slice(0, 10)) console.log(`  failed: ${t.slice(0, 90)}`);
  process.exit(1);
}
