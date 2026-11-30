/** One tagline for the page, the share card and the install manifest. It matches the words drawn on the share image. */
export const TAGLINE = "Answer with your shots. Clear the planets, one times table at a time.";
export const SITE_NAME = "Math World";

/** Public address of the site: MW_SITE_URL, else this preview, else Vercel's production domain, else this deployment, else local. */
export function siteUrl(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const explicit = env.MW_SITE_URL?.trim();
  if (explicit) return explicit.startsWith("http") ? explicit : `https://${explicit}`;
  if (env.VERCEL_ENV === "preview" && env.VERCEL_URL) return `https://${env.VERCEL_URL}`;
  if (env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (env.VERCEL_URL) return `https://${env.VERCEL_URL}`;
  return "http://localhost:3500";
}
