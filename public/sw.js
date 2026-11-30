/* Math World service worker: the game keeps working when the connection drops. Production only (the page never registers it in dev).
 *
 * The page registers it as /sw.js?b=<build id>. Every cache name carries that id, so a new build is a new worker with new
 * caches; on activate the old ones are deleted (voice clips are carried over, they are named by a hash of their text).
 *
 * - Page (navigations):  network first, but after 4 s the cached page wins; each good answer refreshes the copy.
 * - /_next/static, /fonts, /icons:  cache first (the file names carry a hash, so they never change).
 * - /voice/*.mp3:  cache first. Kept when a clip is played or prefetched; nothing is precached (34 MB a child may never hear).
 * - /voice/manifest.json, the web manifest and the icons:  network first (3 s), the copy when offline (matched by path, the icon's ?hash is ignored).
 * - /api:  never cached, except GET /api/player (the cadet and their log): the last good answer, used only when the network
 *   fails, so a reload offline still shows the cadet. Any write to /api/player (sign up, switch cadet, sign out) forgets it,
 *   so one child's log is never shown to the next on a shared device. Writes themselves go to the network untouched;
 *   the page's outbox keeps answers and sends them when the network is back. /api/voice (live voice) is never kept.
 * - Kill switch:  if /sw-off answers 200 (MW_SW_OFF=1, or a file public/sw-off; 204 means on), or the page is opened with ?sw=off, the worker unregisters itself and
 *   deletes every cache (see ServiceWorker.tsx). Delete the file to turn it back on.
 */
const BUILD = new URL(self.location.href).searchParams.get("b") || "dev";
const PAGES = `mw-pages-${BUILD}`;
const STATIC = `mw-static-${BUILD}`;
const VOICE = `mw-voice-${BUILD}`;
const API = `mw-api-${BUILD}`;
const OURS = [PAGES, STATIC, VOICE, API];
const PAGE_WAIT_MS = 4000;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      // switched off on the server: undo everything
      try {
        const off = await fetch("/sw-off", { cache: "no-store" });
        if (off.status === 200) {
          for (const k of await caches.keys()) if (k.startsWith("mw-")) await caches.delete(k);
          await self.registration.unregister();
          return;
        }
      } catch { /* offline: carry on */ }
      const voice = await caches.open(VOICE);
      for (const k of await caches.keys()) {
        if (!k.startsWith("mw-") || OURS.includes(k)) continue;
        if (k.startsWith("mw-voice-")) {
          // clips are named by a hash of their text, so an old clip is still right
          const old = await caches.open(k);
          for (const req of await old.keys()) {
            if (!(await voice.match(req))) { const r = await old.match(req); if (r) await voice.put(req, r); }
          }
        }
        await caches.delete(k);
      }
      await self.clients.claim();
    })(),
  );
});

let killed = false;

self.addEventListener("message", (e) => {
  const d = e.data || {};
  // the page is switching the worker off: stop keeping anything, and drop what is kept
  if (d.type === "off") {
    killed = true;
    e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith("mw-")) await caches.delete(k); })());
    return;
  }
  // the page tells which files it loaded before the worker took control; keep them from the browser's own cache
  if (d.type === "seen" && Array.isArray(d.urls)) e.waitUntil(remember(d.urls));
  if (d.type === "page" && typeof d.url === "string") e.waitUntil(Promise.all([rememberPage(d.url), refreshPlayer(), rememberPlain(["/voice/manifest.json", "/manifest.webmanifest", "/icon", "/apple-icon"])]));
});

const isStatic = (u) => u.pathname.startsWith("/_next/static/") || u.pathname.startsWith("/fonts/") || u.pathname.startsWith("/icons/");
const isClip = (u) => u.pathname.startsWith("/voice/") && u.pathname.endsWith(".mp3");
const pageKey = (u) => u.origin + u.pathname;

async function remember(urls) {
  const c = await caches.open(STATIC);
  for (const raw of urls) {
    const u = new URL(raw, self.location.origin);
    if (u.origin !== self.location.origin || !isStatic(u) || (await c.match(u.pathname + u.search))) continue;
    try { const r = await fetch(u, { cache: "force-cache" }); if (r.ok) await c.put(u.pathname + u.search, r); } catch { /* next visit */ }
  }
}

/** Small files the page asks for at idle time, often before the worker took control: keep a copy. */
async function rememberPlain(paths) {
  for (const p of paths) {
    const c = await caches.open(p === "/voice/manifest.json" ? VOICE : STATIC);
    try { const r = await fetch(p); if (r.ok) await c.put(p, r); } catch { /* next visit */ }
  }
}

