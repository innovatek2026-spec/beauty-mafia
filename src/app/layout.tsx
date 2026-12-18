import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { PLATFORM } from "@/lib/platform";
import "./globals.css";

const host = process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : process.env.SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(host),
  title: { default: PLATFORM.product, template: `%s · ${PLATFORM.name}` },
  description: PLATFORM.tagline,
  applicationName: PLATFORM.name,
  formatDetection: { telephone: false },
  openGraph: { type: "website", locale: "es_CL", siteName: PLATFORM.name, title: PLATFORM.product, description: PLATFORM.tagline, images: ["/og.jpg"] },
};

export const viewport: Viewport = { themeColor: "#fbeef0", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es-CL">
      <body>{children}</body>
    </html>
  );
}
