// Proof for the offline worker, on a production server, in a real Chromium with its own profile folder.
//
//   node scripts/e2e/offline.mjs play      online play, then reload with the network OFF: the game shows, a lesson speaks from cache
//   node scripts/e2e/offline.mjs upgrade   after a new build is being served: the new worker has replaced the old, no old caches, no stale shell
//   node scripts/e2e/offline.mjs killswitch  with ?sw=off the worker and its caches are removed
//
// Same environment as run.mjs (BASE, PLAYWRIGHT_CORE, CHROME_EXE) plus E2E_PROFILE (default <tmp>/mathworld-e2e-profile, kept between phases).
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const phase = process.argv[2];
const BASE = (process.env.BASE || "http://localhost:3500").replace(/\/$/, "");
const need = (n, why) => { if (!process.env[n]) { console.error(`offline: set ${n} (${why})`); process.exit(2); } return process.env[n]; };
const pw = createRequire(import.meta.url)(need("PLAYWRIGHT_CORE", "folder of playwright-core"));
const exe = need("CHROME_EXE", "Chromium executable");
const profile = process.env.E2E_PROFILE || path.join(os.tmpdir(), "mathworld-e2e-profile");
if (phase === "play") fs.rmSync(profile, { recursive: true, force: true });
if (!["play", "upgrade", "killswitch"].includes(phase)) { console.error("usage: offline.mjs play|upgrade|killswitch"); process.exit(2); }

const ctx = await pw.chromium.launchPersistentContext(profile, { executablePath: exe, headless: true, viewport: { width: 1280, height: 720 }, args: ["--mute-audio"] });
const page = ctx.pages()[0] ?? (await ctx.newPage());
page.setDefaultTimeout(20000);
const out = (k, v) => console.log(k.padEnd(44), typeof v === "string" ? v : JSON.stringify(v));
const state = () => page.evaluate(async () => {
  const regs = await navigator.serviceWorker.getRegistrations();
  const keys = (await caches.keys()).sort();
  const counts = {};
  for (const k of keys) counts[k] = (await (await caches.open(k)).keys()).length;
  return {
    scripts: regs.map((r) => (r.active || r.waiting || r.installing)?.scriptURL.replace(location.origin, "")),
    controlled: !!navigator.serviceWorker.controller,
    caches: counts,
    build: document.querySelector('meta[name="mw-build"]')?.content,
  };
});
const tap = (loc) => loc.click();
const question = () => page.evaluate(() => document.querySelector("[data-question]")?.getAttribute("data-question") ?? null);
const fireNumber = async (n) => { for (const d of String(n)) await page.locator("button", { hasText: new RegExp(`^${d}$`) }).first().click(); await page.getByRole("button", { name: /^fire$/i }).click(); };
const idle = () => page.waitForFunction(() => { const b = [...document.querySelectorAll("button")].find((x) => x.innerText.trim() === "5"); return b && !b.disabled; }, null, { timeout: 25000 });

if (phase === "play") {
  await page.goto(BASE + "/", { waitUntil: "load" });
  await page.getByRole("textbox").fill("Offline");
  await page.getByRole("button", { name: /^begin/i }).click();
  await page.getByRole("button", { name: /^next$/i }).waitFor();
  await page.getByRole("button", { name: /skip guide/i }).click();
  await page.waitForSelector("[data-question]");
  await idle();
  // play online: one right answer, then let the worker settle
  const [a, b] = (await question()).split("x").map(Number);
  await fireNumber(a * b);
  await page.waitForFunction((was) => document.querySelector("[data-question]")?.getAttribute("data-question") !== was, `${a}x${b}`);
  await idle();
  await page.waitForTimeout(2500);
  out("1. online, after play", await state());
  // three wrong answers online: the lesson opens and its first lines are fetched (and so kept)
  let q = (await question()).split("x").map(Number);
  await fireNumber(q[0] * q[1] + 1); await idle();
  await fireNumber(q[0] * q[1] + 1); await idle();
  await page.locator("[data-choices] button", { hasText: new RegExp(`^(?!${q[0] * q[1]}$)\\d+$`) }).first().click();
  await page.getByRole("region", { name: "Visual explanation" }).waitFor();
  await page.waitForTimeout(6000);
  const s1 = await state();
  out("2. online, lesson opened and heard", s1);
  await page.getByRole("button", { name: /back to battle/i }).click();
  await idle();
  const lessonQ = q.join("x");
  // OFFLINE
  await ctx.setOffline(true);
  const seen = [];
  page.on("response", (r) => { if (/\/voice\//.test(r.url())) seen.push({ url: r.url().split("/voice/")[1], status: r.status(), fromSW: r.fromServiceWorker() }); });
  const failed = [];
  page.on("requestfailed", (r) => failed.push(r.url().replace(BASE, "") + " " + (r.failure()?.errorText ?? "")));
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("[data-question]", { timeout: 20000 });
  out("3. OFFLINE reload: the game shows", { question: await question(), title: await page.title(), controlled: (await state()).controlled });
  out("   offline reload screenshot", await page.screenshot({ path: path.join(process.env.E2E_OUT || os.tmpdir(), "offline-reload.png") }).then(() => path.join(process.env.E2E_OUT || os.tmpdir(), "offline-reload.png")));
  // the same lesson again, offline: the lines come from the worker's cache
  await page.getByRole("button", { name: /Show me how/i }).first().click();
  await page.getByRole("region", { name: "Visual explanation" }).waitFor();
  await page.waitForTimeout(5000);
  const clips = seen.filter((x) => x.url.endsWith(".mp3"));
  out("4. OFFLINE lesson, clip responses", { total: clips.length, ok200: clips.filter((c) => c.status === 200).length, fromServiceWorker: clips.filter((c) => c.fromSW).length });
  out("   caption words lit (a clip played)", await page.evaluate(() => !!document.querySelector(".mw-l-caption span.bg-gold, .mw-l-caption p")));
  out("   failed requests while offline", failed);
  await ctx.setOffline(false);
}

if (phase === "upgrade") {
  const before = await page.goto(BASE + "/", { waitUntil: "load" }).then(() => state());
  out("1. loaded under the OLD worker (before it updates)", before);
  await page.waitForTimeout(4000);
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(2500);
  const after = await state();
  out("2. after the new worker took over", after);
  const keysOk = Object.keys(after.caches).every((k) => k.endsWith("-" + after.build));
  const scriptOk = after.scripts.length === 1 && after.scripts[0].endsWith("?b=" + after.build);
  out("   every cache name carries the new build id", keysOk);
  out("   one worker, and it is the new build's", scriptOk);
  const bad = [];
  page.on("response", (r) => { if (r.status() >= 400 && /_next\/static/.test(r.url())) bad.push(r.url()); });
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("[data-question], input, button");
  out("   404s on /_next/static after the upgrade", bad);
  process.exitCode = keysOk && scriptOk && !bad.length ? 0 : 1;
}

if (phase === "killswitch") {
  await page.goto(BASE + "/?sw=off", { waitUntil: "load" });
  await page.waitForTimeout(2000);
  out("after ?sw=off", await state());
}
await ctx.close();
