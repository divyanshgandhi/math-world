/** A token bucket per key (one key per device). In memory, so each server instance counts for itself. */
export class TokenBuckets {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(
    private readonly burst: number,
    private readonly perMinute: number,
    private readonly maxKeys = 5000
  ) {}

  /** Takes one token. Returns 0 when allowed, otherwise the seconds to wait before the next token. */
  take(key: string, nowMs: number = Date.now()): number {
    const ratePerMs = this.perMinute / 60_000;
    const b = this.buckets.get(key) ?? { tokens: this.burst, at: nowMs };
    const tokens = Math.min(this.burst, b.tokens + Math.max(0, nowMs - b.at) * ratePerMs);
    this.buckets.delete(key);
    if (tokens >= 1) {
      this.buckets.set(key, { tokens: tokens - 1, at: nowMs });
      this.trim();
      return 0;
    }
    this.buckets.set(key, { tokens, at: nowMs });
    this.trim();
    return Math.max(1, Math.ceil((1 - tokens) / ratePerMs / 1000));
  }

  private trim() {
    while (this.buckets.size > this.maxKeys) {
      const oldest = this.buckets.keys().next().value;
      if (oldest === undefined) break;
      this.buckets.delete(oldest);
    }
  }
}

export const TTS_BURST = 20;
export const TTS_PER_MINUTE = 40;

/**
 * The caller's address as the platform reports it (Vercel sets x-forwarded-for). Used as a second, wider limit key
 * so a script cannot dodge the per-cadet limit by minting fresh cadets. Falls back to one shared key, which is
 * safe: the IP limits are generous (a whole classroom can sit behind one address).
 */
export function clientIp(headers: Headers): string {
  const fwd = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || headers.get("x-real-ip")?.trim() || "unknown";
}

const g = globalThis as unknown as { __mwIpLimits?: Record<string, TokenBuckets> };
const ipLimits = (g.__mwIpLimits ??= {});

/** Per-address limits. In memory, so on serverless each warm instance counts for itself (best effort). */
export function takeIpToken(name: "voice" | "signup" | "admin", ip: string): number {
  const cfg = { voice: [120, 240], signup: [60, 30], admin: [8, 6] }[name];
  const b = (ipLimits[name] ??= new TokenBuckets(cfg[0]!, cfg[1]!));
  return b.take(ip);
}
