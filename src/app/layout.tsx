import type { Metadata, Viewport } from "next";
import { SITE_NAME, TAGLINE, siteUrl } from "./site";
import { ServiceWorker } from "./ServiceWorker";
import "./globals.css";

// The share images and their alt text are the opengraph-image and twitter-image files next to this one.
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
  description: TAGLINE,
  applicationName: SITE_NAME,
  other: { "mw-build": process.env.NEXT_PUBLIC_BUILD_ID ?? "dev" },
  appleWebApp: { capable: true, title: SITE_NAME, statusBarStyle: "black" },
  openGraph: {
    title: SITE_NAME,
    description: TAGLINE,
    type: "website",
    siteName: SITE_NAME,
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_NAME,
    description: TAGLINE,
  },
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
