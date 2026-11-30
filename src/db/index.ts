import { mkdirSync } from "node:fs";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { databaseUrl } from "@/server/env";
import * as schema from "./schema";

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

const g = globalThis as unknown as { __mwCoreDb?: Promise<DB> };

function cleanUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    u.search = "";
    return u.toString();
  } catch {
    return url;
  }
}

function isLocalUrl(url: string): boolean {
  try {
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Ensures tables, idempotent unique index, and a DB-level append-only trigger on `events`
 * so historical learning telemetry can NEVER be mutated, deleted, or truncated.
 */
export async function ensureSchema(db: DB) {
  // One transaction holding an advisory lock: two cold lambdas starting together take turns instead of racing
  // on CREATE TABLE / CREATE TRIGGER. The xact variant is released on commit or rollback and, unlike a session
  // lock, is safe behind a transaction pooler (Supabase port 6543).
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${SCHEMA_LOCK_KEY}::bigint)`);
    const t = tx as unknown as DB;
    // One tiny table remembers which version of the schema is in place. When it matches, a cold start
    // does nothing but this one read. When the code moves to a new version, bump SCHEMA_VERSION: every
    // step in createSchema is already safe to run again, so older databases simply catch up.
    await t.execute(sql`CREATE TABLE IF NOT EXISTS schema_version (version integer NOT NULL)`);
    const rows = (await t.execute(sql`SELECT max(version) AS v FROM schema_version`)) as unknown as
      | Array<{ v: number | null }>
      | { rows: Array<{ v: number | null }> };
    const current = (Array.isArray(rows) ? rows : rows.rows)[0]?.v ?? 0;
    if (Number(current) >= SCHEMA_VERSION) return;
    await createSchema(t);
    await t.execute(sql`DELETE FROM schema_version`);
    await t.execute(sql`INSERT INTO schema_version (version) VALUES (${SCHEMA_VERSION})`);
  });
}

/** Bump when createSchema changes. Never lower it. */
export const SCHEMA_VERSION = 2;

/** Arbitrary constant shared by every instance of this app ("mwcore" in hex-ish). */
const SCHEMA_LOCK_KEY = 7_734_221_907;

async function createSchema(db: DB) {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS players (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      color text NOT NULL DEFAULT '#7ddc3e',
      created_at timestamptz NOT NULL DEFAULT now(),
      last_seen_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  // Version 2: the optional avatar (one of AVATAR_IDS, or null). Existing cadets keep null.
  await db.execute(sql`ALTER TABLE players ADD COLUMN IF NOT EXISTS avatar text;`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS events (
      id bigserial PRIMARY KEY,
      player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      type text NOT NULL,
      payload jsonb NOT NULL DEFAULT '{}'::jsonb,
      client_id text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS events_player_id_idx ON events (player_id, id);
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS events_player_client_id_uq ON events (player_id, client_id) WHERE client_id IS NOT NULL;
  `);
  await db.execute(sql`
    CREATE OR REPLACE FUNCTION prevent_events_mutation() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'events table is append-only (% is forbidden)', TG_OP;
    END;
    $$ LANGUAGE plpgsql;
  `);
  await db.execute(sql`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'events_no_update_delete') THEN
        CREATE TRIGGER events_no_update_delete
          BEFORE UPDATE OR DELETE ON events
          FOR EACH ROW EXECUTE FUNCTION prevent_events_mutation();
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'events_no_truncate') THEN
        CREATE TRIGGER events_no_truncate
          BEFORE TRUNCATE ON events
          FOR EACH STATEMENT EXECUTE FUNCTION prevent_events_mutation();
      END IF;
    END;
    $$;
  `);
  // Row level security with no policies: a Supabase anon or authenticated key (which the browser could hold)
  // sees nothing. The app itself connects as the table owner, which is not subject to RLS.
  await db.execute(sql`ALTER TABLE players ENABLE ROW LEVEL SECURITY;`);
  await db.execute(sql`ALTER TABLE events ENABLE ROW LEVEL SECURITY;`);
  await db.execute(sql`ALTER TABLE schema_version ENABLE ROW LEVEL SECURITY;`);
}

/**
 * Runs `ensureSchema`; if it fails, lets go of the connection (PGlite folder lock or postgres pool) before rethrowing,
 * so the retry that follows a cleared cache does not open a second handle on the same resource.
 */
export async function ensureSchemaOrClose(
  db: DB,
  close: () => Promise<unknown>,
  ensure: (db: DB) => Promise<void> = ensureSchema
): Promise<DB> {
  try {
    await ensure(db);
    return db;
  } catch (err) {
    await close().catch(() => {});
    throw err;
  }
}

async function connect(): Promise<DB> {
  const url = cleanUrl(databaseUrl());
  if (!url) {
    if (process.env.VERCEL === "1" || (process.env.NODE_ENV === "production" && process.env.ALLOW_PGLITE !== "1")) {
      throw new Error("DATABASE_URL is required in production (refusing ephemeral PGlite on read-only host).");
    }
    const dataDir = process.env.PGLITE_DIR ?? ".data/pg";
    mkdirSync(dataDir, { recursive: true });
    const [{ PGlite }, { drizzle }] = await Promise.all([
      import("@electric-sql/pglite"),
      import("drizzle-orm/pglite"),
    ]);
    const pg = new PGlite(dataDir);
    const db = drizzle(pg, { schema }) as unknown as DB;
    return ensureSchemaOrClose(db, () => pg.close());
  }
  const [{ default: postgres }, { drizzle }] = await Promise.all([
    import("postgres"),
    import("drizzle-orm/postgres-js"),
  ]);
  // A cold Neon compute needs time to wake: allow 8s to connect, stay under the 10s route limit.
  // Hosts without a dot (Docker or LAN service names) and URLs that set sslmode themselves keep their own choice.
  const plainHost = isLocalUrl(url) || (!/[?&]sslmode=/.test(url) && !new URL(url).hostname.includes("."));
  const pool = postgres(url, {
    prepare: false,
    max: 5,
    connect_timeout: 8,
    idle_timeout: 20,
    ...(plainHost ? { ssl: false } : /[?&]sslmode=/.test(url) ? {} : { ssl: "require" as const }),
  });
  const db = drizzle(pool, { schema }) as unknown as DB;
  return ensureSchemaOrClose(db, () => pool.end({ timeout: 2 }));
}

export function getDb(): Promise<DB> {
  return (g.__mwCoreDb ??= connect().catch((err) => {
    g.__mwCoreDb = undefined;
    throw err;
  }));
}