async function rememberPage(raw) {
  const u = new URL(raw, self.location.origin);
  if (u.origin !== self.location.origin || u.pathname.startsWith("/admin")) return;
  const c = await caches.open(PAGES);
  if (await c.match(pageKey(u))) return;
  try { const r = await fetch(u.pathname, { cache: "force-cache" }); if (r.ok && !r.redirected) await c.put(pageKey(u), r); } catch { /* next visit */ }
}

self.addEventListener("fetch", (e) => {
  if (killed) return;
  const req = e.request, url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/sw.js" || url.pathname === "/sw-off") return; // always the network
  if (req.method !== "GET") {
    // a cadet is created, switched or signed out: forget the kept answer, then keep the new one (the write itself is not touched)
    if (url.pathname === "/api/player") e.respondWith(playerWrite(req));
    // answers were saved: refresh the kept log now and then (at most every 20 s), so an offline reload is close to now
    else if (url.pathname === "/api/events") e.respondWith(eventsWrite(e, req));
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    if (url.pathname === "/api/player") e.respondWith(lastGoodPlayer(req));
    return; // every other /api call goes straight to the network
  }
  if (isClip(url)) return void e.respondWith(cacheFirst(req, VOICE));
  if (url.pathname === "/voice/manifest.json") return void e.respondWith(networkThenCache(req, VOICE, 3000));
  if (["/manifest.webmanifest", "/icon", "/apple-icon"].includes(url.pathname)) return void e.respondWith(networkThenCache(req, STATIC, 3000));
  if (isStatic(url)) return void e.respondWith(cacheFirst(req, STATIC));
  if (req.mode === "navigate" && !url.pathname.startsWith("/admin")) return void e.respondWith(pageFirst(req));
});

async function cacheFirst(req, name) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok && r.status === 200) c.put(req, r.clone());
  return r;
}

async function networkThenCache(req, name, waitMs) {
  const c = await caches.open(name);
  // the icons carry a ?hash that changes with the build: ignoreSearch finds the last copy, and the key drops the query
  const key = new URL(req.url).pathname;
  const net = fetch(req).then((r) => { if (r.ok) c.put(key, r.clone()); return r; });
  net.catch(() => {}); // when the kept copy wins the race, a later failure is not an unhandled rejection
  const hit = await c.match(key, { ignoreSearch: true });
  if (!hit) return net;
  const slow = new Promise((res) => setTimeout(() => res(null), waitMs));
  try { return (await Promise.race([net, slow])) || hit; } catch { return hit; }
}

/** Network first; after 4 s, or when the network fails, the page kept from the last visit. */
async function pageFirst(req) {
  const u = new URL(req.url), key = pageKey(u);
  const c = await caches.open(PAGES);
  const net = fetch(req).then((r) => { if (r.ok && !r.redirected) c.put(key, r.clone()); return r; });
  const hit = await c.match(key);
  if (!hit) return net.catch(async () => (await c.match(pageKey(new URL("/", u)))) || Response.error());
  const slow = new Promise((res) => setTimeout(() => res(null), PAGE_WAIT_MS));
  try { return (await Promise.race([net, slow])) || hit; } catch { return hit; }
}

/** GET /api/player: the network when it answers; the last good answer only when the network fails. */
async function lastGoodPlayer(req) {
  const c = await caches.open(API), key = "/api/player";
  try {
    const r = await fetch(req);
    if (r.ok) c.put(key, r.clone());
    return r;
  } catch {
    return (await c.match(key)) || Response.error();
  }
}

let lastRefresh = 0;
/** Asks the server who this device's cadet is and keeps the answer (only a good one). */
async function refreshPlayer() {
  try {
    const r = await fetch("/api/player", { cache: "no-store" });
    if (r.ok) { lastRefresh = Date.now(); await (await caches.open(API)).put("/api/player", r); }
  } catch { /* offline: keep what there is */ }
}

async function playerWrite(req) {
  await caches.delete(API);
  const r = await fetch(req);
  if (r.ok) self.registration.active && void refreshPlayer();
  return r;
}

async function eventsWrite(e, req) {
  const r = await fetch(req);
  if (r.ok && Date.now() - lastRefresh > 20000) { lastRefresh = Date.now(); e.waitUntil(refreshPlayer()); }
  return r;
}
