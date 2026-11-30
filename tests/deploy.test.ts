import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { describe, expect, it } from "vitest";
import * as schema from "../src/db/schema";
import { ensureSchema, SCHEMA_VERSION, type DB } from "../src/db";
import { databaseUrl, envProblems } from "../src/server/env";
import { siteUrl } from "../src/app/site";

const GOOD = "x".repeat(32);

describe("production env check", () => {
  it("asks for nothing outside production", () => {
    expect(envProblems({ NODE_ENV: "development" })).toEqual([]);
    expect(envProblems({})).toEqual([]);
  });

  it("names each missing variable in production", () => {
    const p = envProblems({ NODE_ENV: "production" });
    expect(p).toHaveLength(2);
    expect(p[0]).toContain("SESSION_SECRET");
    expect(p[1]).toContain("DATABASE_URL");
  });

  it("rejects a short secret and accepts 32 characters", () => {
    expect(envProblems({ NODE_ENV: "production", SESSION_SECRET: "short", DATABASE_URL: "postgres://x" })[0]).toContain("SESSION_SECRET");
    expect(envProblems({ NODE_ENV: "production", SESSION_SECRET: GOOD, DATABASE_URL: "postgres://x" })).toEqual([]);
  });

  it("accepts POSTGRES_URL, and lets local production keep PGlite but never on Vercel", () => {
    expect(databaseUrl({ POSTGRES_URL: "postgres://p" })).toBe("postgres://p");
    expect(databaseUrl({ DATABASE_URL: "postgres://d", POSTGRES_URL: "postgres://p" })).toBe("postgres://d");
    expect(envProblems({ NODE_ENV: "production", SESSION_SECRET: GOOD, ALLOW_PGLITE: "1" })).toEqual([]);
    expect(envProblems({ VERCEL: "1", NODE_ENV: "production", SESSION_SECRET: GOOD, ALLOW_PGLITE: "1" })[0]).toContain("DATABASE_URL");
  });
});

describe("site url", () => {
  it("prefers MW_SITE_URL, then Vercel production, then this deployment, then local", () => {
    expect(siteUrl({ MW_SITE_URL: "https://a.example", VERCEL_PROJECT_PRODUCTION_URL: "b.example" })).toBe("https://a.example");
    expect(siteUrl({ MW_SITE_URL: "a.example" })).toBe("https://a.example");
    expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "b.example", VERCEL_URL: "c.example" })).toBe("https://b.example");
    expect(siteUrl({ VERCEL_URL: "c.example" })).toBe("https://c.example");
    expect(siteUrl({})).toBe("http://localhost:3500");
  });
});

describe("schema version", () => {
  it("records the version once, and a second start changes nothing", async () => {
    const pg = new PGlite();
    const db = drizzle(pg, { schema }) as unknown as DB;
    await ensureSchema(db);
    const first = await pg.query<{ version: number }>("SELECT version FROM schema_version");
    expect(first.rows).toEqual([{ version: SCHEMA_VERSION }]);
    // Remove a trigger by hand: if the second start were not a no-op it would put it back.
    await pg.exec("DROP TRIGGER events_no_truncate ON events");
    await ensureSchema(db);
    const t = await pg.query("SELECT 1 FROM pg_trigger WHERE tgname = 'events_no_truncate'");
    expect(t.rows).toHaveLength(0);
    // An older database (lower version) catches up.
    await pg.exec("UPDATE schema_version SET version = 0");
    await ensureSchema(db);
    const t2 = await pg.query("SELECT 1 FROM pg_trigger WHERE tgname = 'events_no_truncate'");
    expect(t2.rows).toHaveLength(1);
    expect((await pg.query("SELECT count(*)::int AS n FROM schema_version")).rows).toEqual([{ n: 1 }]);
    await pg.close();
  });

  it("upgrades a database that has the tables but no schema_version", async () => {
    const pg = new PGlite();
    const db = drizzle(pg, { schema }) as unknown as DB;
    await ensureSchema(db);
    await pg.exec("DROP TABLE schema_version");
    await ensureSchema(db);
    expect((await pg.query("SELECT version FROM schema_version")).rows).toEqual([{ version: SCHEMA_VERSION }]);
    await pg.close();
  });
});
