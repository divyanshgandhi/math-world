import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { envProblems } from "@/server/env";
import voiceManifest from "../../../../public/voice/manifest.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const NO_STORE = { "Cache-Control": "no-store" };

/** GET /api/health: is the database reachable, and how many voice lines are baked in. No secrets, no names. */
export async function GET() {
  const baked = Object.keys(voiceManifest.lines ?? {}).length;
  let db: "ok" | "down" = "down";
  const setup = envProblems().length === 0 ? "complete" : "incomplete";
  if (setup === "complete") {
    try {
      const conn = await getDb();
      await conn.execute(sql`SELECT 1`);
      db = "ok";
    } catch {
      db = "down";
    }
  }
  const ok = db === "ok";
  return NextResponse.json({ ok, db, setup, voice: { baked } }, { status: ok ? 200 : 503, headers: NO_STORE });
}
