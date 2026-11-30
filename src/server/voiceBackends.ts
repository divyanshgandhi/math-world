/**
 * Where /api/voice gets a line's audio, in order. VOICE_ORDER is a comma list of "mac" and "vercel"
 * (default "mac,vercel"). Each backend returns the same framed stream (see tools/voice/voice_core.py).
 *   mac     the Mac voice server (MAC_VOICE_URL, default http://127.0.0.1:3560 off Vercel), with the bearer token.
 *           No first byte within MAC_FIRST_BYTE_MS (1200) counts as down, and is not asked again for MAC_DOWN_MS.
 *   vercel  the Python function api/voice_py.py (only where VERCEL=1, or VOICE_VERCEL_URL is set).
 * When every backend in the order fails the caller answers 503 and the browser shows captions. No other voice.
 * The token never leaves the server: it is only ever put on the request made here.
 */
export type Backend = "mac" | "vercel";

export const DEFAULT_ORDER: readonly Backend[] = ["mac", "vercel"];
export const MAC_FIRST_BYTE_MS = 1200;
export const VERCEL_FIRST_BYTE_MS = 8000;
export const MAC_DOWN_MS = 15_000;
export const LOCAL_MAC_URL = "http://127.0.0.1:3560";

export function parseVoiceOrder(raw: string | undefined): Backend[] {
  if (raw === undefined || raw.trim() === "") return [...DEFAULT_ORDER];
  const out: Backend[] = [];
  for (const part of raw.toLowerCase().split(",")) {
    const name = part.trim();
    if ((name === "mac" || name === "vercel") && !out.includes(name)) out.push(name);
  }
  return out; // "off" or nonsense gives an empty order: captions only
}

export interface Attempt {
  backend: Backend;
  ok: boolean;
  ms: number;
  why?: string;
}

export interface VoiceBackendConfig {
  order: readonly Backend[];
  macUrl: string | null;
  token: string;
  vercelUrl: string | null;
  macFirstByteMs?: number;
  vercelFirstByteMs?: number;
}

/** The environment as the route sees it. `origin` is this deployment's own address. */
export function backendConfig(origin: string, env: Record<string, string | undefined> = process.env): VoiceBackendConfig {
  const onVercel = env.VERCEL === "1";
  return {
    order: parseVoiceOrder(env.VOICE_ORDER),
    macUrl: env.MAC_VOICE_URL?.replace(/\/+$/, "") || (onVercel ? null : LOCAL_MAC_URL),
    token: env.MAC_VOICE_TOKEN ?? "",
    vercelUrl: env.VOICE_VERCEL_URL?.replace(/\/+$/, "") || (onVercel ? `${origin}/api/voice_py` : null),
    // A hosted site far from the Mac needs longer for the first byte (MAC_FIRST_BYTE_MS, e.g. 2000).
    macFirstByteMs: Number(env.MAC_FIRST_BYTE_MS) > 0 ? Number(env.MAC_FIRST_BYTE_MS) : undefined,
  };
}

/** Remembers a Mac that did not answer, so the next lines skip straight to the next backend for a while. */
export class DownMemory {
  private until = new Map<Backend, number>();
  isDown(b: Backend, now: number): boolean {
    return (this.until.get(b) ?? 0) > now;
  }
  markDown(b: Backend, now: number, forMs = MAC_DOWN_MS) {
    this.until.set(b, now + forMs);
  }
  clear(b: Backend) {
    this.until.delete(b);
  }
}

export const sharedDown = new DownMemory();

export interface OpenResult {
  response: Response | null;
  backend: Backend | null;
  attempts: Attempt[];
}

/** True when the last attempt failed only because the voice was busy (a 429), not because it is down. */
export function wasBusy(r: OpenResult): boolean {
  return r.attempts.length > 0 && r.attempts[r.attempts.length - 1].why === "status 429";
}

