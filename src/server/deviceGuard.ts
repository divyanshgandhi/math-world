import { COOKIE_DEVICE_PLAYERS, COOKIE_PLAYER, verifyDevicePlayerIds, verifyPlayerId } from "./cookies";

/** Reads one cookie value out of a Cookie header. */
function cookieValue(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

export interface DeviceIdentity {
  /** Active player from the signed cookie, or null. */
  readonly activeId: string | null;
  /** Players the signed device list says belong to THIS device. */
  readonly deviceIds: readonly string[];
}

export function readDeviceIdentity(
  cookieHeader: string | null,
  secret: string,
  nowMs: number = Date.now()
): DeviceIdentity {
  return {
    activeId: verifyPlayerId(cookieValue(cookieHeader, COOKIE_PLAYER), secret, nowMs),
    deviceIds: verifyDevicePlayerIds(cookieValue(cookieHeader, COOKIE_DEVICE_PLAYERS), secret, nowMs),
  };
}

export type CadetHeaderCheck = { ok: true; playerId: string } | { ok: false; status: 400 | 401 | 409; error: string };

/**
 * Cross-tab guard: events may only be written for the cadet named in `x-cadet-id`, and that cadet must be both the
 * cookie's active player and on this device's signed list. A tab left open on cadet A after cadet B signed in
 * therefore gets 409 instead of writing A's events into B's log.
 */
export function checkCadetHeader(header: string | null, id: DeviceIdentity): CadetHeaderCheck {
  if (!id.activeId) return { ok: false, status: 401, error: "No active signed player" };
  const claimed = header?.trim();
  if (!claimed) return { ok: false, status: 400, error: "x-cadet-id header required" };
  if (claimed !== id.activeId || !id.deviceIds.includes(claimed)) {
    return { ok: false, status: 409, error: "These events belong to a different player" };
  }
  return { ok: true, playerId: claimed };
}
