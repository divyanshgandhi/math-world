import { NextResponse } from "next/server";
import { envGate } from "@/server/env";
import { sessionSecret } from "@/server/cookies";
import { readDeviceIdentity } from "@/server/deviceGuard";
import { clientIp, takeIpToken, TokenBuckets, TTS_BURST, TTS_PER_MINUTE } from "@/server/rateLimit";
import { isKnownLine, MAX_LINE_CHARS } from "@/server/knownLine";
import { normalizeSpokenMath } from "@/infra/spokenMath";
import { voiceCacheKey } from "@/server/voiceKey";
import { backendConfig, hasEndFrame, openVoiceStream, wasBusy } from "@/server/voiceBackends";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const g = globalThis as unknown as { __mwVoiceBuckets?: TokenBuckets };
/** A new line is the costly part: each cadet gets a burst of 20 and 40 more a minute (same limits as before). */
const buckets = (g.__mwVoiceBuckets ??= new TokenBuckets(TTS_BURST, TTS_PER_MINUTE));

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/voice?text=<the line as the child reads it>[&v=<spec version>]
 *
 * The one URL the browser calls for a line that has no recording. The reply is the framed stream described in
 * tools/voice/voice_core.py (16-bit 24 kHz audio, one chunk a sentence, word times). The order of voices is
 * VOICE_ORDER (default mac,vercel); if none answers the status is 503 and the browser shows captions only.
 *
 * Who may ask: a cadet with a valid signed cookie, within the rate limit, for a line the game itself can say
 * (src/server/knownLine.ts). Any other text is a 400, so this is not a free voice for arbitrary text.
 *
 * Caching: the URL carries the text and the spec version, so the CDN stores a line by it. A line that is one
 * whole chunk is checked complete and sent as `public, s-maxage=31536000, immutable`; a longer line is streamed and
 * sent no-store, because a stream cut short must never be kept.
 */
export async function GET(req: Request) {
  const notReady = envGate();
  if (notReady) return notReady;

  const identity = readDeviceIdentity(req.headers.get("cookie"), sessionSecret());
  const deviceKey = identity.activeId ?? identity.deviceIds[0] ?? null;
  if (!deviceKey) return NextResponse.json({ error: "Sign in first" }, { status: 401, headers: NO_STORE });

  const url = new URL(req.url);
  const text = url.searchParams.get("text") ?? "";
  if (!text.trim() || text.length > MAX_LINE_CHARS) {
    return NextResponse.json({ error: `A line is 1 to ${MAX_LINE_CHARS} characters` }, { status: 400, headers: NO_STORE });
  }
  if (!isKnownLine(text)) {
    return NextResponse.json({ error: "Not a line the game says" }, { status: 400, headers: NO_STORE });
  }

  const waitS = Math.max(buckets.take(deviceKey), takeIpToken("voice", clientIp(req.headers)));
  if (waitS > 0) {
    return NextResponse.json(
      { error: "Too many new voice lines, try again in a moment" },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(waitS) } }
    );
  }

  const spoken = normalizeSpokenMath(text);
  const key = voiceCacheKey(spoken);
  const cfg = backendConfig(url.origin);
  const t0 = performance.now();
  // A prefetch says so in a header (not the URL, so the CDN keeps one copy of a line). It is dropped, not queued,
  // when the voice is busy with a line a child is waiting for.
  const lowPriority = req.headers.get("x-voice-prefetch") === "1";
  const opened = await openVoiceStream(text, cfg, { signal: req.signal, lowPriority });
  const attemptsHeader = opened.attempts.map((a) => `${a.backend}:${a.ok ? "ok" : a.why ?? "fail"}:${Math.round(a.ms)}`).join(",");
  if (!opened.response || !opened.backend) {
    if (lowPriority && wasBusy(opened)) {
      return NextResponse.json({ error: "Voice busy" }, { status: 429, headers: { ...NO_STORE, "Retry-After": "1", "X-Voice-Attempts": attemptsHeader } });
    }
    return NextResponse.json({ error: "Voice unavailable" }, { status: 503, headers: { ...NO_STORE, "X-Voice-Attempts": attemptsHeader } });
  }

  const upstream = opened.response;
  const chunks = Number(upstream.headers.get("x-voice-chunks") ?? "0");
  const headers: Record<string, string> = {
    "Content-Type": "application/octet-stream",
    "X-Voice-Key": key,
    "X-Voice-Backend": opened.backend,
    "X-Voice-Chunks": String(chunks),
    "X-Voice-Attempts": attemptsHeader,
    "Server-Timing": `voice;dur=${Math.round(performance.now() - t0)}`,
  };

  if (chunks === 1) {
    const bytes = new Uint8Array(await upstream.arrayBuffer());
    if (!hasEndFrame(bytes)) {
      return NextResponse.json({ error: "Voice unavailable" }, { status: 503, headers: NO_STORE });
    }
    return new Response(bytes, {
      headers: { ...headers, "Content-Length": String(bytes.length), "Cache-Control": "public, s-maxage=31536000, immutable" },
    });
  }
  return new Response(upstream.body, { headers: { ...headers, ...NO_STORE } });
}
