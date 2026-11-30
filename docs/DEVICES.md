# Devices, offline and speed

## Screens

One design everywhere. Only sizes and the place things sit change (all in the "Devices" block at the end of `src/app/globals.css`).

- Phones held upright (under 640 px wide): the keys are one full width block (46 px tall, at least 44 x 44 even at 360 wide) and FIRE is a bar under them. DELETE and CLEAR labels are 10 px.
- Phones on their side and any short screen (under 500 px tall, wider than tall): two columns. The fleet, question, hint and tiles on the left; the readout, keys and FIRE on the right. The briefing, Show me how, practice cards and sign-up have the same kind of rule.
- The hint is one centred line. Under 640 px its font shrinks with `clamp()` first; a balanced wrap (`text-wrap: balance`) is the last resort; it never overflows.
- Touch (`pointer: coarse`) and anything under 1100 px: buttons, tiles and swatches are at least 44 px.

## Device matrix

`scripts/e2e/run.mjs` takes a new cadet through sign-up, the briefing, a right answer, three wrong ones (hint, four tiles, auto lesson), the lesson to its end, the Bay, a table, a trick, a practice card and Back, on 9 viewports in Chromium and 2 in Firefox, and audits every step (tap targets under 44 px, sideways overflow, clipped text, controls off screen or covered, console and network errors).

```sh
bun run build && ALLOW_PGLITE=1 ALLOW_HTTP_LOCAL=1 PGLITE_DIR=/tmp/mw-e2e SESSION_SECRET=<32+ chars> next start -p 3539
export BASE=http://localhost:3539 PLAYWRIGHT_CORE=<folder of playwright-core> CHROME_EXE=<chromium binary> E2E_OUT=/tmp/mw-shots
export PLAYWRIGHT_CORE_FIREFOX=<playwright-core that matches the Firefox build> FIREFOX_EXE=<firefox binary>   # optional
node scripts/e2e/run.mjs --all        # or: node scripts/e2e/run.mjs 360x640 [chromium|firefox]
```

It writes screenshots, `data-*.json` and `REPORT.md` to `E2E_OUT`. Safari (WebKit) is not covered: it was not installed when this was written.

## Offline

`public/sw.js` is registered by `src/app/ServiceWorker.tsx` in production only (in `next dev` it removes any worker left on that address). See the header of `sw.js` for what is kept. Prove it with `node scripts/e2e/offline.mjs play` (online play, then a reload with the network off, then a lesson that speaks from the cache) and `... upgrade` after serving a new build.

Kill switch: set `MW_SW_OFF=1` (or add an empty `public/sw-off`) and deploy; every device unregisters the worker and clears its caches the next time it is online. `?sw=off` does the same for that one visit only: the next load without it registers the worker again.

## Speed

`node scripts/e2e/measure-load.mjs --runs 7 --throttle fast4g` measures cold loads on a production server. A font preload and lazy loading of the three stages were both measured and left out (the numbers are in the commit that added the script).

## Known limits of the offline worker

- After a deploy, a device on a link slower than 4 s for the page request gets the page kept from the last visit, and the new page on the reload after. This is the price of showing the game at all on a bad link. It was not tested under throttling.
- The worker is registered per address. Running the production build on `localhost:3500` registers it there; if another build is later served on the same port in the same browser profile, open it once with `?sw=off` (the development build removes it by itself).
