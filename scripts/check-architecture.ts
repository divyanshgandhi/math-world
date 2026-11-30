/**
 * Machine-enforced architectural guardrails for mathworld-core (`bun run arch`).
 * Verifies:
 * 1. Zero circular imports across `src/`
 * 2. Pure `src/core/` layer (only `./` imports; zero Date, Math.random, crypto, window, localStorage, timers)
 * 3. Shell boundary law (`src/shells/` imports `@/core` barrel only; never `@/db` or `@/server`)
 * 4. Strict `localStorage` key allowlist (`mw:pref:muted`, `mw:pref:guide`, `mw:outbox:*`)
 * 5. Zero dark-pattern strings
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export interface ArchitectureReport {
  readonly cycles: readonly (readonly string[])[];
  readonly coreViolations: readonly string[];
  readonly shellBoundaryViolations: readonly string[];
  readonly localStorageViolations: readonly string[];
  readonly darkPatternViolations: readonly string[];
  readonly ok: boolean;
}

export const ALLOWED_LOCAL_STORAGE_EXACT = new Set<string>([
  "mw:pref:muted",
  "mw:pref:guide",
]);
export const ALLOWED_LOCAL_STORAGE_PREFIXES: readonly string[] = ["mw:outbox:"];

export const BANNED_DARK_PATTERNS: readonly string[] = [
  "streak lost",
  "come back tomorrow or",
  "starve",
];

const CORE_BANNED_GLOBALS: readonly { readonly label: string; readonly re: RegExp }[] = [
  { label: "Date", re: /\bDate\b/ },
  { label: "Math.random", re: /\bMath\s*\.\s*random\b/ },
  { label: "performance", re: /\bperformance\b/ },
  { label: "crypto", re: /\bcrypto\b/ },
  { label: "window", re: /(?<![.\w])window\b(?!\s*[?:])/ },
  { label: "localStorage", re: /\blocalStorage\b/ },
  { label: "setTimeout", re: /\bsetTimeout\b/ },
  { label: "setInterval", re: /\bsetInterval\b/ },
];

const IMPORT_SPEC_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;
const LOCAL_STORAGE_CALL_RE = /\blocalStorage\s*\.\s*(?:getItem|setItem|removeItem)\s*\(\s*([^,)\n]+)/g;
const CONST_STR_RE = /\bconst\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(["'`])([^"'`]+)\2/g;

function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

function stripCodeNoise(source: string, stripStrings: boolean): string {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }
    if (stripStrings && (ch === '"' || ch === "'" || ch === "`")) {
      const quote = ch;
      out += " ";
      i++;
      while (i < n && source[i] !== quote) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === "\n") out += "\n";
        i++;
      }
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function collectTsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir).sort((a, b) => a.localeCompare(b))) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      files.push(...collectTsFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry) && !entry.endsWith(".d.ts")) {
      files.push(full);
    }
  }
  return files;
}

function extractImportSpecifiers(source: string): string[] {
  const clean = stripCodeNoise(source, false);
  const specs: string[] = [];
  IMPORT_SPEC_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IMPORT_SPEC_RE.exec(clean)) !== null) {
    const spec = match[1] ?? match[2];
    if (spec) specs.push(spec);
  }
  return specs;
}

function resolveLocalImport(fromFile: string, spec: string, srcRoot: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) {
    base = path.join(srcRoot, spec.slice(2));
  } else if (spec.startsWith("./") || spec.startsWith("../")) {
    base = path.resolve(path.dirname(fromFile), spec);
  } else {
    return null;
  }
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function findImportCycles(graph: ReadonlyMap<string, readonly string[]>): string[][] {
  const state = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seen = new Set<string>();

  const dfs = (node: string) => {
    state.set(node, 1);
    stack.push(node);
    for (const next of [...(graph.get(node) ?? [])].sort()) {
      const s = state.get(next) ?? 0;
      if (s === 1) {
        const idx = stack.indexOf(next);
        if (idx >= 0) {
          const cycle = [...stack.slice(idx), next];
          const sig = cycle.slice(0, -1).sort().join("|");
          if (!seen.has(sig)) {
            seen.add(sig);
            cycles.push(cycle);
          }
        }
      } else if (s === 0 && graph.has(next)) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  };

  for (const node of [...graph.keys()].sort()) {
    if ((state.get(node) ?? 0) === 0) dfs(node);
  }
  return cycles;
}

function isAllowedStorageKey(key: string): boolean {
  if (ALLOWED_LOCAL_STORAGE_EXACT.has(key)) return true;
  return ALLOWED_LOCAL_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function checkLocalStorageKeys(relPath: string, source: string): string[] {
  const violations: string[] = [];
  const clean = stripCodeNoise(source, false);
  const constMap = new Map<string, string>();
  CONST_STR_RE.lastIndex = 0;
  let cm: RegExpExecArray | null;
  while ((cm = CONST_STR_RE.exec(clean)) !== null) {
    if (cm[1] && cm[3]) constMap.set(cm[1], cm[3]);
  }
  LOCAL_STORAGE_CALL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LOCAL_STORAGE_CALL_RE.exec(clean)) !== null) {
    const arg = (m[1] ?? "").trim();
    const lit = /^["']([^"']+)["']$/.exec(arg);
    if (lit) {
      if (!isAllowedStorageKey(lit[1]!)) violations.push(`${relPath}: disallowed localStorage key "${lit[1]}"`);
      continue;
    }
    const tpl = /^`([^`$]+)(?:\$\{[^}]+\})?.*`$/.exec(arg);
    if (tpl) {
      if (!isAllowedStorageKey(tpl[1]!)) violations.push(`${relPath}: disallowed localStorage template "${arg}"`);
      continue;
    }
    const ident = /^([A-Za-z_$][\w$]*)(?:\s*\+.*)?$/.exec(arg);
    if (ident) {
      const resolved = constMap.get(ident[1]!);
      if (resolved && isAllowedStorageKey(resolved)) continue;
      if (resolved) {
        violations.push(`${relPath}: disallowed localStorage const ${ident[1]}="${resolved}"`);
        continue;
      }
    }
    violations.push(`${relPath}: unverified localStorage key expression (${arg})`);
  }
  return violations;
}

export function runArchitectureChecks(rootDir: string): ArchitectureReport {
  const srcRoot = path.resolve(rootDir, "src");
  const files = collectTsFiles(srcRoot);
  const graph = new Map<string, string[]>();
  const coreViolations: string[] = [];
  const shellBoundaryViolations: string[] = [];
  const localStorageViolations: string[] = [];
  const darkPatternViolations: string[] = [];

  for (const absPath of files) {
    const rel = toPosix(path.relative(rootDir, absPath));
    const source = readFileSync(absPath, "utf-8");
    const specs = extractImportSpecifiers(source);
    const deps: string[] = [];

    for (const spec of specs) {
      const target = resolveLocalImport(absPath, spec, srcRoot);
      if (target) deps.push(toPosix(path.relative(rootDir, target)));
    }
    graph.set(rel, deps);

    if (rel.startsWith("src/core/")) {
      for (const spec of specs) {
        if (!spec.startsWith("./")) {
          coreViolations.push(`${rel}: forbidden import "${spec}" outside ./`);
        }
      }
      const codeOnly = stripCodeNoise(source, true);
      for (const banned of CORE_BANNED_GLOBALS) {
        if (banned.re.test(codeOnly)) {
          coreViolations.push(`${rel}: forbidden global "${banned.label}" in pure src/core/`);
        }
      }
    }

    if (rel.startsWith("src/shells/")) {
      for (const spec of specs) {
        if (spec.startsWith("@/core/")) {
          shellBoundaryViolations.push(`${rel}: deep import "${spec}" (import from "@/core" barrel)`);
        } else if (
          spec === "@/db" ||
          spec.startsWith("@/db/") ||
          spec === "@/server" ||
          spec.startsWith("@/server/")
        ) {
          shellBoundaryViolations.push(`${rel}: forbidden backend import "${spec}"`);
        }
      }
    }

    localStorageViolations.push(...checkLocalStorageKeys(rel, source));

    const lower = source.toLowerCase();
    for (const phrase of BANNED_DARK_PATTERNS) {
      if (lower.includes(phrase)) {
        darkPatternViolations.push(`${rel}: contains dark-pattern phrase "${phrase}"`);
      }
    }
  }

  const cycles = findImportCycles(graph);
  const ok =
    cycles.length === 0 &&
    coreViolations.length === 0 &&
    shellBoundaryViolations.length === 0 &&
    localStorageViolations.length === 0 &&
    darkPatternViolations.length === 0;

  return {
    cycles,
    coreViolations,
    shellBoundaryViolations,
    localStorageViolations,
    darkPatternViolations,
    ok,
  };
}

const invokedAsScript =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  toPosix(process.argv[1]).endsWith("scripts/check-architecture.ts");

if (invokedAsScript) {
  const report = runArchitectureChecks(process.cwd());
  console.log("=== MathWorld Core Architecture Check ===");
  console.log(`1. Circular imports:       ${report.cycles.length === 0 ? "PASS (0)" : `FAIL (${report.cycles.length})`}`);
  for (const c of report.cycles) console.error(`   CYCLE: ${c.join(" -> ")}`);
  console.log(`2. Pure src/core/:         ${report.coreViolations.length === 0 ? "PASS (0)" : `FAIL (${report.coreViolations.length})`}`);
  for (const v of report.coreViolations) console.error(`   CORE: ${v}`);
  console.log(`3. Shell boundaries:       ${report.shellBoundaryViolations.length === 0 ? "PASS (0)" : `FAIL (${report.shellBoundaryViolations.length})`}`);
  for (const v of report.shellBoundaryViolations) console.error(`   SHELL: ${v}`);
  console.log(`4. localStorage allowlist: ${report.localStorageViolations.length === 0 ? "PASS (0)" : `FAIL (${report.localStorageViolations.length})`}`);
  for (const v of report.localStorageViolations) console.error(`   STORAGE: ${v}`);
  console.log(`5. No dark patterns:       ${report.darkPatternViolations.length === 0 ? "PASS (0)" : `FAIL (${report.darkPatternViolations.length})`}`);
  for (const v of report.darkPatternViolations) console.error(`   DARK: ${v}`);

  if (!report.ok) {
    console.error("\nArchitecture check FAILED.");
    process.exit(1);
  }
  console.log("\nArchitecture check PASSED.");
}
