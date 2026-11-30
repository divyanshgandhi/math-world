/** An admin token shorter than this is treated as not set, so a typo cannot open /admin. */
export const MIN_ADMIN_TOKEN_LENGTH = 16;

/**
 * The admin token from the environment, or null. Admin fails closed: with no token (or a too short one) there is
 * no fallback, in development or production, and /admin and /api/admin/* answer 404.
 */
export function configuredAdminToken(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const token = env.ADMIN_TOKEN?.trim();
  return token && token.length >= MIN_ADMIN_TOKEN_LENGTH ? token : null;
}
