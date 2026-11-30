# Mac voice: start at login, and a public address for the hosted site

Two steps change your machine or your network exposure, so nothing in this repo runs them. You run them, once.
Do them in this order. Step 1 is local only. Step 3 makes the voice server reachable from the internet (with a token).

## 0. Check it works by hand first

```
scripts/voice-mac.sh install        # once: the Python venv (no torch), about 1 GB
scripts/voice-mac.sh start          # leave it running in a terminal, then in another:
scripts/voice-mac.sh status         # {"ok": true, ...}
```

The model and voice file must be in `~/.local/share/mw-kokoro/models/` (their sha256 is in `voice/spec.json`; the server
refuses to start on a mismatch).

## 1. A token, so only your site can use it

```
printf 'MAC_VOICE_TOKEN=%s\n' "$(openssl rand -base64 36 | tr -d '\n=+/')" >> .env.local
```

`.env.local` is not committed. The server reads the token from it. Keep a copy for step 4 (`grep MAC_VOICE_TOKEN .env.local`
prints it; do not paste it into chat or a commit).

## 2. Start at login (launchd)

The template is `scripts/com.mathworld.voice.plist`. This fills in this checkout's path and your home folder, installs it
and starts it:

```
sed -e "s|__REPO__|$PWD|g" -e "s|__HOME__|$HOME|g" scripts/com.mathworld.voice.plist > ~/Library/LaunchAgents/com.mathworld.voice.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.mathworld.voice.plist
launchctl kickstart -k gui/$(id -u)/com.mathworld.voice
scripts/voice-mac.sh status
```

Log: `~/Library/Logs/mathworld-voice.log`. To remove it:

```
launchctl bootout gui/$(id -u)/com.mathworld.voice
rm ~/Library/LaunchAgents/com.mathworld.voice.plist
```

Run it from the checkout you keep (the path is written into the plist). A Mac that sleeps does not answer: the game
then shows captions only for lines with no recording.

## 3. A fixed HTTPS address (Tailscale Funnel)

Funnel puts `https://<this-mac>.<your-tailnet>.ts.net` on the public internet and forwards it to port 3560 on this Mac.
The server only answers a Funnel request that carries the bearer token (a request with a proxy header is never treated as
local), so step 1 must be done first.

```
tailscale funnel --bg 3560
tailscale funnel status             # shows the https address
```

Check it from outside, with and without the token (the first must be 401, the second 200):

```
curl -s -o /dev/null -w '%{http_code}\n' https://<this-mac>.<your-tailnet>.ts.net/health
curl -s -H "Authorization: Bearer $(grep ^MAC_VOICE_TOKEN .env.local | cut -d= -f2-)" https://<this-mac>.<your-tailnet>.ts.net/health
```

To turn it off again:

```
tailscale funnel --https=443 off
```

(`tailscale funnel reset` clears every Funnel and Serve setting.)

## 4. Tell the hosted site

Vercel project settings, or `vercel env add`:

| Name | Value |
| --- | --- |
| `MAC_VOICE_URL` | the https address from step 3, no path |
| `MAC_VOICE_TOKEN` | the same token as step 1 (it is also the key the hosted Python function checks) |
| `VOICE_ORDER` | optional; default `mac,vercel` |

The browser never sees the URL or the token: only the Next route `/api/voice` uses them, on the server.

The hosted Python fallback also needs the model files in the deploy bundle: run `scripts/voice-mac.sh bundle` before
`vercel deploy` (it copies them into `voice/models/`, which git ignores, and checks their sha256).
