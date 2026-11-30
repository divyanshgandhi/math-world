/**
 * The /api/events contract: one zod schema per event type, derived from what the client really writes
 * (MathCoreSession.recordAdaptiveAttempt / recordPracticeAttempt / recordWeDoAttempt / completeShowMeHow),
 * plus the size limits that keep one device from filling the table.
 *
 * Payloads are "loose": every field we know is checked, an extra field from a newer client is kept (never dropped),
 * and the 8 KB payload cap bounds what an extra field can cost.
 */
import { z } from "zod";

export const MAX_BATCH_EVENTS = 50;
export const MAX_BODY_BYTES = 256 * 1024;
export const MAX_PAYLOAD_BYTES = 8 * 1024;

const factor = z.number().int().min(0).max(100_000);
const guess = z.number().int().min(-1_000_000_000).max(1_000_000_000);
const ms = z.number().finite().min(0).max(24 * 60 * 60 * 1000);
const label = z.string().min(1).max(80);

export const AttemptPayloadSchema = z.looseObject({
  a: factor,
  b: factor,
  guess,
  correct: z.boolean().optional(),
  attempts: z.number().int().min(0).max(1000),
  usedLesson: z.boolean(),
  latencyMs: ms,
  isTransfer: z.boolean(),
  isAnchor: z.boolean().optional(),
  mode: z.enum(["adaptive", "practice"]),
  inputMode: z.enum(["typed", "choice"]),
  errorKind: label.optional(),
});

export const WeDoAttemptPayloadSchema = z.looseObject({
  parentKey: label,
  stepId: label,
  prereqKey: label.optional(),
  expected: guess,
  guess,
  correct: z.boolean(),
  latencyMs: ms,
});

export const LessonDonePayloadSchema = z.looseObject({
  a: factor,
  b: factor,
  strategy: label,
  mode: z.enum(["adaptive", "practice"]),
  introShown: z.boolean(),
  completedFull: z.boolean(),
});

const clientId = z.string().min(4).max(80);

export const EventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("attempt"), clientId, payload: AttemptPayloadSchema }),
  z.object({ type: z.literal("we_do_attempt"), clientId, payload: WeDoAttemptPayloadSchema }),
  z.object({ type: z.literal("lesson_done"), clientId, payload: LessonDonePayloadSchema }),
]);

export type ValidEvent = z.infer<typeof EventSchema>;

const encoder = new TextEncoder();
const byteLength = (s: string) => encoder.encode(s).length;

/** True when the text holds a raw NUL or a JSON-escaped one (Postgres jsonb refuses it, and it is never a real name or note). */
export function hasNulBytes(text: string): boolean {
  return text.includes("\u0000") || /\\u0000/i.test(text);
}

/**
 * The server's own answer to "was it right?". Attempts carry the factors and the guess, so the stored `correct`
 * never depends on what the client claimed.
 */
export function withServerCorrect(ev: ValidEvent): ValidEvent {
  if (ev.type !== "attempt") return ev;
  const { a, b, guess: g } = ev.payload;
  return { ...ev, payload: { ...ev.payload, correct: a * b === g } };
}

export type ParseResult =
  | { readonly ok: true; readonly events: ValidEvent[] }
  | { readonly ok: false; readonly status: 400; readonly error: string; readonly index?: number };

/**
 * Parses a request body (already read as text). A failure that belongs to ONE event carries its `index`, so the
 * client can drop just that event; anything else (bad JSON, too big, too many) has no index.
 */
export function parseEventBody(text: string): ParseResult {
  if (byteLength(text) > MAX_BODY_BYTES) return { ok: false, status: 400, error: "Body too large" };
  if (hasNulBytes(text)) return { ok: false, status: 400, error: "Invalid characters" };

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON" };
  }
  if (!body || typeof body !== "object") return { ok: false, status: 400, error: "Invalid event" };

  const isBatch = "events" in body;
  const raw: unknown[] = isBatch ? (body as { events: unknown }).events as unknown[] : [body];
  if (!Array.isArray(raw) || raw.length < 1) return { ok: false, status: 400, error: "Invalid event batch" };
  if (raw.length > MAX_BATCH_EVENTS) return { ok: false, status: 400, error: "Too many events" };

  const events: ValidEvent[] = [];
  for (let i = 0; i < raw.length; i++) {
    const parsed = EventSchema.safeParse(raw[i]);
    if (!parsed.success) return { ok: false, status: 400, error: "Invalid event", index: i };
    if (byteLength(JSON.stringify(parsed.data.payload)) > MAX_PAYLOAD_BYTES) {
      return { ok: false, status: 400, error: "Payload too large", index: i };
    }
    events.push(withServerCorrect(parsed.data));
  }
  return { ok: true, events };
}
