# Voice

Nova speaks every line a child needs: the three briefing beats, every step of every Show me how lesson, and the wrong-answer hints. Recorded clips come first; any line with no clip is made live by Kokoro on the Mac (or the hosted fallback); and with neither it is captions only.

## Which voice

**Kokoro-82M** (Apache-2.0 licence, 82 million parameters), the same voice everywhere: a blend that sits between a young teacher and a plain reader. `voice/spec.json` is the one definition:

- voice file `af_blend.bin`: `af_heart,af_heart,af_kore` averaged (heart 2 parts, kore 1 part), the same blend as the recorded clips, saved once so every runtime loads identical numbers;
- model `model_quantized.onnx` (8 bit, 92 MB; measured 2.6 times faster than fp32 with the same whisper word match);
- speed 0.95, language `a` (American English), 24 kHz;
- `version`: raise it whenever the voice, the speed or a word fix changes. The cache key of a line is `sha256(version + "\n" + spoken text)`, so a new version means no old audio is ever reused.

`voice/lexicon.json` holds word fixes at the phoneme level (misaki phonemes, lower-case word). It is empty. When you edit it, `tests/voice-live.test.ts` fails until `lexiconSha256` in the spec matches, which is the reminder to raise `version`.

Symbols are spoken as words ("×" is "times", "=" is "equals", a dash is a pause, "100 and 30 and 2" is a list). One rule, written twice: `normalizeSpokenMath` in `src/infra/spokenMath.ts` and `normalize_spoken_math` in `tools/voice/spoken.py`. `tests/voice-live.test.ts` runs both over every line in `public/voice/manifest.json` and compares the text and the cache key.

No child's name is ever in a spoken line.

## The order a line is heard in

1. **A recorded clip** from `public/voice/` (instant, no server). Always first.
2. **Live, from `/api/voice`**, for a line with no clip (a hint with a gap past 120, or any unrecorded line). The route tries `VOICE_ORDER` (default `mac,vercel`):
   - **mac**: the Mac voice server (`MAC_VOICE_URL`, default `http://127.0.0.1:3560` when not on Vercel), with the bearer token, server side only. No first byte in 1.2 s counts as down, and is not asked again for 15 s.
   - **vercel**: the Python function `api/voice_py.py` (same spec, same model, same text rules). Only where `VERCEL=1` or `VOICE_VERCEL_URL` is set. Optional: set `VOICE_ORDER=mac` to skip it.
3. **Captions only.** No first sound within 5 s, or a 503, shows the text and advances it at reading speed. No other voice ever plays. After a failure the browser leaves live lines alone for 20 s, so a down voice never makes a child wait twice.


## What is recorded

| Line | How it plays |
| --- | --- |
| Briefing, every lesson step, lesson hints, "Let's walk through this trick together." | Recorded clip from `public/voice/`. |
| A wrong-answer hint: every fact's "you added" and "check the zero" hints (both orders), and every gap from 1 to 120, too small or too big | Recorded clip. The text is made by calling `classifyError`, so it is word for word what the game shows. |
| A wrong-answer hint with a gap past 120 (a very wild guess), or any line with no clip | Live, from `/api/voice`. |

The decision lives in one place on each side: `sourceFor` in `src/infra/sound.ts` (is there a clip for this line?) and the route's known-line check in `src/server/knownLine.ts`. `public/voice/manifest.json` maps each line's exact text to its clip, its length and the start and end of every word. The game reads it once the page has painted. The recorded clips stay: they are the instant first tier.

## How `/api/voice` works

`GET /api/voice?text=<the line as the child reads it>&v=<spec version>`

