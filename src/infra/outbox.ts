import type { StoredEvent } from "@/core";

/** "needs-sign-in": the server answered 401/403, so the cadet must sign in again. Events are kept, never dropped. */
export type SaveState = "saved" | "saving" | "waiting" | "needs-sign-in";

export interface CadetOutboxOptions {
  readonly storage?: Storage | null;
  readonly fetcher?: typeof fetch;
  readonly endpoint?: string;
  readonly maxBatchSize?: number;
}

const OUTBOX_PREFIX = "mw:outbox:";
const DEFAULT_ENDPOINT = "/api/events";
const MAX_EVENT_BATCH = 50;
const BASE_BACKOFF_MS = 400;
const MAX_BACKOFF_MS = 10_000;

type SendOutcome = "ok" | "retry" | "sign-in" | "destroyed";

export function outboxStorageKey(playerId: string): string {
  return `${OUTBOX_PREFIX}${playerId}`;
}

export function computeBackoffMs(tries: number): number {
  const clamped = Math.max(0, Math.min(20, Math.trunc(tries)));
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** clamped);
}

function getDefaultStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isValidStoredEvent(x: unknown): x is StoredEvent & { clientId: string } {
  if (!x || typeof x !== "object") return false;
  const r = x as Record<string, unknown>;
  const validType = r.type === "attempt" || r.type === "lesson_done" || r.type === "we_do_attempt";
  return (
    validType &&
    typeof r.clientId === "string" &&
    r.clientId.length >= 4 &&
    typeof r.payload === "object" &&
    r.payload !== null
  );
}

/** The `index` a 400 names (the one invalid event in the batch), or null when it names none. */
async function badEventIndex(res: Response): Promise<number | null> {
  try {
    const body: unknown = await res.json();
    const idx = body && typeof body === "object" ? (body as { index?: unknown }).index : undefined;
    return typeof idx === "number" && Number.isInteger(idx) && idx >= 0 ? idx : null;
  } catch {
    return null;
  }
}

function loadStoredQueue(storage: Storage | null, key: string): Array<StoredEvent & { clientId: string }> {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const valid: Array<StoredEvent & { clientId: string }> = [];
    for (const item of parsed) {
      if (isValidStoredEvent(item) && !seen.has(item.clientId)) {
        seen.add(item.clientId);
        valid.push(item);
      }
    }
    return valid;
  } catch {
    return [];
  }
}

/**
 * Per-player ordered FIFO offline retry outbox (`mw:outbox:<playerId>`).
 * - Batches up to 50 events sequentially to `/api/events`.
 * - Exponential backoff (400ms..10s) + auto-flushes on `online`.
 * - 401/403/409 mean WAIT: the events are kept and retried with backoff (401/403 also expose `needs-sign-in`).
 *   Only a 400 ever drops data: one that names a bad `index` drops that one event, any other 400 is bisected
 *   until the single bad event is found.
 * - Every request carries `x-cadet-id`, so the server can refuse events written from a tab left open on another cadet.
 * - Multi-tab safe: merges unseen `clientId`s from `localStorage` on persist so two open tabs never clobber each other!
 */
export class CadetOutbox {
  readonly playerId: string;
  readonly storageKey: string;

  private readonly storage: Storage | null;
  private readonly fetcher: typeof fetch | null;
  private readonly endpoint: string;
  private readonly maxBatchSize: number;
  private readonly listeners = new Set<(state: SaveState) => void>();

  private queue: Array<StoredEvent & { clientId: string }>;
  private flushedIds = new Set<string>();
  private saveState: SaveState;
  private inFlight: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private tries = 0;
  private destroyed = false;
  private readonly onOnlineBound: (() => void) | null;

