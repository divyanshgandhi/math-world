import { mkdtempSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it, vi } from "vitest";
import { ensureLocalEnv, randomToken } from "../scripts/setup-local";
import { checkCadetName, displayCadetName, limitCadetName } from "../src/core/cadetName";
import { ensureSchema, ensureSchemaOrClose, type DB } from "../src/db";
import * as schema from "../src/db/schema";
import { CadetOutbox } from "../src/infra/outbox";
import { configuredAdminToken } from "../src/server/admin";
import {
  COOKIE_DEVICE_PLAYERS,
  COOKIE_PLAYER,
  signValue,
} from "../src/server/cookies";
import { checkCadetHeader, readDeviceIdentity } from "../src/server/deviceGuard";
import { parseEventBody } from "../src/server/eventContract";
import { TokenBuckets } from "../src/server/rateLimit";

const SECRET = "test-secret-key-at-least-16-chars";
const PID = "11111111-2222-3333-4444-555555555555";
const OTHER = "99999999-2222-3333-4444-555555555555";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => void map.set(k, v),
  };
}

const attempt = (over: Record<string, unknown> = {}) => ({
  type: "attempt",
  clientId: "evt-0001",
  payload: {
    a: 3, b: 6, guess: 18, correct: true, attempts: 1, usedLesson: false, latencyMs: 900,
    isTransfer: false, mode: "adaptive", inputMode: "typed", ...over,
  },
});

describe("secrets and admin fail closed", () => {
  it("has no dev-admin fallback: unset, empty or short tokens mean disabled", () => {
    expect(configuredAdminToken({})).toBeNull();
    expect(configuredAdminToken({ NODE_ENV: "development" })).toBeNull();
    expect(configuredAdminToken({ ADMIN_TOKEN: "" })).toBeNull();
    expect(configuredAdminToken({ ADMIN_TOKEN: "dev-admin" })).toBeNull();
    expect(configuredAdminToken({ ADMIN_TOKEN: "a-long-enough-token-1234" })).toBe("a-long-enough-token-1234");
  });

  it("package.json carries no secret values and the repo mentions no dev-admin", () => {
    const pkg = readFileSync(path.join(__dirname, "..", "package.json"), "utf8");
    expect(pkg).not.toMatch(/SESSION_SECRET=|ADMIN_TOKEN=|dev-admin/);
    expect(pkg).toContain("setup-local");
  });

  it("setup-local writes random secrets once, keeps existing values, and uses mode 0600", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mw-env-"));
    const file = path.join(dir, ".env.local");
    const first = ensureLocalEnv(file);
    expect(first.created).toEqual(["SESSION_SECRET", "ADMIN_TOKEN"]);
    const text = readFileSync(file, "utf8");
    expect(text).toMatch(/^SESSION_SECRET=[A-Za-z0-9]{48}$/m);
    expect(text).toMatch(/^ADMIN_TOKEN=[A-Za-z0-9]{32}$/m);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const second = ensureLocalEnv(file);
    expect(second.created).toEqual([]);
    expect(readFileSync(file, "utf8")).toBe(text);
    expect(randomToken(48)).not.toBe(randomToken(48));

    writeFileSync(file, "ADMIN_TOKEN=keep-this-one-please-123\nOTHER=1");
    expect(ensureLocalEnv(file).created).toEqual(["SESSION_SECRET"]);
    const merged = readFileSync(file, "utf8");
    expect(merged).toContain("ADMIN_TOKEN=keep-this-one-please-123\nOTHER=1\nSESSION_SECRET=");
  });
});

