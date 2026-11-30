import type { Metadata, Viewport } from "next";
import { SITE_NAME, TAGLINE, siteUrl } from "./site";
import { ServiceWorker } from "./ServiceWorker";
import "./globals.css";

// The share images and their alt text are the opengraph-image and twitter-image files next to this one (the original
// Math World title screen).
const SHARE_TITLE = `${SITE_NAME} · A space game for times tables`;
const SHARE_DESCRIPTION = "A space game for times tables: answer with your shots and clear the planets.";
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
  description: TAGLINE,
  applicationName: SITE_NAME,
  other: { "mw-build": process.env.NEXT_PUBLIC_BUILD_ID ?? "dev" },
  appleWebApp: { capable: true, title: SITE_NAME, statusBarStyle: "black" },
  openGraph: { type: "website", siteName: SITE_NAME, title: SHARE_TITLE, description: SHARE_DESCRIPTION, url: "/", locale: "en_US" },
  twitter: { card: "summary_large_image", title: SHARE_TITLE, description: SHARE_DESCRIPTION },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#07070a",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full bg-void antialiased">
      <body className="h-full bg-void font-sans text-approach">{children}
        <ServiceWorker />
      </body>
    </html>
  );
}
