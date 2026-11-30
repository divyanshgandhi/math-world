# What changed for launch

The version children played on 29 and 30 November is tagged `snapshot-2026-11-30`. Everything below was built on top of it.

These were kept exactly as the children had them, so the lesson replay gives the same levels:
- the lessons, the levelling and the hint words (`src/core/lessons.ts`, `fold.ts`, `scheduler.ts`, `mastery.ts`, `curriculum.ts`, `errors.ts`);
- the flow: sign-up, a 3-step briefing, then battle;
- the miss ladder: first a hint, then four choices, then Show me how.

## Safe to put online
- **No secrets in the code.** `bun run setup:local` writes local secrets to `.env.local`. In production the app will not start without its own secrets, and `/admin` is off unless an admin token is set.
- **Signed device cookies.** A guard stops two browser tabs mixing up two children's answers. Answers wait in an outbox and are sent again after a sign-in.
- **The server checks every event.** It re-checks whether each answer was right. Events can only be added, never edited, and row-level security is on.
- **Production setup:**
  - security headers and a content security policy;
  - `/api/health`;
  - `vercel.json`;
  - a re-runnable smoke test (`scripts/smoke.sh`);
  - CI.
- **Plain error screens** and an honest "not saved yet" message.

## Voice
- **One voice everywhere:** Kokoro-82M, two parts `af_heart` to one part `af_kore`, at 0.95 speed. Nothing else is ever heard.
- **1,142 lines are recorded** with exact word timings for the captions: every lesson step, the briefing, and every wrong-answer hint with a gap from 1 to 120. They play instantly and work offline.
- **Any other line is made live** by a Kokoro server on the Mac, through `/api/voice`. The first sound comes in about 300 ms.
  - A hosted Python copy of the same voice is the backup.
  - If neither answers within 2.5 s, the line shows as captions.
  - `/api/voice` only speaks lines shaped like the game's own, and is rate limited.
  - Details: [docs/VOICE.md](docs/VOICE.md).

## Phones, tablets and offline
- **Phones:**
  - keys are at least 44 px;
  - upright phones get a full-width keypad and FIRE bar;
  - phones held sideways and short screens get two columns.
- **Show me how** fits every screen tested, from 320×568 to an iPad held upright, and spreads out evenly on tall screens.
- **Device test:** `scripts/e2e` runs the game at many screen sizes in Chromium and Firefox. [docs/DEVICES.md](docs/DEVICES.md) has the results.
- **Offline:** a production-only service worker keeps the game and the clips already played. `/sw-off` turns it off.

## Small things children and the owner asked for
- **Volleys:** every ship gets its own shot, so the charge counts down through every number.
- **Avatars:** an optional avatar at sign-up, from eight line drawings in the rocket's colour. It shows on the Progress button.
- **Rocket:** redrawn closer to the original 3D one, with shading, a window, an engine glow and a small flash on each shot.
- **Show me how** is always called "Show me how".
