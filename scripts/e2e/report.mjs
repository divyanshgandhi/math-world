// Turns the data-*.json files that run.mjs wrote into REPORT.md: a viewport by step grid, a summary row per viewport,
// every finding grouped, and the console errors. Usage: E2E_OUT=<folder> node scripts/e2e/report.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "mathworld-e2e");
const files = fs.existsSync(OUT) ? fs.readdirSync(OUT).filter((f) => /^data-.*\.json$/.test(f)) : [];
if (!files.length) {
  console.error(`report: no data-*.json in ${OUT}. Run scripts/e2e/run.mjs first.`);
  process.exit(2);
}
const order = ["signup-screen", "signup-typed", "briefing-1", "briefing-2", "briefing-3", "battle-first", "answer-right", "miss-1-hint", "miss-2-tiles", "miss-3-auto-lesson", "lesson-run", "back-in-battle", "bay", "bay-table-sheet", "bay-table-closed", "bay-trick-lesson", "bay-trick-back", "practice-card", "practice-wrong-card", "practice-back", "back-to-battle"];
const runs = files.map((f) => JSON.parse(fs.readFileSync(path.join(OUT, f), "utf8"))).sort((a, b) => order.length && (a.browser + a.vp).localeCompare(b.browser + b.vp, undefined, { numeric: true }));
const stepName = (id) => id.replace(/^\d+-/, "");
const cell = (r, st) => r.steps.find((x) => stepName(x.id) === st)?.status ?? "-";
const all = runs.flatMap((r) => r.steps.map((s) => ({ r, s })));
const cnt = (st) => all.filter((x) => x.s.status === st).length;

let md = "# Math World device matrix\n\n";
md += `Headless, audio muted. Safari (WebKit) is not installed, so Safari is untested.\n\n`;
md += "## Summary\n\n| run | steps | PASS | WARN | FAIL | findings | console and network errors | stopped early |\n|---|---|---|---|---|---|---|---|\n";
for (const r of runs) {
  const c = (s) => r.steps.filter((x) => x.status === s).length;
  const f = r.steps.reduce((n, s) => n + s.issues.filter((i) => i.kind !== "audit-error").length, 0);
  md += `| ${r.tag} | ${r.steps.length} | ${c("PASS")} | ${c("WARN")} | ${c("FAIL")} | ${f} | ${r.console.length} | ${r.notes.length ? "yes: " + r.notes[0] : "no"} |\n`;
}
md += `\nTotal: ${all.length} step results, PASS ${cnt("PASS")}, WARN ${cnt("WARN")}, FAIL ${cnt("FAIL")}.\n\n`;
md += "## Step by run\n\n| step | " + runs.map((r) => r.tag).join(" | ") + " |\n|---|" + runs.map(() => "---").join("|") + "|\n";
for (const st of order) if (runs.some((r) => r.steps.some((x) => stepName(x.id) === st))) md += `| ${st} | ${runs.map((r) => cell(r, st)).join(" | ")} |\n`;

const norm = (d) => d.replace(/\d+(\.\d+)?/g, "#").replace(/\s+/g, " ");
const groups = new Map();
for (const { r, s } of all) for (const i of s.issues) {
  if (i.kind === "audit-error") continue;
  const key = `${i.kind}|${norm(i.desc).slice(0, 80)}`;
  if (!groups.has(key)) groups.set(key, { kind: i.kind, sev: i.sev, steps: new Set(), tags: new Set(), ex: [] });
  const g = groups.get(key);
  g.tags.add(r.tag);
  g.steps.add(stepName(s.id));
  if (g.ex.length < 2) g.ex.push(`${r.tag}: ${i.desc} (${s.shot})`);
}
const rank = { high: 0, medium: 1, low: 2 };
md += "\n## Findings, grouped (worst first)\n\n";
const list = [...groups.values()].sort((a, b) => rank[a.sev] - rank[b.sev] || b.tags.size - a.tags.size);
if (!list.length) md += "None.\n";
list.forEach((g, n) => {
  md += `${n + 1}. [${g.sev}] ${g.kind}, ${g.tags.size} run(s), steps ${[...g.steps].slice(0, 4).join(", ")}\n`;
  g.ex.forEach((e) => (md += `   - ${e}\n`));
});
md += "\n## Console and network errors\n\n";
const ce = new Map();
for (const r of runs) for (const c of r.console) {
  const k = `${c.kind} ${c.text.replace(/\d{4,}/g, "#").slice(0, 160)}`;
  const e = ce.get(k) ?? { n: 0, tags: new Set() };
  e.n++;
  e.tags.add(r.tag);
  ce.set(k, e);
}
if (!ce.size) md += "None.\n";
for (const [k, e] of [...ce.entries()].sort((a, b) => b[1].n - a[1].n)) md += `- ${e.n}x in ${e.tags.size} run(s): ${k}\n`;
fs.writeFileSync(path.join(OUT, "REPORT.md"), md);
console.log(`report: ${path.join(OUT, "REPORT.md")} (${runs.length} runs, ${list.length} finding groups)`);
