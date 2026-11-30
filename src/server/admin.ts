import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { foldEvents, getWeakSpotKeys, levelMeta, type StoredEvent } from "@/core";
import type { DB } from "@/db";
import { events, players } from "@/db/schema";
import { configuredAdminToken, MIN_ADMIN_TOKEN_LENGTH } from "./adminToken";
import { COOKIE_ADMIN, sessionSecret, verifyValue } from "./cookies";

export { configuredAdminToken, MIN_ADMIN_TOKEN_LENGTH };

export function tokensMatch(given: string, expected: string): boolean {
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

export function adminFingerprint(token: string, secret: string): string {
  return createHmac("sha256", secret).update(`admin-token.${token}`).digest("base64url");
}

export function verifyAdminCookie(raw: string | undefined, token: string, secret: string, nowMs = Date.now()): boolean {
  const val = verifyValue(COOKIE_ADMIN, raw, secret, nowMs);
  return typeof val === "string" && tokensMatch(val, adminFingerprint(token, secret));
}

export interface AdminPlayerRow {
  id: string;
  name: string;
  color: string;
  avatar: string | null;
  createdAt: string;
  lastSeenAt: string;
  eventCount: number;
  level: number;
  levelName: string;
  calibrating: boolean;
  totalSolved: number;
  cleanFirstTryPct: number;
  lessonsWatched: number;
  transferChecks: number;
  transferPasses: number;
  weakSpotCount: number;
  prereqGaps: string[];
  recentEvents: Array<{
    id: number;
    type: string;
    payload: Record<string, unknown>;
    createdAt: string;
  }>;
}

export async function buildAdminOverview(db: DB): Promise<AdminPlayerRow[]> {
  const allPlayers = await db.select().from(players).orderBy(desc(players.lastSeenAt)).limit(50);
  const rows: AdminPlayerRow[] = [];

  for (const p of allPlayers) {
    const rawLog = await db
      .select({
        id: events.id,
        type: events.type,
        payload: events.payload,
        clientId: events.clientId,
        createdAt: events.createdAt,
      })
      .from(events)
      .where(eq(events.playerId, p.id))
      .orderBy(events.id);

    const typedLog: StoredEvent[] = rawLog.map((r) => ({
      id: r.id,
      type: r.type as StoredEvent["type"],
      payload: r.payload,
      clientId: r.clientId,
      createdAt: r.createdAt,
    }));

    const state = foldEvents(typedLog);
    const adaptiveSolves = rawLog.filter(
      (e) => e.type === "attempt" && e.payload.correct === true && (e.payload.mode ?? "adaptive") === "adaptive"
    );
    const cleanSolves = adaptiveSolves.filter(
      (e) => Number(e.payload.attempts ?? 1) === 1 && !e.payload.usedLesson
    );
    const lessonsWatched = rawLog.filter((e) => e.type === "lesson_done").length;

    rows.push({
      id: p.id,
      name: p.name,
      color: p.color,
      avatar: p.avatar ?? null,
      createdAt: p.createdAt instanceof Date ? p.createdAt.toISOString() : String(p.createdAt),
      lastSeenAt: p.lastSeenAt instanceof Date ? p.lastSeenAt.toISOString() : String(p.lastSeenAt),
      eventCount: rawLog.length,
      level: state.level,
      levelName: levelMeta(state.level).shortName,
      calibrating: state.calibrating,
      totalSolved: state.totalSolved,
      cleanFirstTryPct:
        adaptiveSolves.length > 0 ? Math.round((cleanSolves.length / adaptiveSolves.length) * 100) : 0,
      lessonsWatched,
      transferChecks: state.transferChecks,
      transferPasses: state.transferPasses,
      weakSpotCount: getWeakSpotKeys(state).length,
      prereqGaps: state.prereqGaps,
      recentEvents: rawLog.slice(-60).map((r) => ({
        id: r.id,
        type: r.type,
        payload: r.payload,
        createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
      })),
    });
  }

  return rows;
}

export { sessionSecret };
