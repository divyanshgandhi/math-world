import { NextResponse } from "next/server";

type Env = Readonly<Record<string, string | undefined>>;

/** Production secrets must be at least this long. Locally a shorter one still works. */
export const MIN_SESSION_SECRET_LENGTH = 32;

/** True when this process serves real players (Vercel, or `next start`), not `next dev`. */
function isProduction(env: Env): boolean {
  return env.VERCEL === "1" || env.NODE_ENV === "production";
}

/** Which Postgres URL is configured: DATABASE_URL first, then POSTGRES_URL (Vercel's Neon/Supabase integrations set it). */
export function databaseUrl(env: Env = process.env): string | undefined {
  return env.DATABASE_URL || env.POSTGRES_URL || undefined;
}

/**
 * Names of the production variables that are missing or too weak. Empty means the server can run.
 * Outside production nothing is required: PGlite and a dev secret fill in.
 * `ALLOW_PGLITE=1` (used by `bun run start:local`) lets a production build keep PGlite, but never on Vercel.
 */
export function envProblems(env: Env = process.env): string[] {
  if (!isProduction(env)) return [];
  const problems: string[] = [];
  const secret = env.SESSION_SECRET ?? "";
  if (secret.length < MIN_SESSION_SECRET_LENGTH) {
    problems.push(`SESSION_SECRET (at least ${MIN_SESSION_SECRET_LENGTH} characters)`);
  }
  const needsDb = env.VERCEL === "1" || env.ALLOW_PGLITE !== "1";
  if (needsDb && !databaseUrl(env)) problems.push("DATABASE_URL (or POSTGRES_URL)");
  return problems;
}

let logged = "";

/** Logs one plain line per distinct problem set, not one per request. */
export function logEnvProblems(problems: string[]): void {
  const line = `[mathworld] Not set up yet. Missing: ${problems.join(", ")}. See docs/DEPLOY.md.`;
  if (line === logged) return;
  logged = line;
  console.error(line);
}

/**
 * Call at the top of an API route. Returns a 503 response when production env is incomplete, otherwise null.
 * It is read at request time, never at build time, so `next build` does not need any secret.
 */
export function envGate(env: Env = process.env): NextResponse | null {
  const problems = envProblems(env);
  if (problems.length === 0) return null;
  logEnvProblems(problems);
  return NextResponse.json({ error: "The game is not set up yet." }, { status: 503, headers: { "Cache-Control": "no-store" } });
}
