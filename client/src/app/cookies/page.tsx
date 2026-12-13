import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { StatusShell } from "@/components/StatusPage";
import { CONSENT_COOKIE, parseConsent } from "@/lib/consent.mjs";

export const metadata: Metadata = { title: "Cookies & storage · SaveFirst" };

type Row = [name: string, purpose: string, kept: string];

// Everything SaveFirst stores on the device (handoff v4 §4), with the real keys: keep in step with
// lib/consent.mjs (PREF_KEYS), lib/a11y.ts, lib/install.ts and the *_KEY constants.
const ESSENTIAL: Row[] = [
  ["sb-…-auth-token", "Keeps you signed in (Supabase). Split into .0/.1 when long.", "Until you sign out"],
  ["sb-…-auth-token-code-verifier", "Finishes a Google or email-link sign-in.", "A few minutes"],
  ["sf_consent", "Your storage choice on this device, so we don’t ask again.", "180 days"],
  ["sf-a11y", "Settings › Accessibility: motion, text size, contrast, links, focus ring.", "Until cleared"],
  [
    "sf-visit-counted (session storage)",
    "Counts a visit once per tab, for the install prompt.",
    "Until the tab closes",
  ],
];
const PREFERENCES: Row[] = [
  ["sf-theme-d (savefirst-theme)", "Light, dark or system theme.", "Until cleared"],
  ["sf-ledger-open, sf-cyc-open", "Whether the ledger and each past cycle in it are open.", "Until cleared"],
  ["sf-inv-nudge", "The cycle you said Not now to updating investment values.", "Until cleared"],
  ["sf-split-last", "Your last Money Split choice for interest, closing and trip leftovers.", "Until cleared"],
  ["sf-notices-hidden, sf-notes-off", "Whether notices are hidden, and the ones you dismissed.", "Until cleared"],
  [
    "sf-last-method, sf-last-card:…",
    "The payment method and card you used last, picked first next time.",
    "Until cleared",
  ],
  ["sf-visits, sf-install-dismissed, sf-installed", "When to offer installing the app.", "Until cleared"],
];
const OFFLINE: Row[] = [
  [
    "Service worker cache",
    "App files and the offline page, so it opens without a connection. Never your money or entries.",
    "Until the next update",
  ],
];
const ANALYTICS: Row[] = [
  [
    "Vercel Analytics",
    "Counts anonymous page views. No cookies, no profile of you, nothing shared with advertisers",
    "Not stored on device",
  ],
  ["Speed Insights", "Measures how fast pages load, so slow screens can be fixed", "Not stored on device"],
];

function Group({ title, status, on, rows }: { title: string; status: string; on: boolean; rows: Row[] }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="m-0 text-[18px] font-bold text-ink">{title}</h2>
        <span className="text-[13px] font-semibold" style={{ color: on ? "var(--lime-text)" : "var(--muted)" }}>
          {status}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[14px]">
          <thead>
            <tr className="border-b border-line-2 text-muted">
              <th className="py-2 pr-4 font-semibold">Key</th>
              <th className="py-2 pr-4 font-semibold">What it does</th>
              <th className="py-2 font-semibold">How long</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([name, purpose, kept]) => (
              <tr key={name} className="border-b border-line align-top">
                <td className="py-2.5 pr-4 font-mono text-[13px] text-ink">{name}</td>
                <td className="py-2.5 pr-4 text-ink-2">{purpose}</td>
                <td className="py-2.5 whitespace-nowrap text-muted">{kept}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default async function CookiesPage() {
  const raw = (await cookies()).get(CONSENT_COOKIE)?.value;
  const c = parseConsent(raw ? `${CONSENT_COOKIE}=${raw}` : "");
  const state = (on: boolean) => (on ? "On for this device" : "Off for this device");
  return (
    <StatusShell>
      <div className="flex w-full max-w-[760px] flex-col gap-8">
        <div className="flex flex-col gap-3">
          <span className="eyebrow">Cookies &amp; storage</span>
          <h1 className="m-0 font-serif text-[clamp(36px,6vw,52px)] leading-[1.02] font-normal text-balance">
            What SaveFirst keeps <em>on your device.</em>
          </h1>
          <p className="m-0 text-[15px] text-pretty text-ink-2">
            Only what it needs to sign you in and remember your choices. Analytics stays off unless you allow it, and
            you can change any of this in Settings › Cookies &amp; privacy.
          </p>
        </div>
        <Group title="Essential" status="Always on" on rows={ESSENTIAL} />
        <Group title="Preferences" status={state(c?.prefs !== false)} on={c?.prefs !== false} rows={PREFERENCES} />
        <Group title="Offline copy" status={state(c?.offline !== false)} on={c?.offline !== false} rows={OFFLINE} />
        <Group title="Analytics" status={state(!!c?.analytics)} on={!!c?.analytics} rows={ANALYTICS} />
        <div className="flex flex-wrap gap-2.5">
          <Link
            href="/settings?s=priv"
            className="flex h-11 items-center rounded-full bg-lime px-5 text-sm font-bold text-lime-ink"
          >
            Change your choices
          </Link>
          <Link
            href="/dashboard"
            className="flex h-11 items-center rounded-full border border-line-2 px-5 text-sm font-semibold"
          >
            Back to dashboard
          </Link>
        </div>
      </div>
    </StatusShell>
  );
}