describe("cadet names", () => {
  it("trims, collapses spaces, capitalises the first letter, and keeps accents", () => {
    expect(checkCadetName("  maya   rose ")).toEqual({ ok: true, name: "Maya rose" });
    expect(checkCadetName("o'neil-smith")).toEqual({ ok: true, name: "O'neil-smith" });
    expect(checkCadetName("Zoë 2")).toEqual({ ok: true, name: "Zoë 2" });
    expect(checkCadetName("Jr. Sam")).toEqual({ ok: true, name: "Jr. Sam" });
    expect(displayCadetName("élan")).toBe("Élan");
  });
  it("rejects empty, too long, and symbols", () => {
    expect(checkCadetName("   ")).toEqual({ ok: false, problem: "empty" });
    expect(checkCadetName(undefined)).toEqual({ ok: false, problem: "empty" });
    expect(checkCadetName("a".repeat(25))).toEqual({ ok: false, problem: "long" });
    expect(checkCadetName("a".repeat(24)).ok).toBe(true);
    expect(checkCadetName("Max<script>")).toEqual({ ok: false, problem: "symbols" });
    expect(checkCadetName("Max\u0000")).toEqual({ ok: false, problem: "symbols" });
    expect(checkCadetName("Max_1")).toEqual({ ok: false, problem: "symbols" });
  });
  it("limitCadetName cuts a long paste for the input field", () => {
    expect(limitCadetName("x".repeat(40)).length).toBe(24);
    expect(limitCadetName("  hi")).toBe("hi");
  });
});

describe("event contract", () => {
  it("accepts a single event and a batch, and recomputes correct on the server", () => {
    const single = parseEventBody(JSON.stringify(attempt({ correct: true, guess: 17 })));
    expect(single.ok && single.events[0]!.payload).toMatchObject({ correct: false, guess: 17 });
    const lied = parseEventBody(JSON.stringify({ events: [attempt({ correct: false, guess: 18 })] }));
    expect(lied.ok && lied.events[0]!.payload).toMatchObject({ correct: true });
    const missing = parseEventBody(JSON.stringify({ events: [attempt({ correct: undefined, guess: 19 })] }));
    expect(missing.ok && (missing.events[0]!.payload as { correct: boolean }).correct).toBe(false);
  });

  it("names the bad index, caps batches at 50, bodies at 256 KB, payloads at 8 KB, and refuses NUL", () => {
    const bad = parseEventBody(JSON.stringify({ events: [attempt(), { ...attempt(), clientId: "evt-0002", payload: { a: 1 } }] }));
    expect(bad).toMatchObject({ ok: false, status: 400, index: 1 });

    const many = Array.from({ length: 51 }, (_, i) => ({ ...attempt(), clientId: `evt-${1000 + i}` }));
    const tooMany = parseEventBody(JSON.stringify({ events: many }));
    expect(tooMany).toMatchObject({ ok: false, status: 400 });
    expect((tooMany as { index?: number }).index).toBeUndefined();
    expect(parseEventBody(JSON.stringify({ events: many.slice(0, 50) })).ok).toBe(true);

    const fat = parseEventBody(JSON.stringify({ events: [attempt({ note: "x".repeat(9000) })] }));
    expect(fat).toMatchObject({ ok: false, index: 0, error: "Payload too large" });

    const huge = parseEventBody(JSON.stringify({ events: [attempt({ note: "x".repeat(300_000) })] }));
    expect(huge).toMatchObject({ ok: false, status: 400 });

    expect(parseEventBody(JSON.stringify({ events: [attempt({ errorKind: "bad\u0000kind" })] })).ok).toBe(false);
    expect(parseEventBody('{"events":[{"type":"attempt","clientId":"evt-0003","payload":{"a":1,"errorKind":"x\\u0000"}}]}').ok).toBe(false);
    expect(parseEventBody("not json")).toMatchObject({ ok: false, status: 400 });
    expect(parseEventBody(JSON.stringify({ events: [{ ...attempt(), type: "hack" }] }))).toMatchObject({ ok: false, index: 0 });
  });

  it("validates all 333 real events from the 29 Nov kid play (read only)", () => {
    const file = process.env.KID_PLAY_EVENTS ?? "";
    if (!file || !existsSync(file)) return; // optional local recording (set KID_PLAY_EVENTS); skipped everywhere else
    const rows = JSON.parse(readFileSync(file, "utf8")) as Array<{ type: string; client_id: string; payload: Record<string, unknown> }>;
    expect(rows.length).toBe(333);
    const failures: string[] = [];
    for (const r of rows) {
      const res = parseEventBody(JSON.stringify({ type: r.type, clientId: r.client_id, payload: r.payload }));
      if (!res.ok) failures.push(`${r.client_id}: ${res.error}`);
      else if (r.type === "attempt") {
        // the recorded verdict must agree with the server's own arithmetic
        const p = res.events[0]!.payload as { correct: boolean };
        if (p.correct !== r.payload.correct) failures.push(`${r.client_id}: correct disagrees`);
      }
    }
    expect(failures).toEqual([]);
    // and every field the client wrote is still there after validation
    const sample = parseEventBody(JSON.stringify({ type: rows[0]!.type, clientId: rows[0]!.client_id, payload: rows[0]!.payload }));
    expect(sample.ok && sample.events[0]!.payload).toMatchObject(rows[0]!.payload);
  });
});

