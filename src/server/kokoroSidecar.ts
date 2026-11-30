/**
 * Runs Kokoro-82M on this Mac as a long-lived Python sidecar (tools/voice/kokoro_bake.py). Used by the bake script
 * only, never by the web app, so the Next bundle does not trace the project for a process spawn. A local live server
 * can reuse this class later.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import {
  estimateWordTimings,
  KOKORO_DEFAULT_PYTHON_REL,
  KOKORO_PROVIDER,
  KOKORO_SPEED,
  KOKORO_VOICE,
  type SynthResult,
} from "./voice";

/**
 * One long-lived Python process (tools/voice/kokoro_bake.py) that holds the Kokoro model and answers one line at a
 * time over JSONL. Python is KOKORO_PYTHON (default: the venv from docs/VOICE.md). Used by the bake; a local live
 * server can reuse it later. Lines are queued, so callers may fire many at once.
 */
export class KokoroSidecar {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private buf = "";
  private waiting = new Map<string, (r: { ok: boolean; ms?: number; words?: [string, number, number][]; error?: string }) => void>();
  private seq = 0;
  private tmp = mkdtempSync(path.join(tmpdir(), "mw-kokoro-"));
  private chain: Promise<unknown> = Promise.resolve();

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    const python = process.env.KOKORO_PYTHON || path.join(homedir(), KOKORO_DEFAULT_PYTHON_REL);
    const venv = path.resolve(path.dirname(python), "..");
    const script = path.join(process.cwd(), "tools", "voice", "kokoro_bake.py");
    const proc = spawn(python, [script], {
      // misaki shells out to uv unless the venv is on PATH
      env: { ...process.env, VIRTUAL_ENV: venv, PATH: `${path.dirname(python)}:${process.env.PATH ?? ""}`, KOKORO_VOICE, KOKORO_SPEED: String(KOKORO_SPEED) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc = proc;
    this.ready = new Promise<void>((resolve, reject) => {
      proc.on("error", (e) => reject(new Error(`cannot start Kokoro (${python}): ${e.message}. See docs/VOICE.md`)));
      proc.on("exit", (code) => {
        this.proc = null;
        const err = new Error(`Kokoro sidecar exited (${code})`);
        reject(err);
        for (const w of this.waiting.values()) w({ ok: false, error: err.message });
        this.waiting.clear();
      });
      proc.stdout.on("data", (d: Buffer) => {
        this.buf += d.toString();
        let i: number;
        while ((i = this.buf.indexOf("\n")) >= 0) {
          const line = this.buf.slice(0, i).trim();
          this.buf = this.buf.slice(i + 1);
          if (!line.startsWith("{")) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.ready) resolve();
            else this.waiting.get(msg.key)?.(msg);
          } catch {
            // not ours
          }
        }
      });
    });
    return this.ready;
  }

  /** Makes one clip. `spoken` is already normalised. Timings come from the model. */
  synth(spoken: string): Promise<SynthResult> {
    const run = async (): Promise<SynthResult> => {
      await this.start();
      const key = `k${++this.seq}`;
      const out = path.join(this.tmp, `${key}.mp3`);
      const reply = new Promise<{ ok: boolean; ms?: number; words?: [string, number, number][]; error?: string }>((res) => this.waiting.set(key, res));
      this.proc!.stdin.write(JSON.stringify({ key, text: spoken, out }) + "\n");
      const r = await reply;
      this.waiting.delete(key);
      if (!r.ok) throw new Error(r.error || "Kokoro failed");
      const audio = readFileSync(out);
      rmSync(out, { force: true });
      const words = (r.words ?? []).map(([word, startMs, endMs]) => ({ word, startMs, endMs }));
      return {
        audio,
        mime: "audio/mpeg",
        durationMs: r.ms ?? 0,
        words: words.length ? words : estimateWordTimings(spoken, r.ms ?? 0),
        provider: KOKORO_PROVIDER,
      };
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  close() {
    try {
      this.proc?.stdin.end();
      this.proc?.kill();
    } catch {
      // already gone
    }
    this.proc = null;
    rmSync(this.tmp, { recursive: true, force: true });
  }
}