  constructor(playerId: string, opts: CadetOutboxOptions = {}) {
    this.playerId = playerId;
    this.storageKey = outboxStorageKey(playerId);
    this.storage = opts.storage === undefined ? getDefaultStorage() : opts.storage;
    this.fetcher = opts.fetcher ?? (typeof fetch === "function" ? fetch.bind(globalThis) : null);
    this.endpoint = opts.endpoint ?? DEFAULT_ENDPOINT;
    this.maxBatchSize = Math.max(1, Math.min(MAX_EVENT_BATCH, Math.trunc(opts.maxBatchSize ?? MAX_EVENT_BATCH)));
    this.queue = loadStoredQueue(this.storage, this.storageKey);
    this.saveState = this.queue.length > 0 ? "waiting" : "saved";

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      this.onOnlineBound = () => {
        if (this.destroyed || this.queue.length === 0) return;
        this.clearRetryTimer();
        this.tries = 0;
        void this.flush();
      };
      window.addEventListener("online", this.onOnlineBound);
    } else {
      this.onOnlineBound = null;
    }
  }

  enqueue(event: StoredEvent): void {
    if (this.destroyed || !isValidStoredEvent(event)) return;
    if (this.queue.some((ev) => ev.clientId === event.clientId)) return;
    this.queue.push(event);
    this.persist();
    if (this.saveState === "saved") {
      this.setSaveState("waiting");
    }
    void this.flush();
  }

  flush(): Promise<void> {
    if (this.destroyed) return Promise.resolve();
    if (this.inFlight) return this.inFlight;
    if (this.queue.length === 0) {
      this.clearRetryTimer();
      this.tries = 0;
      this.setSaveState("saved");
      return Promise.resolve();
    }
    this.clearRetryTimer();
    this.inFlight = this.drain().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  getSaveState(): SaveState {
    return this.saveState;
  }

  getPendingCount(): number {
    return this.queue.length;
  }

  getPendingEvents(): readonly StoredEvent[] {
    return [...this.queue];
  }

  subscribe(fn: (state: SaveState) => void): () => void {
    if (this.destroyed) return () => {};
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearRetryTimer();
    if (this.onOnlineBound && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("online", this.onOnlineBound);
    }
    this.listeners.clear();
  }

  private async drain(): Promise<void> {
    while (!this.destroyed && this.queue.length > 0) {
      this.setSaveState("saving");
      const batch = this.queue.slice(0, this.maxBatchSize);
      const outcome = await this.sendRange(batch);
      if (this.destroyed || outcome === "destroyed") return;

      if (outcome === "ok") {
        this.tries = 0;
        continue;
      }

      this.setSaveState(outcome === "sign-in" ? "needs-sign-in" : "waiting");
      this.scheduleRetry();
      return;
    }

    if (!this.destroyed && this.queue.length === 0) {
      this.tries = 0;
      this.setSaveState("saved");
    }
  }

  private async sendRange(batch: readonly (StoredEvent & { clientId: string })[]): Promise<SendOutcome> {
    if (this.destroyed) return "destroyed";
    if (batch.length === 0) return "ok";
    if (!this.fetcher) return "retry";

    let res: Response;
    try {
      res = await this.fetcher(this.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-cadet-id": this.playerId },
        credentials: "same-origin",
        body: JSON.stringify({ events: batch }),
      });
    } catch {
      return this.destroyed ? "destroyed" : "retry";
    }

    if (this.destroyed) return "destroyed";

    if (res.ok) {
      this.dropFront(batch.length);
      return "ok";
    }

    // The events are fine; the server just cannot take them for this cadet right now. Keep them.
    if (res.status === 401 || res.status === 403) return "sign-in";
    if (res.status === 409) return "retry";

    if (res.status === 400) {
      const index = await badEventIndex(res);
      if (index !== null && index < batch.length) {
        this.dropById(batch[index]!.clientId);
        return "ok";
      }
      if (batch.length === 1) {
        this.dropFront(1);
        return "ok";
      }
      const mid = Math.floor(batch.length / 2);
      const left = await this.sendRange(batch.slice(0, mid));
      if (left !== "ok") return left;
      return this.sendRange(batch.slice(mid));
    }

    return "retry";
  }

  private dropById(clientId: string): void {
    const at = this.queue.findIndex((ev) => ev.clientId === clientId);
    if (at < 0) return;
    this.queue.splice(at, 1);
    this.flushedIds.add(clientId);
    this.persist();
  }

  private dropFront(count: number): void {
    if (count <= 0) return;
    const removed = this.queue.splice(0, count);
    for (const ev of removed) this.flushedIds.add(ev.clientId);
    this.persist();
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      // Multi-tab merge: preserve any unsent events written by another tab that we haven't flushed yet
      const disk = loadStoredQueue(this.storage, this.storageKey);
      const merged: Array<StoredEvent & { clientId: string }> = [...this.queue];
      const seen = new Set(merged.map((e) => e.clientId));
      for (const item of disk) {
        if (!seen.has(item.clientId) && !this.flushedIds.has(item.clientId)) {
          seen.add(item.clientId);
          merged.push(item);
        }
      }
      this.queue = merged;

      if (merged.length === 0) {
        this.storage.removeItem(this.storageKey);
      } else {
        this.storage.setItem(this.storageKey, JSON.stringify(merged));
      }
    } catch {
      // Private browsing / quota full: keep in-memory queue intact
    }
  }

  private scheduleRetry(): void {
    if (this.destroyed) return;
    this.clearRetryTimer();
    const delayMs = computeBackoffMs(this.tries);
    this.tries += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.destroyed) {
        void this.flush();
      }
    }, delayMs);
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private setSaveState(next: SaveState): void {
    if (this.saveState === next) return;
    this.saveState = next;
    for (const fn of this.listeners) {
      fn(next);
    }
  }
}
