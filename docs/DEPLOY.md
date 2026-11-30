# Deploy

About 15 minutes. You need a Vercel account, a Neon or Supabase account, and `openssl`.

## 1. Make the database

Pick one.

**Neon**
1. Create a project. Pick the region closest to your Vercel region.
2. Copy the **pooled** connection string (the host has `-pooler` in it).

**Supabase**
1. Create a project.
2. Project settings, Database, Connection string, **Transaction pooler** (port 6543). Copy it.

Nothing else to set up. The app creates its tables on first start.

## 2. Make the secrets

```
openssl rand -base64 36    # SESSION_SECRET
openssl rand -hex 16       # ADMIN_TOKEN (optional, for /admin)
```

## 3. Make the Vercel project

1. Import the repo. Vercel reads `vercel.json`: Next.js, `bun install --frozen-lockfile`, `bun run build`.
2. Settings, Environment Variables. Add for Production and Preview:

| Name | Value | Needed |
| --- | --- | --- |
| `DATABASE_URL` | the string from step 1 | yes |
| `SESSION_SECRET` | from step 2, at least 32 characters | yes |
| `ADMIN_TOKEN` | from step 2, at least 16 characters | no, empty means no /admin |
| `MAC_VOICE_URL` | the Mac voice server's public address (Tailscale Funnel, see `scripts/voice-mac-setup.md`) | no. Without it, recorded lines still speak and other lines show as captions |
| `MAC_VOICE_TOKEN` | the shared secret the Mac voice server checks | only with `MAC_VOICE_URL` |
| `VOICE_ORDER` | `mac` (recommended), or `mac,vercel` to also try the hosted Python voice | no, default `mac,vercel` |
| `MW_SITE_URL` | your own domain, if you have one | no |

If you add the Neon or Supabase integration from the Vercel Marketplace, it sets `POSTGRES_URL`. That works too.
The build does not need any of these. They are read when a request arrives.
Preview needs its own `DATABASE_URL` (a second Neon branch or project). Set it for Preview only, and give Production a different one. The smoke script writes cadets and events that cannot be deleted, so never let Preview share the Production database.
Limits for voice and admin sign-in are counted per server instance, so on Vercel they are a soft guard, not a hard cap.
Set `MW_SITE_URL` before the build, because the share image address is fixed at build time. Never set `ALLOW_HTTP_LOCAL` on Vercel (it is ignored there).

## 4. First deploy

Deploy. Then open `https://YOUR-SITE/api/health`. You want:

```
{"ok":true,"db":"ok","setup":"complete","voice":{"baked":1142}}
```

`db":"down"` with a 503 means the database string or secret is missing or wrong. The Vercel function log says which one, in one line.
Until it is fixed the game answers "The game is not set up yet."

## 5. Smoke test

```
BASE_URL=https://YOUR-PREVIEW.vercel.app ADMIN_TOKEN=... sh scripts/smoke.sh
```

It makes one cadet called Smoke Test, posts events, reloads them, checks headers, voice and /admin.
Leave `ADMIN_TOKEN` out to skip the admin checks. Use `ADMIN_OFF=1` if the site has no admin token.
To also check that the database refuses edits and has row level security on, add
`SMOKE_DB_EXEC='psql "$DATABASE_URL" -tA'` (needs `psql`).
Run it against Preview, not Production. Events cannot be deleted.
The database checks (append only, row level security) are skipped unless `SMOKE_DB_EXEC` is set. Run them once against the real database before you rely on the privacy claims.

## 6. Rotate secrets

- `SESSION_SECRET`: change it in Vercel, redeploy. Every device is signed out of its cadets and children will need to make them again, so do this only if it leaked. The saved progress stays in the database but is no longer linked to a device.
- `ADMIN_TOKEN`: change it, redeploy. Old admin sessions stop working.
- Database password: reset it in Neon or Supabase, paste the new string into `DATABASE_URL`, redeploy.
- `MAC_VOICE_TOKEN`: make a new one (`openssl rand -base64 36 | tr -d '\n=+/'`), put it in `.env.local` on the Mac (restart the voice server) and in Vercel, redeploy.

## If voice is silent

1. Open `/api/health`. Check `voice.baked` (clips shipped with the app). It should be 1142.
2. In the browser, tap once anywhere first. Phones and Safari do not play sound until a touch.
3. Look at Vercel logs for `/api/voice`. A 429 means a device asked for too many new lines in a minute. It recovers by itself. A 503 means neither the Mac voice server nor the hosted Python function answered, and the game shows captions only (see docs/VOICE.md; `X-Voice-Attempts` on the reply says which step failed).
4. Is the Mac voice server up? `scripts/voice-mac.sh status` on the Mac, and `MAC_VOICE_URL` and `MAC_VOICE_TOKEN` set in Vercel (scripts/voice-mac-setup.md). Without it, lines with no recording show as captions.
5. Run the smoke script. The voice line says 200, or warns with the status.
