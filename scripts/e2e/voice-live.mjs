// Real-browser proof for the live voice: what plays, from where, and how long each hop takes.
//
//   node scripts/e2e/voice-live.mjs <baked|live|liveall|down> [chromium|firefox]
//
//   baked  the real manifest: the briefing and the first hint play from recorded clips; /api/voice is never called.
//   live   a test copy of the manifest keeps only the three briefing lines, so the hint, the auto-lesson line and
//          the lesson steps are all unrecorded: they must stream from /api/voice (the Mac server) and play.
//   liveall every line unrecorded (empty manifest): the briefing too, so multi sentence lines stream chunk by chunk.
//   down   the same test copy, but the voice server is stopped (you stop it): captions only, no sound, no stall.
//
// Needs a production server (`next start`, BASE) and, for `live`, the Mac voice server on MAC_VOICE_PORT.
// Same environment as run.mjs: PLAYWRIGHT_CORE + CHROME_EXE, or PLAYWRIGHT_CORE_FIREFOX + FIREFOX_EXE.
// Every number it prints is measured in the page: a wrapper on AudioBufferSourceNode.start() records each sound that
// really starts, and the engine's own log (window.__mwVoiceLog) gives the hops.
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const scenario = process.argv[2];
const bname = process.argv[3] || "chromium";
if (!["baked", "live", "liveall", "down"].includes(scenario)) {
  console.error("usage: node scripts/e2e/voice-live.mjs <baked|live|liveall|down> [chromium|firefox]");
  process.exit(2);
}
const BASE = (process.env.BASE || "http://localhost:3500").replace(/\/$/, "");
const need = (n, why) => { if (!process.env[n]) { console.error(`voice-live: set ${n} (${why})`); process.exit(2); } return process.env[n]; };
const core = bname === "firefox" ? need("PLAYWRIGHT_CORE_FIREFOX", "folder of playwright-core") : need("PLAYWRIGHT_CORE", "folder of playwright-core");
const exe = bname === "firefox" ? need("FIREFOX_EXE", "Firefox executable") : need("CHROME_EXE", "Chromium executable");
const pw = createRequire(import.meta.url)(core);
const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "mathworld-e2e");
fs.mkdirSync(OUT, { recursive: true });

