// Cold load numbers on a production server: requests, KB over the wire and time, median of N cold runs (a fresh browser context each).
//
//   node scripts/e2e/measure-load.mjs [--runs 5] [--throttle fast4g|none] [--label before]
//
// Moments measured (all from a navigation start, cold cache, service worker not yet in control):
//   signup   a new device opens the game: the name box has focus (the page is hydrated and usable)
//   font     the Saira file is loaded (text is in its final face)
//   game     a cadet who skipped the briefing opens the game: the first question and the keys are usable
//   showme   from tapping "Show me how" on the third wrong answer's lesson to the lesson visible (warm, same page)
// Same environment as run.mjs (BASE, PLAYWRIGHT_CORE, CHROME_EXE). Prints JSON.
import { createRequire } from "node:module";

const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const RUNS = Number(opt("runs", 5));
const THROTTLE = opt("throttle", "none");
const BASE = (process.env.BASE || "http://localhost:3500").replace(/\/$/, "");
const need = (n, why) => { if (!process.env[n]) { console.error(`measure-load: set ${n} (${why})`); process.exit(2); } return process.env[n]; };
const pw = createRequire(import.meta.url)(need("PLAYWRIGHT_CORE", "folder of playwright-core"));
const exe = need("CHROME_EXE", "Chromium executable");
const browser = await pw.chromium.launch({ executablePath: exe, headless: true, args: ["--mute-audio"] });
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const kb = (n) => Math.round(n / 1024);

async function tracked(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  if (THROTTLE === "fast4g") {
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 170, downloadThroughput: (9 * 1024 * 1024) / 8, uploadThroughput: (1.5 * 1024 * 1024) / 8 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  }
  const reqs = new Map();
  let bytes = 0;
  cdp.on("Network.requestWillBeSent", (e) => reqs.set(e.requestId, { url: e.request.url, size: 0 }));
  cdp.on("Network.loadingFinished", (e) => { const r = reqs.get(e.requestId); if (r) { r.size = e.encodedDataLength; bytes += e.encodedDataLength; } });
  return { cdp, bytes: () => bytes, count: () => [...reqs.values()].length, js: () => [...reqs.values()].filter((r) => /\.js/.test(r.url)).reduce((n, r) => n + r.size, 0), font: () => [...reqs.values()].find((r) => /\.woff2/.test(r.url)) };
}
const fresh = () => browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
async function paints(page) {
  return page.evaluate(() => new Promise((res) => {
    const out = { fcp: null, lcp: null };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === "first-contentful-paint") out.fcp = Math.round(e.startTime); }).observe({ type: "paint", buffered: true });
    new PerformanceObserver((l) => { const e = l.getEntries().at(-1); if (e) out.lcp = Math.round(e.startTime); }).observe({ type: "largest-contentful-paint", buffered: true });
    setTimeout(() => res(out), 400);
  }));
}

const R = { signup: [], signupKB: [], signupReq: [], signupFcp: [], signupLcp: [], game: [], gameKB: [], gameReq: [], gameFcp: [], gameLcp: [], showme: [], font: [] };
for (let i = 0; i < RUNS; i++) {
  // signup, cold
  let ctx = await fresh();
  let page = await ctx.newPage();
  let t = await tracked(page);
  let t0 = Date.now();
  await page.goto(BASE + "/", { waitUntil: "commit" });
  await page.waitForFunction(() => document.activeElement && document.activeElement.tagName === "INPUT", null, { timeout: 60000, polling: "raf" });
  R.signup.push(Date.now() - t0);
  await page.waitForFunction(() => document.fonts.check("16px Saira") && [...document.fonts].some((f) => f.family.includes("Saira") && f.status === "loaded"), null, { timeout: 60000, polling: "raf" });
  R.font.push(Date.now() - t0);
  await page.waitForTimeout(800);
  const p1 = await paints(page);
  R.signupFcp.push(p1.fcp); R.signupLcp.push(p1.lcp);
  R.signupKB.push(kb(t.bytes())); R.signupReq.push(t.count());
  await ctx.close();

  // game, cold, for a cadet who exists on the device
  ctx = await fresh();
  const res = await ctx.request.post(BASE + "/api/player", { data: { name: "Measure", color: "#8fb4ec" } });
  if (!res.ok()) throw new Error("sign-up failed " + res.status());
  page = await ctx.newPage();
  t = await tracked(page);
  t0 = Date.now();
  await page.goto(BASE + "/", { waitUntil: "commit" });
  await page.waitForSelector('button:has-text("Skip guide"), [data-question]', { timeout: 60000 });
  const skip = page.getByRole("button", { name: /skip guide/i });
  if (await skip.isVisible()) await skip.click(); // a cadet made through the API has not seen the briefing
  await page.waitForFunction(() => { const b = [...document.querySelectorAll("button")].find((x) => x.innerText.trim() === "5"); return document.querySelector("[data-question]") && b && !b.disabled; }, null, { timeout: 60000, polling: "raf" });
  R.game.push(Date.now() - t0);
  await page.waitForTimeout(800);
  const p2 = await paints(page);
  R.gameFcp.push(p2.fcp); R.gameLcp.push(p2.lcp);
  R.gameKB.push(kb(t.bytes())); R.gameReq.push(t.count());

  // Show me how opening, from the keypad's button on the same page
  t0 = Date.now();
  await page.getByRole("button", { name: /show me how/i }).first().click();
  await page.getByRole("region", { name: "Visual explanation" }).waitFor({ timeout: 60000 });
  R.showme.push(Date.now() - t0);
  await ctx.close();
}
const sum = (k) => ({ median: med(R[k]), all: R[k] });
console.log(JSON.stringify({ label: opt("label", ""), throttle: THROTTLE, runs: RUNS, signup_ms: sum("signup"), signup_font_loaded_ms: sum("font"), signup_fcp_ms: sum("signupFcp"), signup_lcp_ms: sum("signupLcp"), signup_kb: med(R.signupKB), signup_requests: med(R.signupReq), game_ms: sum("game"), game_fcp_ms: sum("gameFcp"), game_lcp_ms: sum("gameLcp"), game_kb: med(R.gameKB), game_requests: med(R.gameReq), showme_ms: sum("showme") }, null, 1));
await browser.close();