async function tryBackend(
  backend: Backend,
  text: string,
  cfg: VoiceBackendConfig,
  fetchImpl: typeof fetch,
  outer: AbortSignal | undefined,
  low: boolean
): Promise<{ response: Response | null; why?: string }> {
  const base = backend === "mac" ? (cfg.macUrl ? `${cfg.macUrl}/voice` : null) : cfg.vercelUrl;
  if (!base) return { response: null, why: "not configured" };
  const url = `${base}${base.includes("?") ? "&" : "?"}text=${encodeURIComponent(text)}${low ? "&prio=low" : ""}`;
  const limit = backend === "mac" ? (cfg.macFirstByteMs ?? MAC_FIRST_BYTE_MS) : (cfg.vercelFirstByteMs ?? VERCEL_FIRST_BYTE_MS);
  const ctl = new AbortController();
  const onOuter = () => ctl.abort();
  outer?.addEventListener("abort", onOuter, { once: true });
  const timer = setTimeout(() => ctl.abort(), limit);
  try {
    const headers: Record<string, string> = {};
    if (cfg.token) headers.authorization = `Bearer ${cfg.token}`;
    const res = await fetchImpl(url, { headers, signal: ctl.signal, cache: "no-store" });
    clearTimeout(timer); // the first byte is here: from now on only the caller's abort stops it
    if (!res.ok || !res.body) {
      void res.body?.cancel().catch(() => {});
      return { response: null, why: `status ${res.status}` };
    }
    return { response: res };
  } catch (e) {
    clearTimeout(timer);
    return { response: null, why: ctl.signal.aborted && !outer?.aborted ? `no first byte in ${limit} ms` : (e as Error).name || "error" };
  } finally {
    outer?.removeEventListener("abort", onOuter);
  }
}

/** Opens the first backend in `cfg.order` that answers. */
export async function openVoiceStream(
  text: string,
  cfg: VoiceBackendConfig,
  opts: { fetchImpl?: typeof fetch; signal?: AbortSignal; down?: DownMemory; now?: () => number; lowPriority?: boolean } = {}
): Promise<OpenResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const down = opts.down ?? sharedDown;
  const now = opts.now ?? Date.now;
  const attempts: Attempt[] = [];
  for (const backend of cfg.order) {
    const t0 = now();
    if (backend === "mac" && down.isDown("mac", t0)) {
      attempts.push({ backend, ok: false, ms: 0, why: "marked down" });
      continue;
    }
    const { response, why } = await tryBackend(backend, text, cfg, fetchImpl, opts.signal, opts.lowPriority ?? false);
    const ms = now() - t0;
    if (response) {
      if (backend === "mac") down.clear("mac");
      attempts.push({ backend, ok: true, ms });
      return { response, backend, attempts };
    }
    // Remember the Mac as down only when asking it cost time (no first byte in time). A refused connection, as while
    // the voice server is still loading, fails at once, so the next line simply asks again.
    if (backend === "mac" && why?.startsWith("no first byte")) down.markDown("mac", now());
    attempts.push({ backend, ok: false, ms, why });
    if (opts.signal?.aborted) break;
    // A prefetch is optional: when the first voice is simply busy, give up rather than load the next one.
    if (opts.lowPriority && why === "status 429") break;
  }
  return { response: null, backend: null, attempts };
}

/** True when `bytes` ends with the "end" frame, so a short body is never cached as if it were whole. */
export function hasEndFrame(bytes: Uint8Array): boolean {
  let i = 0;
  let lastJson = "";
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (i + 5 <= bytes.length) {
    const kind = bytes[i];
    const len = dv.getUint32(i + 1, true);
    if (i + 5 + len > bytes.length) return false;
    if (kind === 1) lastJson = new TextDecoder().decode(bytes.subarray(i + 5, i + 5 + len));
    i += 5 + len;
  }
  return i === bytes.length && lastJson.includes('"type":"end"');
}
