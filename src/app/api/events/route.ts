import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { events, players } from "@/db/schema";
import { envGate } from "@/server/env";
import { sessionSecret } from "@/server/cookies";
import { checkCadetHeader, readDeviceIdentity } from "@/server/deviceGuard";
import { MAX_BODY_BYTES, parseEventBody } from "@/server/eventContract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

/**
 * POST /api/events accepts one event or `{ events: [...] }` (up to 50) from `CadetOutbox`.
 * - 401: no signed player cookie. 400: no `x-cadet-id`. 409: that id is not the active player on this device.
 * - 400 with `index`: that one event is invalid (the client drops only it). Other 400s: the client bisects.
 * - Deduplicates on (player_id, client_id). The stored `correct` of an attempt is recomputed here.
 */
export async function POST(req: Request) {
  const notReady = envGate();
  if (notReady) return notReady;
  try {
    const secret = sessionSecret();
    const identity = readDeviceIdentity(req.headers.get("cookie"), secret);
    const guard = checkCadetHeader(req.headers.get("x-cadet-id"), identity);
    if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: guard.status });
    const playerId = guard.playerId;

    const declared = Number(req.headers.get("content-length") ?? 0);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "Body too large" }, { status: 400 });
    }
    const parsed = parseEventBody(await req.text());
    if (!parsed.ok) {
      return NextResponse.json(
        parsed.index === undefined ? { error: parsed.error } : { error: parsed.error, index: parsed.index },
        { status: parsed.status }
      );
    }

    const db = await getDb();
    const touched = await db
      .update(players)
      .set({ lastSeenAt: new Date() })
      .where(eq(players.id, playerId))
      .returning({ id: players.id });
    if (touched.length === 0) {
      return NextResponse.json({ error: "Unknown player" }, { status: 409 });
    }

    await db
      .insert(events)
      .values(
        parsed.events.map((ev) => ({
          playerId,
          type: ev.type,
          payload: ev.payload as Record<string, unknown>,
          clientId: ev.clientId,
        }))
      )
      .onConflictDoNothing();

    return NextResponse.json({ ok: true, count: parsed.events.length });
  } catch (err) {
    console.error("POST /api/events error:", err);
    return NextResponse.json({ error: "Could not record event" }, { status: 500 });
  }
}
