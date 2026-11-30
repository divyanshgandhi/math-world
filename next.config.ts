import type { NextConfig } from "next";

const dev = process.env.NODE_ENV === "development";

/** One id per build. The offline worker puts it in its cache names, so a new build starts fresh and the old caches go. */
process.env.NEXT_PUBLIC_BUILD_ID ||= (process.env.VERCEL_GIT_COMMIT_SHA ?? Date.now().toString(36)).slice(0, 12);

/**
 * One static policy. Next writes small inline scripts into every page and Tailwind/React use inline styles, so
 * 'unsafe-inline' is needed here; a nonce would force every page to render on each request. Everything else is
 * locked to this site: audio comes from blob: and data: (decoded voice), workers from this site or blob:
 * (the offline worker, public/sw.js), and nothing may frame the page. 'unsafe-eval' is only for `next dev`.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  devIndicators: false,
  generateBuildId: async () => process.env.NEXT_PUBLIC_BUILD_ID ?? null,
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The worker file is always fetched fresh, so a new build replaces the old worker at once.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, max-age=0" }, { key: "Service-Worker-Allowed", value: "/" }] },
      // A recorded clip's name is a hash of its voice and text, so a clip never changes: cache it for good.
      // (manifest.json keeps the default, so a re-bake is picked up.)
      {
        source: "/voice/:clip([0-9a-f]{12}\\.mp3)",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

export default nextConfig;
