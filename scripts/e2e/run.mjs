// Device matrix: one brand-new cadet through the whole game on one viewport and one browser, with audits at every step.
//
//   node scripts/e2e/run.mjs <viewport> [chromium|firefox]     e.g.  node scripts/e2e/run.mjs 360x640
//   node scripts/e2e/run.mjs --all                              the whole matrix, one after another
//
// Environment (nothing is downloaded and no path is built in):
//   BASE               the running server, default http://localhost:3500  (a production build: `bun run build`, then `next start`)
//   PLAYWRIGHT_CORE    folder of an installed playwright-core (for Chromium)
//   CHROME_EXE         a Chromium or Chrome for Testing executable
//   PLAYWRIGHT_CORE_FIREFOX / FIREFOX_EXE   the same two for Firefox (the build and the library must be the same Playwright release)
//   E2E_OUT            where screenshots and data-*.json go, default <tmp>/mathworld-e2e
//
// The flow: sign up, the 3 beat briefing, a right answer, three wrong answers (hint, four tiles, auto lesson), the lesson to
// its end, the Bay, a trick from the Bay, a practice card, Back. Per step the page is audited for: tap targets under 44 px,
// horizontal overflow, clipped text, controls off screen or covered, and console errors. Safari (WebKit) is not covered here.
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const VIEWPORTS = {
  "360x640": [360, 640, 3, "phone"],
  "375x667": [375, 667, 2, "phone"],
  "390x844": [390, 844, 3, "phone"],
  "412x915": [412, 915, 2.6, "phone"],
  "667x375": [667, 375, 3, "phone"],
  "844x390": [844, 390, 3, "phone"],
  "768x1024": [768, 1024, 2, "tablet"],
  "1024x768": [1024, 768, 2, "tablet"],
  "1280x720": [1280, 720, 1, "desktop"],
  "1440x900": [1440, 900, 1, "desktop"],
};
export const MATRIX = [
  ...Object.keys(VIEWPORTS).map((v) => [v, "chromium"]),
  ["390x844", "firefox"],
  ["1280x720", "firefox"],
];

const need = (name, why) => {
  const v = process.env[name];
  if (!v) {
    console.error(`e2e: set ${name} (${why}). Nothing is downloaded for you.`);
    process.exit(2);
  }
  return v;
};

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = process.argv[2];
if (!arg || arg === "--help") {
  console.error("usage: node scripts/e2e/run.mjs <viewport> [chromium|firefox]   or   --all\nviewports: " + Object.keys(VIEWPORTS).join(" "));
  process.exit(arg ? 0 : 2);
}
if (arg === "--all") {
  let bad = 0;
  for (const [vp, b] of MATRIX) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), vp, b], { stdio: "inherit", env: process.env });
    if (r.status !== 0) bad++;
  }
  spawnSync(process.execPath, [path.join(here, "report.mjs")], { stdio: "inherit", env: process.env });
  process.exit(bad ? 1 : 0);
}

const BASE = (process.env.BASE || "http://localhost:3500").replace(/\/$/, "");
const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "mathworld-e2e");
const vpKey = arg;
const bname = process.argv[3] || "chromium";
if (!VIEWPORTS[vpKey]) {
  console.error(`e2e: unknown viewport ${vpKey}. Known: ${Object.keys(VIEWPORTS).join(" ")}`);
  process.exit(2);
}
const [W, H, DSF, cls] = VIEWPORTS[vpKey];
const touch = cls !== "desktop";
const tag = `${vpKey}-${bname}`;

const core = bname === "firefox" ? process.env.PLAYWRIGHT_CORE_FIREFOX || process.env.PLAYWRIGHT_CORE : process.env.PLAYWRIGHT_CORE;
if (!core) need(bname === "firefox" ? "PLAYWRIGHT_CORE_FIREFOX" : "PLAYWRIGHT_CORE", "folder of a playwright-core install");
const exe = bname === "firefox" ? need("FIREFOX_EXE", "path to a Firefox build that matches that playwright-core") : need("CHROME_EXE", "path to a Chromium or Chrome for Testing executable");
for (const [label, p] of [["playwright-core", core], ["browser executable", exe]]) {
  if (!fs.existsSync(p)) {
    console.error(`e2e: ${label} not found at ${p}`);
    process.exit(2);
  }
}
const pw = createRequire(import.meta.url)(core);

const dir = path.join(OUT, tag);
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const results = { tag, vp: vpKey, browser: bname, cls, steps: [], notes: [], console: [] };

