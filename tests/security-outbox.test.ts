import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it } from "vitest";
import { ensureSchema, type DB } from "../src/db";
import * as schema from "../src/db/schema";
import { CadetOutbox } from "../src/infra/outbox";
import { adminFingerprint, tokensMatch, verifyAdminCookie } from "../src/server/admin";
import {
  COOKIE_ADMIN,
  COOKIE_DEVICE_PLAYERS,
  COOKIE_PLAYER,
  signValue,
  verifyDevicePlayerIds,
  verifyPlayerId,
  verifyValue,
} from "../src/server/cookies";
import { runArchitectureChecks } from "../scripts/check-architecture";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    key(i: number) {
      return [...map.keys()][i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

describe("Security, Append-Only DB, Offline Outbox & Architecture Guardrails", () => {
  it("enforces HMAC cookie signatures, cookie-name binding, expiry, and admin token verification", () => {
    const secret = "test-secret-key-at-least-16-chars";
    const now = 1_700_000_000_000;
    const playerId = "11111111-2222-3333-4444-555555555555";

    const signedPlayer = signValue(COOKIE_PLAYER, playerId, 3600, secret, now);
    expect(verifyPlayerId(signedPlayer, secret, now + 1000)).toBe(playerId);

    // Tampered byte fails
    const tampered = signedPlayer.slice(0, -2) + (signedPlayer.endsWith("aa") ? "bb" : "aa");
    expect(verifyPlayerId(tampered, secret, now + 1000)).toBeNull();

    // Wrong secret fails
    expect(verifyPlayerId(signedPlayer, "other-secret-key-16-chars", now + 1000)).toBeNull();

    // Cross-cookie-name replay fails
    expect(verifyValue(COOKIE_DEVICE_PLAYERS, signedPlayer, secret, now + 1000)).toBeNull();

    // Expired cookie fails
    expect(verifyPlayerId(signedPlayer, secret, now + 3601 * 1000)).toBeNull();

    // Device player list verifies cleanly
    const signedList = signValue(COOKIE_DEVICE_PLAYERS, [playerId], 3600, secret, now);
    expect(verifyDevicePlayerIds(signedList, secret, now + 1000)).toEqual([playerId]);

    // Admin token fingerprint verifies and rejects wrong token
    const token = "super-secret-admin-token";
    expect(tokensMatch(token, token)).toBe(true);
    expect(tokensMatch("wrong-token", token)).toBe(false);
    const adminCookie = signValue(COOKIE_ADMIN, adminFingerprint(token, secret), 3600, secret, now);
    expect(verifyAdminCookie(adminCookie, token, secret, now + 1000)).toBe(true);
    expect(verifyAdminCookie(adminCookie, "rotated-token", secret, now + 1000)).toBe(false);
  });

  it("enforces append-only events trigger (UPDATE, DELETE, TRUNCATE throw) & idempotent client_id dedupe in PGlite", async () => {
    const client = new PGlite();
    const db = drizzle(client, { schema }) as unknown as DB;
    await ensureSchema(db);

    const [p] = await db.insert(schema.players).values({ name: "Maya", color: "#7ddc3e" }).returning();

    // Duplicate client_id inserts cleanly once via ON CONFLICT DO NOTHING
    await db
      .insert(schema.events)
      .values({ playerId: p.id, type: "attempt", clientId: "evt-dup-1", payload: { a: 3, b: 4, correct: true } })
      .onConflictDoNothing();
    await db
      .insert(schema.events)
      .values({ playerId: p.id, type: "attempt", clientId: "evt-dup-1", payload: { a: 3, b: 4, correct: true } })
      .onConflictDoNothing();

    const rows = await db.select().from(schema.events).where(eq(schema.events.playerId, p.id));
    expect(rows.length).toBe(1);

    // Append-only trigger MUST reject UPDATE, DELETE, and TRUNCATE!
    await expect(client.query("UPDATE events SET type = 'hacked' WHERE id = $1", [rows[0].id])).rejects.toThrow(
      /append-only/i
    );
    await expect(client.query("DELETE FROM events WHERE id = $1", [rows[0].id])).rejects.toThrow(/append-only/i);
    await expect(client.query("TRUNCATE TABLE events")).rejects.toThrow(/append-only/i);

    await client.close();
  });

  it("CadetOutbox survives 503 retries, 400 batch bisection, duplicate clientIds, and multi-tab offline writes", async () => {
    const storage = makeMemoryStorage();
    const received: string[] = [];
    let callCount = 0;

    const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
      callCount++;
      const parsed = JSON.parse(String(init?.body ?? "{}")) as {
        events: Array<{ clientId: string; payload: { bad?: boolean } }>;
      };
      // First call simulates transient 503 outage
      if (callCount === 1) return new Response("unavailable", { status: 503 });
      // If batch contains a poisoned event, return 400 so outbox bisects it out!
      if (parsed.events.some((e) => e.payload?.bad)) {
        return new Response("bad event", { status: 400 });
      }
      for (const e of parsed.events) {
        if (!received.includes(e.clientId)) received.push(e.clientId);
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const ob1 = new CadetOutbox("player-1", { storage, fetcher, maxBatchSize: 4 });
    ob1.enqueue({ type: "attempt", clientId: "c-001", payload: { a: 2, b: 3 } });
    ob1.enqueue({ type: "attempt", clientId: "c-bad", payload: { bad: true } });
    ob1.enqueue({ type: "attempt", clientId: "c-002", payload: { a: 4, b: 5 } });
    // Duplicate clientId ignored
    ob1.enqueue({ type: "attempt", clientId: "c-002", payload: { a: 4, b: 5 } });

    // Simulate a second tab writing an offline event while tab 1 is waiting
    const existing = JSON.parse(storage.getItem("mw:outbox:player-1") ?? "[]");
    existing.push({ type: "attempt", clientId: "c-tab2", payload: { a: 6, b: 7 } });
    storage.setItem("mw:outbox:player-1", JSON.stringify(existing));

    await ob1.flush(); // hits 503 on first call -> waiting
    await ob1.flush(); // bisects out c-bad, flushes c-001, c-002, and preserves c-tab2!
    await ob1.flush();

    expect(received).toContain("c-001");
    expect(received).toContain("c-002");
    expect(received).toContain("c-tab2");
    expect(received).not.toContain("c-bad");
    expect(ob1.getPendingCount()).toBe(0);
    expect(ob1.getSaveState()).toBe("saved");
    ob1.destroy();
  });

  it("passes all machine-enforced architecture guardrails (0 cycles, pure src/core, shell boundaries, storage allowlist)", () => {
    const report = runArchitectureChecks(process.cwd());
    expect(report.cycles).toEqual([]);
    expect(report.coreViolations).toEqual([]);
    expect(report.shellBoundaryViolations).toEqual([]);
    expect(report.localStorageViolations).toEqual([]);
    expect(report.darkPatternViolations).toEqual([]);
    expect(report.ok).toBe(true);
  });
});
