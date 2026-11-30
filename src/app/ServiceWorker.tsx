"use client";

import { useEffect } from "react";

/**
 * Registers the offline worker (public/sw.js) in production only. In `next dev` it does the opposite: it removes any
 * worker and Math World cache left on this address by a production run, so the dev server never serves a stale page.
 * Kill switch: /sw-off answering 200 (MW_SW_OFF=1, or a file public/sw-off), or `?sw=off` in the address, unregisters the worker and clears its caches.
 */
const BUILD = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";

async function removeAll() {
  // tell a worker that still controls this page to stop keeping files before it goes
  navigator.serviceWorker.controller?.postMessage({ type: "off" });
  const regs = await navigator.serviceWorker.getRegistrations();
  await Promise.all(regs.map((r) => r.unregister()));
  for (const k of await caches.keys()) if (k.startsWith("mw-")) await caches.delete(k);
}

export function ServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    let cancelled = false;
    (async () => {
      const flagOff = new URLSearchParams(location.search).get("sw") === "off";
      if (process.env.NODE_ENV !== "production" || flagOff) return void (await removeAll());
      try {
        const off = await fetch("/sw-off", { cache: "no-store" });
        if (off.status === 200) return void (await removeAll());
      } catch {
        /* offline: keep whatever worker there is */
      }
      if (cancelled) return;
      const reg = await navigator.serviceWorker.register(`/sw.js?b=${encodeURIComponent(BUILD)}`, { scope: "/" });
      await navigator.serviceWorker.ready;
      // the worker took control after this page loaded: tell it which files the page already used
      const urls = performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .filter((n) => n.startsWith(location.origin) && /\/(_next\/static|fonts|icons)\//.test(n));
      const sw = reg.active ?? navigator.serviceWorker.controller;
      sw?.postMessage({ type: "seen", urls });
      sw?.postMessage({ type: "page", url: location.pathname });
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return null;
}
