/**
 * The optional cadet avatars. A cadet may pick one at sign-up, or none. The server accepts only these ids.
 * The drawings live in `src/design/Avatar.tsx`; this list is shared by the client and the server.
 */
export const AVATAR_IDS = ["planet", "star", "moon", "comet", "astronaut", "alien", "satellite", "ufo"] as const;

export type AvatarId = (typeof AVATAR_IDS)[number];

export const AVATAR_NAMES: Record<AvatarId, string> = {
  planet: "Planet",
  star: "Star",
  moon: "Moon",
  comet: "Comet",
  astronaut: "Astronaut",
  alien: "Alien",
  satellite: "Satellite",
  ufo: "Flying saucer",
};

export function isAvatarId(v: unknown): v is AvatarId {
  return typeof v === "string" && (AVATAR_IDS as readonly string[]).includes(v);
}
