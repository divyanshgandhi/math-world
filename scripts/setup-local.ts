/**
 * `bun run setup:local` creates `.env.local` (gitignored) with a random SESSION_SECRET and ADMIN_TOKEN,
 * only for the ones that are missing. Existing values are never changed. It prints where the token lives,
 * never the value.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** A random string of `length` characters from an unambiguous alphabet (no modulo bias: bytes above the cut are skipped). */
export function randomToken(length: number, bytes: (n: number) => Uint8Array = (n) => randomBytes(n)): string {
  const limit = 256 - (256 % ALPHABET.length);
  let out = "";
  while (out.length < length) {
    for (const b of bytes(length * 2)) {
      if (b < limit && out.length < length) out += ALPHABET[b % ALPHABET.length];
    }
  }
  return out;
}

function hasKey(text: string, key: string): boolean {
  return new RegExp(`^\\s*${key}\\s*=\\s*\\S`, "m").test(text);
}

export interface SetupResult {
  readonly file: string;
  readonly created: readonly string[];
}

/** Adds the missing secrets to the file at `file` (creating it). Returns which keys it wrote. */
export function ensureLocalEnv(file: string, make: (length: number) => string = randomToken): SetupResult {
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  const wanted: Array<[string, number]> = [
    ["SESSION_SECRET", 48],
    ["ADMIN_TOKEN", 32],
  ];
  const created: string[] = [];
  let text = before;
  for (const [key, length] of wanted) {
    if (hasKey(text, key)) continue;
    if (text && !text.endsWith("\n")) text += "\n";
    text += `${key}=${make(length)}\n`;
    created.push(key);
  }
  if (created.length > 0) {
    writeFileSync(file, text, { mode: 0o600 });
    try {
      chmodSync(file, 0o600);
    } catch {
      // not fatal on filesystems without modes
    }
  }
  return { file, created };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = path.join(process.cwd(), ".env.local");
  const { created } = ensureLocalEnv(file);
  if (created.length > 0) {
    console.log(`[setup-local] wrote ${created.join(" and ")} to .env.local (not committed).`);
  } else {
    console.log("[setup-local] .env.local already has SESSION_SECRET and ADMIN_TOKEN.");
  }
  console.log("[setup-local] The admin token is stored in .env.local under ADMIN_TOKEN. Open /admin and paste it.");
}