const browser = bname === "firefox"
  ? await pw.firefox.launch({ executablePath: exe, headless: true, firefoxUserPrefs: { "media.volume_scale": "0.0" } })
  : await pw.chromium.launch({ executablePath: exe, headless: true, args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required"] });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
await context.addInitScript(() => {
  window.__mwStarts = [];
  const orig = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when, ...rest) {
    try { window.__mwStarts.push({ at: Math.round(performance.now()), durMs: Math.round((this.buffer?.duration ?? 0) * 1000), inMs: Math.round(((when ?? 0) - this.context.currentTime) * 1000) }); } catch {}
    return orig.call(this, when, ...rest);
  };
});
const page = await context.newPage();
page.setDefaultTimeout(20000);
const voiceCalls = [];
page.on("response", async (r) => {
  if (!r.url().includes("/api/voice")) return;
  const t = r.request().timing();
  voiceCalls.push({
    line: decodeURIComponent(new URL(r.url()).searchParams.get("text") || "").slice(0, 60),
    status: r.status(),
    backend: r.headers()["x-voice-backend"] || null,
    cache: r.headers()["cache-control"] || null,
    attempts: r.headers()["x-voice-attempts"] || null,
    serverTiming: r.headers()["server-timing"] || null,
    requestToHeadersMs: t.responseStart >= 0 ? Math.round(t.responseStart) : null,
  });
});
if (scenario !== "baked") {
  await page.route("**/voice/manifest.json", async (route) => {
    const res = await route.fetch();
    const m = await res.json();
    const keep = scenario === "liveall" ? {} : Object.fromEntries(Object.entries(m.lines).filter(([k]) => /^(Welcome aboard|Type the total|Never guess in the dark)/.test(k)));
    await route.fulfill({ response: res, json: { ...m, lines: keep } });
  });
}

const gaps = (sounds) => sounds.map((s, i) => {
  // when each sound is due on the audio clock, in page time; a chunk should start the moment the last one ends
  const due = s.at + s.inMs;
  const prev = sounds[i - 1];
  return { dueAt: due, durMs: s.durMs, gapAfterPrevMs: prev ? due - (prev.at + prev.inMs + prev.durMs) : null };
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const starts = () => page.evaluate(() => window.__mwStarts.slice());
const vlog = () => page.evaluate(() => (window.__mwVoiceLog || []).slice());
const question = () => page.evaluate(() => document.querySelector("[data-question]")?.getAttribute("data-question"));
const hint = () => page.evaluate(() => { const s = [...document.querySelectorAll("[role=status]")].find((x) => /Nova:/.test(x.innerText)); return s ? s.innerText.trim() : null; });
async function typeAndFire(value) {
  for (const d of String(value)) await page.locator("button", { hasText: new RegExp(`^${d}$`) }).first().click();
  await page.getByRole("button", { name: /^fire$|^go$/i }).click();
}
async function waitKeys() {
  await page.waitForFunction(() => { const b = [...document.querySelectorAll("button")].find((x) => x.innerText.trim() === "5"); return b && !b.disabled; }, null, { timeout: 25000, polling: 150 });
}

const report = { scenario, browser: bname, base: BASE, steps: {} };
const seen = () => report.steps;
try {
  await page.goto(BASE + "/", { waitUntil: "load" });
  await page.getByRole("textbox").fill("Voice" + (bname === "firefox" ? "F" : "C") + scenario[0].toUpperCase());
  await page.getByRole("button", { name: /^begin/i }).click();
  await page.getByRole("button", { name: /^next$/i }).waitFor({ timeout: 20000 });
  await sleep(scenario === "liveall" ? 6000 : 2500);
  const beat1 = await starts();
  seen().briefingBeat1 = { sounds: beat1, chunkGaps: gaps(beat1), voiceCalls: voiceCalls.length, engineLog: (await vlog()).slice(-3), captionSample: await page.evaluate(() => document.body.innerText.slice(0, 200)) };
  await page.getByRole("button", { name: /^next$/i }).click(); await sleep(400);
  await page.getByRole("button", { name: /^next$/i }).click(); await sleep(400);
  await page.getByRole("button", { name: /launch mission/i }).click();
  await page.waitForSelector("[data-question]", { timeout: 25000 }); await waitKeys();

  const q0 = (await question()).split("x").map(Number);
  const before = (await starts()).length;
  const callsBefore = voiceCalls.length;
  await sleep(Number(process.env.MISS_DELAY_MS ?? 3000)); // a child takes a moment: the prefetch has finished
  const t0 = Date.now();
  for (const d of String(q0[0] * q0[1] + 1)) await page.locator("button", { hasText: new RegExp(`^${d}$`) }).first().click();
  const fireAt = await page.evaluate(() => performance.now());
  await page.getByRole("button", { name: /^fire$|^go$/i }).click();
  await page.waitForFunction(() => [...document.querySelectorAll("[role=status]")].some((x) => /Nova:/.test(x.innerText)), null, { timeout: 15000 });
  const bannerMs = Date.now() - t0;
  await sleep(scenario === "live" ? 3500 : 3000);
  const after = await starts();
  seen().firstMiss = {
    hint: await hint(),
    bannerShownAfterMs: bannerMs,
    newSounds: after.slice(before),
    fireToFirstSoundMs: after.length > before ? Math.round(after[before].at + after[before].inMs - fireAt) : null,
    newVoiceCalls: voiceCalls.slice(callsBefore),
    engineLog: (await vlog()).slice(-3),
  };
  await page.screenshot({ path: path.join(OUT, `voice-live-${scenario}-${bname}-hint.png`) });

  // misses 2 and 3: four tiles, then the auto-lesson line, then the lesson itself (several lines, some with 3 sentences)
  await waitKeys();
  await typeAndFire(q0[0] * q0[1] + 1);
  await page.waitForSelector("[data-choices] button", { timeout: 15000 });
  await waitKeys();
  const wrong = await page.evaluate((ans) => [...document.querySelectorAll("[data-choices] button")].map((b) => b.innerText.replace(/\D/g, "")).find((t) => Number(t) !== ans), q0[0] * q0[1]);
  const before3 = (await starts()).length, calls3 = voiceCalls.length;
  await page.locator("[data-choices] button", { hasText: new RegExp(`^${wrong}$`) }).first().click();
  await page.getByRole("region", { name: "Visual explanation" }).waitFor({ timeout: 20000 });
  await sleep(scenario === "live" ? 6000 : 4500);
  seen().autoLessonAndStep0 = { newSounds: (await starts()).slice(before3), newVoiceCalls: voiceCalls.slice(calls3), engineLog: (await vlog()).slice(-4) };
  await page.screenshot({ path: path.join(OUT, `voice-live-${scenario}-${bname}-lesson.png`) });
  report.ok = true;
} catch (e) {
  report.ok = false;
  report.error = String(e.message).split("\n")[0];
}
await browser.close();
console.log(JSON.stringify(report, null, 1));
process.exit(report.ok ? 0 : 1);
