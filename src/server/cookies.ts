import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextResponse } from "next/server";

/** Active player UUID on this device (HMAC-signed). */
export const COOKIE_PLAYER = "mw_core_player";
/** Signed JSON list of player UUIDs created on THIS device — zero global player leak. */
export const COOKIE_DEVICE_PLAYERS = "mw_core_players";
/** Signed admin session cookie (token fingerprint). */
export const COOKIE_ADMIN = "mw_core_admin";

export const DEVICE_COOKIE_MAX_AGE_S = 180 * 24 * 60 * 60;
export const ADMIN_COOKIE_MAX_AGE_S = 12 * 60 * 60;

const DEV_FALLBACK_SECRET = "mathworld-core-dev-secret-not-for-production";

type Env = Readonly<Record<string, string | undefined>>;

export class ConfigError extends Error {}

let warnedDevSecret = false;

export function sessionSecret(env: Env = process.env): string {
  const configured = env.SESSION_SECRET;
  const isProd = env.NODE_ENV === "production";
  if (configured && configured.length >= (isProd ? 32 : 16)) return configured;
  if (isProd) {
    throw new ConfigError("SESSION_SECRET (>= 32 chars) is required in production.");
  }
  if (!warnedDevSecret) {
    warnedDevSecret = true;
    console.warn("[mathworld-core] SESSION_SECRET not set; using development fallback secret.");
  }
  return DEV_FALLBACK_SECRET;
}

function mac(name: string, body: string, secret: string): string {
  return createHmac("sha256", secret).update(`${name}.${body}`).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Signs any JSON payload bound to its cookie `name` and expiry (`maxAgeS`). */
export function signValue(
  name: string,
  payload: unknown,
  maxAgeS: number,
  secret: string,
  nowMs: number = Date.now()
): string {
  const exp = Math.floor(nowMs / 1000) + maxAgeS;
  const body = Buffer.from(JSON.stringify({ p: payload, exp })).toString("base64url");
  return `${body}.${mac(name, body, secret)}`;
}

/** Returns payload iff signature, cookie name binding, and expiry all verify; otherwise null. */
export function verifyValue(
  name: string,
  raw: string | undefined,
  secret: string,
  nowMs: number = Date.now()
): unknown {
  if (!raw) return null;
  const dot = raw.indexOf(".");
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!safeEqual(sig, mac(name, body, secret))) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || !("exp" in parsed) || !("p" in parsed)) {
      return null;
    }
    const rec = parsed as { exp: unknown; p: unknown };
    if (typeof rec.exp !== "number" || rec.exp * 1000 <= nowMs) return null;
    return rec.p;
  } catch {
    return null;
  }
}

export function verifyPlayerId(raw: string | undefined, secret: string, nowMs = Date.now()): string | null {
  const val = verifyValue(COOKIE_PLAYER, raw, secret, nowMs);
  return typeof val === "string" && val.length >= 8 ? val : null;
}

export function verifyDevicePlayerIds(raw: string | undefined, secret: string, nowMs = Date.now()): string[] {
  const val = verifyValue(COOKIE_DEVICE_PLAYERS, raw, secret, nowMs);
  if (!Array.isArray(val)) return [];
  return val.filter((id): id is string => typeof id === "string" && id.length >= 8).slice(0, 12);
}

export function setSignedCookie(
  res: NextResponse,
  name: string,
  payload: unknown,
  maxAgeS: number,
  secret: string,
  nowMs = Date.now()
) {
  const signed = signValue(name, payload, maxAgeS, secret, nowMs);
  res.cookies.set(name, signed, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && !(process.env.ALLOW_HTTP_LOCAL === "1" && process.env.VERCEL !== "1"),
    path: "/",
    maxAge: maxAgeS,
  });
}