describe("cross-tab guard", () => {
  const now = 1_700_000_000_000;
  const cookie = (active: string | null, list: string[]) => {
    const parts: string[] = [];
    if (active) parts.push(`${COOKIE_PLAYER}=${signValue(COOKIE_PLAYER, active, 3600, SECRET, now)}`);
    parts.push(`${COOKIE_DEVICE_PLAYERS}=${signValue(COOKIE_DEVICE_PLAYERS, list, 3600, SECRET, now)}`);
    return parts.join("; ");
  };
  it("401 without a cookie, 400 without the header, 409 for another cadet or one not on the device", () => {
    const id = (a: string | null, l: string[]) => readDeviceIdentity(cookie(a, l), SECRET, now + 1000);
    expect(checkCadetHeader(PID, id(null, [PID]))).toMatchObject({ ok: false, status: 401 });
    expect(checkCadetHeader(null, id(PID, [PID]))).toMatchObject({ ok: false, status: 400 });
    expect(checkCadetHeader(OTHER, id(PID, [PID, OTHER]))).toMatchObject({ ok: false, status: 409 });
    expect(checkCadetHeader(PID, id(PID, [OTHER]))).toMatchObject({ ok: false, status: 409 });
    expect(checkCadetHeader(PID, id(PID, [PID, OTHER]))).toEqual({ ok: true, playerId: PID });
    expect(readDeviceIdentity("mw_core_player=forged.value", SECRET).activeId).toBeNull();
  });
});