- Checks, in order: a valid cadet cookie (401), at most 300 characters (400), a known line (400), the rate limit per cadet and per address (429; the same `ttsGuard` limits as before).
- **A known line** (`src/server/knownLine.ts`) is one the game itself can say: the briefing and fixed lines, every lesson script line, every baked hint, or the shape of a hint from `classifyError` with any whole number in it (so a gap past 120 works). The shapes are made by calling `classifyError`, not typed in. Anything else is a 400, so this is not a free voice for arbitrary text.
- **The reply** is a stream of frames (format in `tools/voice/voice_core.py`): one chunk a sentence, each as a small MP3 file (frame kind 3, 48 kbps mono 24 kHz, about 7.5 times smaller than the 16-bit PCM of kind 2, which the client still reads and the server falls back to when `lameenc` is missing or `MW_VOICE_CODEC=pcm`), with word times in the line's own timeline. The MP3 has no gapless header, so the chunk's `samples` field says its exact length and the client drops the 1105-sample codec delay (`mp3Window` in `src/infra/voiceStream.ts`).
- **Whole lines for short text.** A line of up to 16 words is rendered in one piece, because cutting "Too small! You need 58 more." at the "!" changes the rhythm (the longest real hint is 14 words). Longer lines go a sentence at a time; silence at both ends of each chunk is trimmed and a fixed 180 ms gap joins sentences.
- **Caching.** A line that is one whole chunk is checked complete and sent with `Cache-Control: public, s-maxage=31536000, immutable`, so the CDN keeps it by its URL (which carries the text and the spec version). A longer line is streamed and sent `no-store`: a stream cut short must never be kept. (This is narrower than "cache everything"; lesson lines are mostly recorded anyway.)
- **Browser.** `src/infra/sound.ts` reads the stream with `fetch`, turns each chunk into an `AudioBuffer` and schedules the chunks on the audio clock back to back (measured gap between chunks: 0 ms). The line waits only as long as `canStartPlayback` says it must to avoid a gap in the middle: a fast voice (the Mac, about 10 times real time) starts at once, a slow one buffers (never more than 4 s after the first chunk). The caption follows the audio clock. A new line or a screen change (`stopSpeech`) aborts the stream, and a line cut short is never kept. Prefetch: when a question appears, the likely "too small" and "too big" hints and Show me how steps 0 and 1 are streamed quietly (one at a time, only lines with no clip, and dropped when the voice is busy). The real hint is requested the moment a miss is fired, while the ship animation plays. The memory cache holds 40 lines.

## The Mac voice server

`tools/voice/server.py`: Python, `kokoro-onnx` and `misaki`, the q8 model and `af_blend.bin` loaded once (checked against the sha256 in `voice/spec.json`).

- `GET /health`, and `GET /voice?text=...`.
- Listens on `127.0.0.1:3560` only. A request is local only if it comes from the loopback address and has no proxy header (Tailscale Funnel connects from 127.0.0.1, so the address alone proves nothing). Anything else needs `Authorization: Bearer $MAC_VOICE_TOKEN`; with no token set it is refused.
- One chunk is made at a time, whoever asks. A line a child waits for goes before a prefetch (`prio=low`, dropped with a 429 when the server is busy). Up to 3 more may wait up to 4 s.
- Models stay out of git, in `~/.local/share/mw-kokoro/models/` (`MW_KOKORO_MODELS` to change it).
- The venv is a sibling of the bake's, `~/.local/share/mw-kokoro/.venv-onnx` (no torch; the bake's venv has mlx and is left alone): `scripts/voice-mac.sh install`. `scripts/voice-mac.sh start` runs it with `VIRTUAL_ENV` and `PATH` set so misaki does not shell out to uv.
- `bun run dev` and `bun run start:local` start it in the background when that venv and the model exist (log: `.data/voice-mac.log`), and print one plain line when they do not.
- At login and over the internet: `scripts/voice-mac-setup.md` has the exact launchd and Tailscale Funnel commands. Nothing here runs them.

## The hosted fallback

`api/voice_py.py` is a Vercel Python function (FastAPI, the slim set in `requirements.txt`, no torch) built on the same `tools/voice/voice_core.py`. It needs the token for every request, so it cannot be used as a free voice. `scripts/voice-mac.sh bundle` copies the model and voice file into `voice/models/` (git ignores it) before a deploy. Measured on Vercel (Hobby, 1 vCPU, Mumbai): warm first sound about 1 s, cold start 5 to 7 s, bundle 239.8 MB. It misses the 800 ms and 4 s targets, so the Mac is the main live voice and this is the second tier; a cold start there is a captions-only line, not a wait. It needs the model in the deploy, so deploy it with the Vercel CLI after `scripts/voice-mac.sh bundle`; a Git import does not include the git-ignored model. Not yet verified on Vercel.

## Measured (this Mac, Apple M5 Pro; Next production build on 3550, voice server on 3560; Chromium and Firefox headless)

Each hop for a hint with a gap past 120 ("Too small! You need 130 more.", 6 words, rendered whole). Ten requests, curl, warm:

| Hop | Median | Range |
| --- | --- | --- |
| Voice server alone: first byte (the whole line is made first) | 316 ms | 278 to 339 |
| Next route to the Mac to the browser: first byte | 310 ms | 288 to 336 |
| Route's own work (cookie, known line, rate limit) | about 0 ms (first call builds the line list once: 15 ms) | |
| Browser: chunk to decoded `AudioBuffer`, then scheduled | 0 to 5 ms, then 30 to 50 ms | |
| Hosted function on Vercel Hobby, for comparison (curl from here) | 966 ms | 918 to 1191 |

