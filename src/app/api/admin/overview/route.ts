import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { envGate } from "@/server/env";
import { getDb } from "@/db";
import { buildAdminOverview, configuredAdminToken, verifyAdminCookie } from "@/server/admin";
import { COOKIE_ADMIN, sessionSecret } from "@/server/cookies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

export async function GET() {
  const token = configuredAdminToken();
  if (!token) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const notReady = envGate();
  if (notReady) return notReady;
  const secret = sessionSecret();
  const jar = await cookies();
  if (!verifyAdminCookie(jar.get(COOKIE_ADMIN)?.value, token, secret)) {
    return NextResponse.json({ error: "Admin login required" }, { status: 401 });
  }
  const db = await getDb();
  const players = await buildAdminOverview(db);
  return NextResponse.json({ players });
}