const browser =
  bname === "firefox"
    ? await pw.firefox.launch({ executablePath: exe, headless: true, firefoxUserPrefs: { "media.volume_scale": "0.0" } })
    : await pw.chromium.launch({ executablePath: exe, headless: true, args: ["--mute-audio", "--hide-scrollbars"] });
const ctxOpts = { viewport: { width: W, height: H }, deviceScaleFactor: DSF, hasTouch: touch };
if (touch && bname === "chromium") ctxOpts.isMobile = true; // Firefox has no isMobile
const context = await browser.newContext(ctxOpts);
await context.addInitScript(() => {
  try { localStorage.setItem("mw:mute", "1"); } catch {}
});
const p = await context.newPage();
p.setDefaultTimeout(15000);
let curStep = "init";
const logErr = (kind, text) => results.console.push({ step: curStep, kind, text: text.slice(0, 400) });
p.on("console", (m) => { if (m.type() === "error") logErr("console.error", m.text() + (m.location()?.url ? " @" + m.location().url : "")); });
p.on("pageerror", (e) => logErr("pageerror", String(e.stack || e)));
p.on("response", (r) => { if (r.status() >= 400) logErr("http" + r.status(), r.request().method() + " " + r.url()); });
p.on("requestfailed", (r) => {
  const f = r.failure()?.errorText || "";
  if (!/ABORTED|NS_BINDING_ABORTED/i.test(f)) logErr("requestfailed", r.url() + " " + f);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tapEl = (loc) => (touch ? loc.tap() : loc.click());

/** Runs in the page. Returns [{sev, kind, desc}]. `strict`: every key item must sit fully inside the screen. */
const AUDIT = ({ touch, strict }) => {
  const vw = innerWidth, vh = innerHeight, issues = [];
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    for (let x = el; x; x = x.parentElement) {
      const c = getComputedStyle(x);
      if (c.display === "none" || c.visibility === "hidden" || parseFloat(c.opacity) < 0.05) return false;
    }
    return true;
  };
  const name = (el) => {
    const t = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("data-question") || "").trim().replace(/\s+/g, " ").slice(0, 26);
    return `${el.tagName.toLowerCase()}[${t}]`;
  };
  const R = (r) => `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
  const dialogs = [...document.querySelectorAll("dialog[open], [role=dialog]")].filter(vis);
  const scope = dialogs.length ? dialogs[dialogs.length - 1] : document;

  // 1. controls: size, on screen, not covered
  const controls = [...scope.querySelectorAll("button,a[href],input,select,textarea,[role=button]")].filter(vis);
  for (const el of controls) {
    const r = el.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) continue;
    const sm = Math.min(r.width, r.height);
    if (touch && sm < 43.5) issues.push({ sev: "medium", kind: "small-target", desc: `${name(el)} is ${Math.round(r.width)}x${Math.round(r.height)}px` });
    // an element inside a scroller is allowed to be scrolled away; a fixed screen control is not
    let scroller = false;
    for (let x = el.parentElement; x; x = x.parentElement) {
      const c = getComputedStyle(x);
      if (/(auto|scroll)/.test(c.overflowY) && x.scrollHeight > x.clientHeight + 2) { scroller = true; break; }
    }
    const offH = r.left < -1 || r.right > vw + 1;
    const offV = r.top < -1 || r.bottom > vh + 1;
    if (offH || (offV && !scroller)) issues.push({ sev: "high", kind: "off-screen", desc: `${name(el)} at ${R(r)} outside ${vw}x${vh}` });
    else if (offV && scroller && strict) issues.push({ sev: "high", kind: "needs-scroll", desc: `${name(el)} at ${R(r)} is below the fold` });
    if (!offH && !offV) {
      const pts = [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]];
      let blocked = 0, who = "";
      for (const [fx, fy] of pts) {
        const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
        if (hit && !el.contains(hit) && !hit.contains(el) && !(el.closest("label") && el.closest("label").contains(hit))) { blocked++; who = who || name(hit); }
      }
      if (blocked >= 2) issues.push({ sev: "high", kind: "covered", desc: `${name(el)} is covered by ${who} (${blocked}/5 points)` });
    }
  }

  // 2. key things on a battle or lesson screen: present and fully on screen
  const keys = [];
  const q = scope.querySelector("[data-question]");
  if (q && vis(q)) keys.push(["question", q]);
  const fleet = scope.querySelector('svg[role=img][aria-label*="rows of"]');
  if (fleet && vis(fleet)) keys.push(["fleet", fleet]);
  for (const s of scope.querySelectorAll("[role=status]")) if (vis(s) && s.innerText.trim()) keys.push(["hint", s]);
  const choices = scope.querySelector("[data-choices]");
  if (choices && vis(choices)) keys.push(["tiles", choices]);
  const inScroller = (el) => { for (let x = el.parentElement; x; x = x.parentElement) { const c = getComputedStyle(x); if (/(auto|scroll)/.test(c.overflowY) && x.scrollHeight > x.clientHeight + 2) return true; } return false; };
  for (const [k, el] of keys) {
    if (!strict && inScroller(el)) continue; // a scrolling page (the Bay) may have scrolled it away
    const r = el.getBoundingClientRect();
    if (r.left < -1 || r.right > vw + 1 || r.top < -1 || r.bottom > vh + 1) issues.push({ sev: "high", kind: "key-off-screen", desc: `${k} ${name(el)} at ${R(r)} outside ${vw}x${vh}` });
  }
  // keys must not overlap each other (the fleet and the hint may share nothing)
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const a = keys[i][1].getBoundingClientRect(), b = keys[j][1].getBoundingClientRect();
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (w > 2 && h > 6) issues.push({ sev: "high", kind: "overlap", desc: `${keys[i][0]} overlaps ${keys[j][0]} by ${Math.round(w)}x${Math.round(h)}px` });
  }

  // 3. clipped text and text off the side of the screen
  let clip = 0;
  scope.querySelectorAll("*").forEach((el) => {
    if (clip >= 8 || !vis(el) || el instanceof SVGElement || /^(CANVAS|IMG|SCRIPT|STYLE)$/i.test(el.tagName)) return;
    if (![...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) return;
    const cs = getComputedStyle(el), r = el.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) return;
    const hidden = (v) => v === "hidden" || v === "clip";
    const ell = cs.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1;
    if (ell || (hidden(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) || (hidden(cs.overflowY) && el.scrollHeight > el.clientHeight + 1)) {
      clip++;
      issues.push({ sev: "medium", kind: "clipped-text", desc: `${name(el)} scroll ${el.scrollWidth}x${el.scrollHeight} in box ${el.clientWidth}x${el.clientHeight}` });
    } else if ((r.right > vw + 1 || r.left < -1) && !(r.right < 0 || r.left > vw)) {
      clip++;
      issues.push({ sev: "medium", kind: "text-off-screen", desc: `${name(el)} spans ${Math.round(r.left)}..${Math.round(r.right)} of ${vw}` });
    }
  });

  // 4. no sideways scroll, and in strict (fixed screen) steps no vertical page scroll either
  const de = document.documentElement;
  if (de.scrollWidth > vw + 1) issues.push({ sev: "medium", kind: "h-scroll", desc: `page scrollWidth ${de.scrollWidth} > ${vw}` });
  if (strict && de.scrollHeight > vh + 1) issues.push({ sev: "medium", kind: "page-scrolls", desc: `page scrollHeight ${de.scrollHeight} > ${vh}` });
  return issues;
};

let n = 0;
let curRec = null;
async function step(name, fn, { strict = false } = {}) {
  n++;
  const id = String(n).padStart(2, "0") + "-" + name;
  curStep = id;
  const rec = (curRec = { id, name, status: "PASS", issues: [], note: "", shot: `${tag}/${id}.png` });
  const t0 = Date.now();
  try {
    const r = await fn(rec);
    if (r?.note) rec.note = r.note;
  } catch (e) {
    rec.status = "FAIL";
    rec.issues.push({ sev: "high", kind: "step-error", desc: String(e.message).split("\n")[0].slice(0, 300) });
  }
  try {
    rec.issues.push(...(await p.evaluate(AUDIT, { touch, strict })));
  } catch (e) {
    rec.issues.push({ sev: "low", kind: "audit-error", desc: String(e.message).slice(0, 150) });
  }
  try { await p.screenshot({ path: path.join(OUT, rec.shot) }); } catch {}
  if (rec.status !== "FAIL") rec.status = rec.issues.some((i) => i.sev === "high") ? "FAIL" : rec.issues.some((i) => i.sev === "medium") ? "WARN" : "PASS";
  rec.ms = Date.now() - t0;
  results.steps.push(rec);
  console.log(tag, id, rec.status, rec.note || "");
  rec.issues.forEach((i) => console.log("    -", i.sev, i.kind, i.desc));
  fs.writeFileSync(path.join(OUT, `data-${tag}.json`), JSON.stringify(results, null, 1));
  return rec;
}

const question = () => p.evaluate(() => { const q = document.querySelector("[data-question]"); return q ? q.getAttribute("data-question") : null; });
const parseQ = (s) => { const [a, b] = s.split("x").map(Number); return { a, b, ans: a * b }; };
async function waitBattle() {
  await p.waitForFunction(() => document.querySelector("[data-question]") && !document.querySelector('[aria-label="Visual explanation"]'), null, { timeout: 25000 });
  // keys are enabled again once a volley has finished
  await p.waitForFunction(() => { const b = [...document.querySelectorAll("button")].find((x) => x.innerText.trim() === "5"); return b && !b.disabled; }, null, { timeout: 25000, polling: 150 });
}
async function typeAndFire(value) {
  for (const d of String(value)) await tapEl(p.locator("button", { hasText: new RegExp(`^${d}$`) }).first());
  await tapEl(p.getByRole("button", { name: /^fire$|^go$/i }));
}
const hintText = () => p.evaluate(() => { const s = [...document.querySelectorAll("[role=status]")].find((x) => /Nova:/.test(x.innerText)); return s ? s.innerText.trim() : null; });

const names = { "360x640": "Ava", "390x844": "Ben", "412x915": "Cat", "667x375": "Dee", "844x390": "Cy", "768x1024": "Eli", "1024x768": "Fay", "1280x720": "Gus", "1440x900": "Hal" };
try {
  await step("signup-screen", async () => {
    await p.goto(BASE + "/", { waitUntil: "load" });
    await p.getByRole("textbox").waitFor();
  });
  await step("signup-typed", async () => {
    await p.getByRole("textbox").fill(names[vpKey] + (bname === "firefox" ? "F" : ""));
    await tapEl(p.getByRole("button", { name: /^begin/i }));
    await p.getByRole("button", { name: /^next$/i }).waitFor({ timeout: 20000 });
  });
  for (let beat = 1; beat <= 3; beat++) {
    await step(`briefing-${beat}`, async () => {
      await sleep(500);
      if (beat < 3) await tapEl(p.getByRole("button", { name: /^next$/i }));
      else await p.getByRole("button", { name: /launch mission/i }).waitFor();
    });
  }
  await step("battle-first", async (rec) => {
    await tapEl(p.getByRole("button", { name: /launch mission/i }));
    await waitBattle();
    rec.note = "first fleet " + (await question());
  }, { strict: true });
  await step("answer-right", async (rec) => {
    const q = parseQ(await question());
    await typeAndFire(q.ans);
    await p.waitForFunction((was) => { const e = document.querySelector("[data-question]"); return e && e.getAttribute("data-question") !== was; }, `${q.a}x${q.b}`, { timeout: 25000 });
    await waitBattle();
    rec.note = `${q.a}x${q.b}=${q.ans} right`;
  }, { strict: true });

  let q = parseQ(await question());
  await step("miss-1-hint", async (rec) => {
    await typeAndFire(q.ans + 1);
    await p.waitForFunction(() => [...document.querySelectorAll("[role=status]")].some((x) => /Nova:/.test(x.innerText)), null, { timeout: 15000 });
    await waitBattle();
    rec.note = (await hintText())?.slice(0, 80);
  }, { strict: true });
  await step("miss-2-tiles", async (rec) => {
    await typeAndFire(q.ans + 1);
    await p.waitForSelector("[data-choices] button", { timeout: 15000 });
    await waitBattle();
    rec.note = "four tiles; " + (await hintText())?.slice(0, 60);
  }, { strict: true });
  await step("miss-3-auto-lesson", async (rec) => {
    const wrong = await p.evaluate((ans) => [...document.querySelectorAll("[data-choices] button")].map((b) => b.innerText.replace(/\D/g, "")).find((t) => Number(t) !== ans), q.ans);
    await tapEl(p.locator("[data-choices] button", { hasText: new RegExp(`^${wrong}$`) }).first());
    await p.getByRole("region", { name: "Visual explanation" }).waitFor({ timeout: 20000 });
    rec.note = "lesson opened for " + q.a + "x" + q.b;
  });

  // the lesson, to its end. Ask steps are answered from the equation on screen.
  let lessonShots = 0;
  await step("lesson-run", async (rec) => {
    const t0 = Date.now();
    let asks = 0, steps = 0;
    while (Date.now() - t0 < 120000) {
      if (!(await p.getByRole("region", { name: "Visual explanation" }).isVisible().catch(() => false))) break;
      const ask = await p.evaluate(() => {
        const h = document.querySelector("h1");
        if (!h || !document.querySelector('button[aria-label="Backspace"]') || !h.innerText.includes("?")) return null;
        return { eq: h.innerText.split("=")[0].replace(/Solving[^\n]*\n/, "").replace(/\s+/g, " ") };
      });
      const next = p.getByRole("button", { name: /^(start|next step)$/i });
      if (ask) {
        const val = evalExpr(ask.eq);
        if (lessonShots++ === 0) await p.screenshot({ path: path.join(OUT, `${tag}/lesson-ask.png`) });
        // the keypad must be on screen without a scroll (a tap auto-scrolls, so a plain tap would hide a keypad below the fold)
        for (const i of await p.evaluate(AUDIT, { touch, strict: true })) if (!rec.issues.some((x) => x.desc === i.desc)) rec.issues.push(i);
        asks++;
        for (const d of String(val)) await tapEl(p.locator("button", { hasText: new RegExp(`^${d}$`) }).first());
        await tapEl(p.getByRole("button", { name: /^check$/i }));
        await sleep(1200);
      } else if (await next.isEnabled().catch(() => false)) {
        steps++;
        if (steps === 2) await p.screenshot({ path: path.join(OUT, `${tag}/lesson-mid.png`) });
        await tapEl(next);
        await sleep(700);
      } else await sleep(400);
    }
    rec.note = `${steps} steps, ${asks} asked`;
  });
  await step("back-in-battle", async (rec) => {
    await waitBattle();
    rec.note = "battle again on " + (await question());
  }, { strict: true });

  await step("bay", async () => {
    await tapEl(p.getByRole("button", { name: /Progress & Resting Bay/i }));
    await p.getByRole("button", { name: /Practice 5|launch mission|continue mission/i }).first().waitFor();
    await sleep(500);
  });
  await step("bay-table-sheet", async () => {
    await tapEl(p.locator("button", { hasText: /^×7/ }).first());
    await p.locator("dialog[open]").waitFor();
    await sleep(400);
  });
  await step("bay-table-closed", async () => {
    await tapEl(p.getByRole("button", { name: /close table/i }));
    await p.locator("dialog[open]").waitFor({ state: "detached" }).catch(() => {});
    await sleep(300);
  });
  await step("bay-trick-lesson", async (rec) => {
    await tapEl(p.locator("button", { hasText: /Tricks|rule|watch/i }).first().or(p.locator("section[aria-labelledby=bay-tricks-heading] button").first()));
    await p.getByRole("region", { name: "Visual explanation" }).waitFor({ timeout: 15000 });
    await sleep(1200);
    rec.note = "trick opened from the Bay";
  });
  await step("bay-trick-back", async () => {
    await tapEl(p.getByRole("button", { name: /^back to bay$/i }));
    await p.getByRole("button", { name: /Practice 5/i }).first().waitFor({ timeout: 15000 });
  });
  await step("practice-card", async (rec) => {
    await tapEl(p.getByRole("button", { name: /Practice 5/i }).first());
    await p.waitForSelector("[data-question]", { timeout: 15000 });
    rec.note = "card " + (await question());
  });
  await step("practice-wrong-card", async (rec) => {
    const q2 = parseQ(await question());
    await typeAndFire(q2.ans + 1);
    await sleep(900);
    rec.note = (await hintText())?.slice(0, 80);
  });
  await step("practice-back", async () => {
    await tapEl(p.getByRole("button", { name: /^back to bay$/i }).first());
    await p.getByRole("button", { name: /Practice 5/i }).first().waitFor({ timeout: 15000 });
  });
  await step("back-to-battle", async (rec) => {
    await tapEl(p.getByRole("button", { name: /back to battle/i }));
    await waitBattle();
    rec.note = "Back to battle on " + (await question());
  }, { strict: true });
} catch (e) {
  results.notes.push("run stopped: " + String(e.message).split("\n")[0]);
  console.log(tag, "RUN STOPPED:", e.message.split("\n")[0]);
}

function evalExpr(s) {
  const m = s.replace(/[×x]/g, "*").replace(/−/g, "-").match(/^[\d\s+\-*]+$/);
  if (!m) throw new Error("cannot read equation: " + s);
  return Function(`"use strict"; return (${m[0]})`)();
}

fs.writeFileSync(path.join(OUT, `data-${tag}.json`), JSON.stringify(results, null, 1));
await browser.close();
const fails = results.steps.filter((s) => s.status === "FAIL").length;
const errs = results.console.length;
console.log(`${tag}: ${results.steps.length} steps, ${fails} FAIL, ${results.steps.filter((s) => s.status === "WARN").length} WARN, ${errs} console/network errors`);
process.exit(fails || results.notes.length ? 1 : 0);