A 3-sentence lesson line (23 words, 9.9 s of audio) from the voice server: first chunk 194 ms (median, 10 requests), whole line 976 ms. Streamed in the browser (briefing, Chromium and Firefox) the four chunks were scheduled with gaps of -2, 0, 0 and 1 ms between them.

What a child feels (Chromium, tap Fire to the first sound of the hint, after a 3 s wait so the prefetch is done):

| Moment | Recorded clip | Live from the Mac | Mac stopped |
| --- | --- | --- | --- |
| Hint, gap 1 to 120 | 1090 ms | not used | not used |
| Hint with no clip | silent | 1094 ms (Firefox 1488) | captions at once, no sound, no stall |
| "Let's walk through this trick together." with no clip | silent | plays, route 241 ms | captions |
| A lesson step with no clip | silent | plays (7.1 s step), route 480 to 630 ms | captions at reading speed |

About 750 ms of the 1090 is the ship animation: the line is made while it plays, so a live hint costs a child no extra wait when the Mac is idle. With a prefetch in the middle of a chunk, a hint can wait up to about one chunk (measured 1164 ms to the first byte once, before the per-chunk queue).

Mac stopped: the first request fails in about 12 ms (connection refused), and the next 20 s of live lines are not tried. A Mac that is on the network but not answering costs the 1.2 s first-byte limit once, then 15 s of skipping.

Not measured: Safari and iPhone (Web Audio chunk scheduling there is untested), Vercel with this code, a phone on Wi-Fi to the Mac.

## Set up the Mac (once, Apple silicon only)

The venv lives outside the repo (it is not committed). The bake looks for its Python at `~/.local/share/mw-kokoro/.venv/bin/python`, or at `KOKORO_PYTHON` if that is set.

```
uv venv ~/.local/share/mw-kokoro/.venv --python 3.12
export VIRTUAL_ENV=~/.local/share/mw-kokoro/.venv PATH=~/.local/share/mw-kokoro/.venv/bin:$PATH
uv pip install mlx-audio "misaki[en]" spacy librosa soundfile
python -m spacy download en_core_web_sm     # or: uv pip install en_core_web_sm from the spaCy release
python -c "from mlx_audio.tts.utils import load_model; load_model('mlx-community/Kokoro-82M-bf16')"   # downloads the model once, about 330 MB
brew install ffmpeg
```

The sidecar `tools/voice/kokoro_bake.py` loads the model once and answers one line at a time over JSONL (`bun run voice:bake` starts it for you). On an M-series Mac it speaks about 35 times faster than real time once warm.

## After you change a script

Any edit to the words in `src/core/lessons.ts`, `src/core/errors.ts`, the briefing in `src/infra/voiceText.ts`, or a spoken line in a shell:

```
bun run voice:bake          # records only what is new or changed; safe to stop and run again
bun run voice:bake --prune  # also deletes clips no line uses any more
bun run voice:bake --force --prune   # records everything again (after a change of voice or speed)
bun run voice:check         # no network; exits 1 if a line has no clip or the clips are not Kokoro
```

The list of lines is built from the code itself (`src/infra/voiceInventory.ts`: every fact at every level in both orders, the spoken steps, the hints inside a lesson, and the wrong-answer hints), so nothing is kept by hand. Question prompts such as "Box 2: 10 × 9 = ?" are on screen only and are not recorded. Commit `public/voice/`.


## When the network is poor

- The clips for the question on screen (both versions of its lesson, and the three most likely hints) are downloaded quietly into the browser cache as soon as the question appears, and the rest of a lesson is fetched when it opens. From level 4, and at the first miss, the first two steps of the lesson are also decoded in advance, so Show me how starts at once.
- A clip that cannot be fetched shows captions only. It never falls back to the live voice, so a line never changes voice.
- A line with no clip needs the voice server. If it cannot be made it shows as captions only.
- After the first visit the game and every clip already played work offline (a production-only service worker; see [DEVICES.md](DEVICES.md)).

## Licence, honestly

- Kokoro-82M, `kokoro-onnx`, `misaki` and `mlx-audio` are Apache-2.0 or MIT licensed, and every voice the game plays is Kokoro, so the clips and the live lines can ship with the game.
- No other voice is used anywhere: recordings and live lines are all Kokoro.

Children's names are never sent to a voice service: the spoken lines contain no name.