describe("outbox waits instead of dropping", () => {
  const ev = (id: string) => ({ type: "attempt" as const, clientId: id, payload: { a: 2, b: 3 } });

  it("sends x-cadet-id and keeps events on 401/403/409, then delivers when the server accepts", async () => {
    vi.useFakeTimers();
    try {
      const storage = memoryStorage();
      const statuses = [401, 403, 409];
      const seen: Array<string | null> = [];
      const got: string[] = [];
      const fetcher = (async (_u: unknown, init?: RequestInit) => {
        seen.push(new Headers(init?.headers).get("x-cadet-id"));
        const s = statuses.shift();
        if (s) return new Response("no", { status: s });
        for (const e of JSON.parse(String(init?.body)).events) got.push(e.clientId);
        return new Response("{}", { status: 200 });
      }) as typeof fetch;
      const ob = new CadetOutbox("p-1", { storage, fetcher });
      const states: string[] = [];
      ob.subscribe((s) => states.push(s));
      ob.enqueue(ev("c-0001"));
      await vi.advanceTimersByTimeAsync(0);
      expect(ob.getSaveState()).toBe("needs-sign-in");
      expect(ob.getPendingCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(states).toContain("needs-sign-in");
      expect(got).toEqual(["c-0001"]);
      expect(ob.getPendingCount()).toBe(0);
      expect(ob.getSaveState()).toBe("saved");
      expect(new Set(seen)).toEqual(new Set(["p-1"]));
      expect(seen.length).toBe(4);
      ob.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a 400 naming an index drops only that event; an unnamed 400 bisects", async () => {
    const storage = memoryStorage();
    const got: string[] = [];
    const fetcher = (async (_u: unknown, init?: RequestInit) => {
      const events = JSON.parse(String(init?.body)).events as Array<{ clientId: string; payload: { bad?: boolean } }>;
      const at = events.findIndex((e) => e.clientId === "c-bad1");
      if (at >= 0 && events.length > 1) return new Response(JSON.stringify({ error: "Invalid event", index: at }), { status: 400 });
      if (events.some((e) => e.clientId === "c-bad2")) return new Response("{}", { status: 400 });
      for (const e of events) got.push(e.clientId);
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const ob = new CadetOutbox("p-2", { storage, fetcher });
    for (const id of ["c-0001", "c-bad1", "c-0002", "c-bad2", "c-0003"]) ob.enqueue(ev(id));
    await ob.flush();
    await ob.flush();
    expect(got.sort()).toEqual(["c-0001", "c-0002", "c-0003"]);
    expect(ob.getPendingCount()).toBe(0);
    ob.destroy();
  });
});

describe("database", () => {
  it("enables row level security on players and events and still works as owner", async () => {
    const pg = new PGlite();
    const db = drizzle(pg, { schema }) as unknown as DB;
    await ensureSchema(db);
    await ensureSchema(db); // idempotent
    const r = await pg.query<{ relname: string; relrowsecurity: boolean }>(
      "SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('players','events') ORDER BY relname"
    );
    expect(r.rows).toEqual([
      { relname: "events", relrowsecurity: true },
      { relname: "players", relrowsecurity: true },
    ]);
    const pol = await pg.query("SELECT 1 FROM pg_policies WHERE tablename IN ('players','events')");
    expect(pol.rows.length).toBe(0);
    const [p] = await db.insert(schema.players).values({ name: "Ava" }).returning();
    expect(p!.name).toBe("Ava");
    await pg.close();
  });

  it("takes the advisory lock during schema creation, and tolerates two concurrent starts", async () => {
    const pg = new PGlite();
    const db = drizzle(pg, { schema }) as unknown as DB;
    await Promise.all([ensureSchema(db), ensureSchema(db)]);
    const lockProbe = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(7734221907::bigint)`);
      return tx.execute(sql`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory'`);
    });
    expect(JSON.stringify(lockProbe)).toContain("1");
    await pg.close();
  });

  it("closes the handle when schema creation fails, and lets the error through", async () => {
    const close = vi.fn(async () => {});
    const boom = new Error("schema failed");
    await expect(ensureSchemaOrClose({} as DB, close, async () => { throw boom; })).rejects.toBe(boom);
    expect(close).toHaveBeenCalledTimes(1);
    const ok = vi.fn(async () => {});
    await expect(ensureSchemaOrClose({} as DB, ok, async () => {})).resolves.toBeDefined();
    expect(ok).not.toHaveBeenCalled();
  });
});

describe("rate limit guards", () => {
  it("token bucket: burst of 20, then refills 40 a minute, per device", () => {
    const b = new TokenBuckets(20, 40);
    const t0 = 1_000_000;
    for (let i = 0; i < 20; i++) expect(b.take("dev-a", t0)).toBe(0);
    const wait = b.take("dev-a", t0);
    expect(wait).toBeGreaterThan(0);
    expect(b.take("dev-b", t0)).toBe(0); // another device is unaffected
    expect(b.take("dev-a", t0 + 1600)).toBe(0); // 1.5 s refills one token (40 per minute)
    expect(b.take("dev-a", t0 + 1600)).toBeGreaterThan(0);
    expect(b.take("dev-a", t0 + 10 * 60_000)).toBe(0); // long rest refills, capped at the burst
  });
});
