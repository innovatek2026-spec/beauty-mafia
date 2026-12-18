import type { NextConfig } from "next";

// The Android app (Capacitor, origin https://localhost) shows the barber portal (/profesional) in a frame and
// calls the barber API with a Bearer token.
const APP_ORIGIN = "https://localhost";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The booking card and the Wallet stamp banner read their fonts (and the banner the app icon) from disk.
  outputFileTracingIncludes: { "/api/card/[code]": ["./assets/card-fonts/**"], "/api/wallet/hero/[key]": ["./assets/card-fonts/**", "./src/app/icon.png"] },
  async headers() {
    return [
      { source: "/((?!profesional).*)", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }] },
      { source: "/profesional", headers: [{ key: "Content-Security-Policy", value: `frame-ancestors 'self' ${APP_ORIGIN} http://localhost capacitor://localhost` }] },
      { source: "/(.*)", headers: [{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }] },
      {
        source: "/api/barber/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: APP_ORIGIN },
          { key: "Access-Control-Allow-Headers", value: "Authorization, Content-Type" },
          { key: "Access-Control-Allow-Methods", value: "GET, POST, OPTIONS" },
          { key: "Vary", value: "Origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
