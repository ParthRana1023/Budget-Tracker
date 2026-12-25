import type { NextConfig } from "next";
import { MEASURED_PAGE_PATHS } from "./src/lib/siteMeasurement.mjs";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  env: {
    // Service worker version (PwaRegister registers /sw.js?v=<id>): a new deploy installs a
    // new worker and cache. Vercel sets the commit SHA; local builds use the build time.
    NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || String(Date.now()),
  },
  // No other site may frame the app (clickjacking), sniff types or get full URLs as referrer.
  // shortcut: the CSP leaves scripts alone; a script-src needs per-request nonces for the layout's
  // inline scripts, which forces every page to render dynamically. Add one if the app ever
  // renders user-supplied HTML.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
          },
        ],
      },
      ...MEASURED_PAGE_PATHS.map((source) => ({ source, headers: [{ key: "Referrer-Policy", value: "no-referrer" }] })),
    ];
  },
};

export default nextConfig;
