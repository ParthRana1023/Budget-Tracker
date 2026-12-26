import { defineConfig, devices } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// The specs sign up throwaway users, so they must never reach the hosted Supabase.
// Same lookup order as Next: the shell env wins, then .env.local.
function supabaseUrl(): string | undefined {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) return process.env.NEXT_PUBLIC_SUPABASE_URL;
  const file = path.join(__dirname, ".env.local");
  if (!existsSync(file)) return undefined;
  const m = readFileSync(file, "utf8").match(/^\s*NEXT_PUBLIC_SUPABASE_URL\s*=\s*["']?([^"'\s]+)/m);
  return m?.[1];
}
const url = supabaseUrl();
let host = "";
try {
  host = url ? new URL(url).hostname : "";
} catch {}
if (host !== "localhost" && host !== "127.0.0.1") {
  throw new Error(
    `E2E refused: NEXT_PUBLIC_SUPABASE_URL is "${url ?? "unset"}", not a local Supabase. ` +
      "Run `npx supabase start --workdir server` from the repo root and export its API_URL and PUBLISHABLE_KEY " +
      "as NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY first.",
  );
}

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: "list",
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3124",
    trace: "on-first-retry",
    // Reduced motion by default: count-ups, draw-ins and slides would otherwise leave figures at 0 or
    // elements moving. Specs that test motion switch it back on.
    reducedMotion: "reduce",
    // A storage choice is already made, so the cookie banner doesn't cover the page; the
    // a11y-cookies spec clears it to test the banner.
    storageState: {
      cookies: [
        {
          name: "sf_consent",
          value: "v2.a0.p1.o1.2026-11-29",
          domain: new URL(process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3124").hostname,
          path: "/",
          expires: -1,
          httpOnly: false,
          secure: false,
          sameSite: "Lax",
        },
      ],
      origins: [],
    },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // Phones only where they differ: the phone shell and sheets, the PWA, Settings/Account and
      // sign-in. The rest are the same flows at a wider width.
      name: "mobile-chrome",
      use: { ...devices["Pixel 5"] },
      testMatch: /(mobile|pwa|settings|account|auth|family)\.spec\.ts$/,
    },
  ],
  webServer: {
    // Build here so the bundle uses the Supabase URL checked above; never reuse a
    // running server, which may have been built against the hosted project.
    // Own port, so a `next dev` on 3000 can stay up.
    command: "npm run build && npm run start -- -p 3124",
    url: "http://localhost:3124",
    reuseExistingServer: false,
    timeout: 300000,
    // The Push card only shows with a VAPID key; this public key's private half was thrown away,
    // so nothing can be sent with it. The specs never subscribe.
    // Google sign-in stays off unless the shell turns it on (.env.production sets it to 1), so the
    // auth spec, which reads the same variable, checks what was built.
    env: {
      ...(process.env as Record<string, string>),
      NEXT_PUBLIC_GOOGLE_AUTH: process.env.NEXT_PUBLIC_GOOGLE_AUTH || "0",
      SAVEFIRST_TEST_SUPERVISION: "1",
      NEXT_PUBLIC_VAPID_PUBLIC_KEY:
        process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
        "BBEdfCCaoxZYH1QRJEvSyQakrN5B1IGh6Gl-hykxHp1hqJNHlBIecNF0w-Z5vjZIGk4rBtxTR-bBXYHJ4uaWCeY",
      // Signs the email settings links; tests/email-settings.spec.ts signs its own with the same value.
      EMAIL_TOKEN_SECRET: process.env.EMAIL_TOKEN_SECRET || "e2e-email-secret",
    },
  },
});
