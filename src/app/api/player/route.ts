import { desc, eq, inArray } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { AVATAR_IDS } from "@/core/avatars";
import { CADET_NAME_WORDS, checkCadetName } from "@/core/cadetName";
import { events, players } from "@/db/schema";
import {
  COOKIE_DEVICE_PLAYERS,
  COOKIE_PLAYER,
  DEVICE_COOKIE_MAX_AGE_S,
  sessionSecret,
  setSignedCookie,
  verifyDevicePlayerIds,
  verifyPlayerId,
} from "@/server/cookies";
import { envGate } from "@/server/env";
import { clientIp, takeIpToken } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const CreateSchema = z.object({
  name: z.string(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  avatar: z.enum(AVATAR_IDS).nullable().optional(),
});

const SwitchSchema = z.object({
  playerId: z.string().uuid(),
});

/**
 * GET /api/player — Strictly device-scoped!
 * Returns ONLY the active signed player + players previously created on THIS device,
 * and renews signed cookies on every sitting.
 */
export async function GET() {
  const notReady = envGate();
  if (notReady) return notReady;
  try {
    const secret = sessionSecret();
    const db = await getDb();
    const jar = await cookies();
    const activeId = verifyPlayerId(jar.get(COOKIE_PLAYER)?.value, secret);
    const deviceIds = verifyDevicePlayerIds(jar.get(COOKIE_DEVICE_PLAYERS)?.value, secret);

    const allIds = activeId && !deviceIds.includes(activeId) ? [activeId, ...deviceIds].slice(0, 12) : deviceIds;
    const devicePlayers =
      allIds.length > 0
        ? await db
            .select({ id: players.id, name: players.name, color: players.color, avatar: players.avatar, lastSeenAt: players.lastSeenAt })
            .from(players)
            .where(inArray(players.id, allIds))
            .orderBy(desc(players.lastSeenAt))
            .limit(12)
        : [];

    if (!activeId) {
      const res = NextResponse.json({ player: null, events: [], players: devicePlayers });
      if (devicePlayers.length > 0) {
        setSignedCookie(res, COOKIE_DEVICE_PLAYERS, devicePlayers.map((p) => p.id), DEVICE_COOKIE_MAX_AGE_S, secret);
      }
      return res;
    }

    const [player] = await db.select().from(players).where(eq(players.id, activeId)).limit(1);
    if (!player) {
      const res = NextResponse.json({ player: null, events: [], players: devicePlayers });
      res.cookies.delete(COOKIE_PLAYER);
      return res;
    }

    const log = await db
      .select({
        id: events.id,
        type: events.type,
        payload: events.payload,
        clientId: events.clientId,
        createdAt: events.createdAt,
      })
      .from(events)
      .where(eq(events.playerId, player.id))
      .orderBy(events.id);

    const res = NextResponse.json({ player, events: log, players: devicePlayers });
    // Renew device cookies on active sittings
    setSignedCookie(res, COOKIE_PLAYER, player.id, DEVICE_COOKIE_MAX_AGE_S, secret);
    setSignedCookie(
      res,
      COOKIE_DEVICE_PLAYERS,
      [player.id, ...devicePlayers.map((p) => p.id).filter((id) => id !== player.id)].slice(0, 12),
      DEVICE_COOKIE_MAX_AGE_S,
      secret
    );
    return res;
  } catch (err) {
    console.error("GET /api/player error:", err);
    return NextResponse.json({ error: "Database unavailable" }, { status: 500 });
  }
}

/**
 * POST /api/player — Create a new player OR switch to another player created on THIS device.
 * Switching to a playerId not in this device's signed cookie returns 403 Forbidden.
 */
export async function POST(req: Request) {
  const notReady = envGate();
  if (notReady) return notReady;
  try {
    const secret = sessionSecret();
    const jar = await cookies();
    const deviceIds = verifyDevicePlayerIds(jar.get(COOKIE_DEVICE_PLAYERS)?.value, secret);
    const body = await req.json();
    const db = await getDb();

    if (body && typeof body === "object" && "playerId" in body) {
      const parsed = SwitchSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: "Invalid playerId" }, { status: 400 });
      }
      if (!deviceIds.includes(parsed.data.playerId)) {
        return NextResponse.json({ error: "Player does not belong to this device" }, { status: 403 });
      }
      const [existing] = await db
        .select()
        .from(players)
        .where(eq(players.id, parsed.data.playerId))
        .limit(1);
      if (!existing) {
        return NextResponse.json({ error: "Player not found" }, { status: 404 });
      }
      await db.update(players).set({ lastSeenAt: new Date() }).where(eq(players.id, existing.id));

      const log = await db
        .select({
          id: events.id,
          type: events.type,
          payload: events.payload,
          clientId: events.clientId,
          createdAt: events.createdAt,
        })
        .from(events)
        .where(eq(events.playerId, existing.id))
        .orderBy(events.id);

      const res = NextResponse.json({ player: existing, events: log });
      setSignedCookie(res, COOKIE_PLAYER, existing.id, DEVICE_COOKIE_MAX_AGE_S, secret);
      setSignedCookie(
        res,
        COOKIE_DEVICE_PLAYERS,
        [existing.id, ...deviceIds.filter((id) => id !== existing.id)].slice(0, 12),
        DEVICE_COOKIE_MAX_AGE_S,
        secret
      );
      return res;
    }

    const parsed = CreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: CADET_NAME_WORDS.empty, problem: "empty" }, { status: 400 });
    }
    const checked = checkCadetName(parsed.data.name);
    if (!checked.ok) {
      return NextResponse.json({ error: CADET_NAME_WORDS[checked.problem], problem: checked.problem }, { status: 400 });
    }

    const waitS = takeIpToken("signup", clientIp(req.headers));
    if (waitS > 0) {
      return NextResponse.json(
        { error: "Too many new cadets from here. Try again in a minute." },
        { status: 429, headers: { "Retry-After": String(waitS) } }
      );
    }

    const [created] = await db
      .insert(players)
      .values({
        name: checked.name,
        color: parsed.data.color ?? "#7ddc3e",
        avatar: parsed.data.avatar ?? null,
      })
      .returning();

    const nextDeviceIds = [created.id, ...deviceIds.filter((id) => id !== created.id)].slice(0, 12);
    const res = NextResponse.json({ player: created, events: [] }, { status: 201 });
    setSignedCookie(res, COOKIE_PLAYER, created.id, DEVICE_COOKIE_MAX_AGE_S, secret);
    setSignedCookie(res, COOKIE_DEVICE_PLAYERS, nextDeviceIds, DEVICE_COOKIE_MAX_AGE_S, secret);
    return res;
  } catch (err) {
    console.error("POST /api/player error:", err);
    return NextResponse.json({ error: "Could not save player" }, { status: 500 });
  }
}

/** DELETE /api/player — Signs out active player cookie while keeping device sibling list intact. */
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(COOKIE_PLAYER);
  return res;
}
