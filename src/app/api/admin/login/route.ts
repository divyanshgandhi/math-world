import { NextResponse } from "next/server";
import { envGate } from "@/server/env";
import { z } from "zod";
import { adminFingerprint, configuredAdminToken, tokensMatch } from "@/server/admin";
import { clientIp, takeIpToken } from "@/server/rateLimit";
import { ADMIN_COOKIE_MAX_AGE_S, COOKIE_ADMIN, sessionSecret, setSignedCookie } from "@/server/cookies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const LoginSchema = z.object({ token: z.string().min(1).max(512) });

export async function POST(req: Request) {
  const token = configuredAdminToken();
  if (!token) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const notReady = envGate();
  if (notReady) return notReady;
  const waitS = takeIpToken("admin", clientIp(req.headers));
  if (waitS > 0) {
    return NextResponse.json({ error: "Too many tries" }, { status: 429, headers: { "Retry-After": String(waitS) } });
  }
  const body = await req.json().catch(() => null);
  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Token required" }, { status: 400 });
  }
  if (!tokensMatch(parsed.data.token, token)) {
    return NextResponse.json({ error: "Invalid admin token" }, { status: 401 });
  }
  const secret = sessionSecret();
  const res = NextResponse.json({ ok: true });
  setSignedCookie(res, COOKIE_ADMIN, adminFingerprint(token, secret), ADMIN_COOKIE_MAX_AGE_S, secret);
  return res;
}
