import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import DocPage, { DocSection, LIME_BUTTON } from "@/components/site/DocPage";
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
    "sf-seen:… (session storage)",
    "Plays a page’s opening animation only the first time you open it in a tab.",
    "Until the tab closes",
  ],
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
  ["sf-version-seen", "The latest What’s new you’ve seen, so its notice shows once.", "Until cleared"],
];
const OFFLINE: Row[] = [
  [
    "Service worker cache",
    "Public app files and the Home Screen launch and offline pages. Budget entries load from your signed-in account when you’re online.",
    "Until the next update",
  ],
];
const ANALYTICS: Row[] = [
  [
    "Vercel Analytics",
    "Counts anonymous page views. No cookies, no profile of you, nothing shared with advertisers.",
    "Not stored on device",
  ],
  ["Speed Insights", "Measures how fast pages load, so slow screens can be fixed.", "Not stored on device"],
];

const TOC = [
  { id: "k-ess", title: "Essential" },
  { id: "k-prefs", title: "Preferences" },
  { id: "k-offline", title: "Offline copy" },
  { id: "k-analytics", title: "Analytics" },
];

function Group({ n, status, on, rows }: { n: number; status: string; on: boolean; rows: Row[] }) {
  const { id, title } = TOC[n - 1];
  return (
    <DocSection
      id={id}
      n={n}
      title={title}
      aside={
        <span className="text-[13px] font-semibold" style={{ color: on ? "var(--lime-text)" : "var(--muted)" }}>
          {status}
        </span>
      }
    >
      <div className="flex flex-col border-t border-line-2">
        {rows.map(([name, purpose, kept]) => (
          <div
            key={name}
            className="flex flex-wrap gap-x-5 gap-y-1 border-b border-line py-3.5 text-[14px] leading-[1.5]"
          >
            <span className="min-w-0 flex-[1_1_200px] font-mono text-[13px] [overflow-wrap:anywhere] text-ink">
              {name}
            </span>
            <span className="min-w-0 flex-[2_1_260px] text-pretty text-ink-2">{purpose}</span>
            <span className="flex-[0_1_140px] text-muted">{kept}</span>
          </div>
        ))}
      </div>
    </DocSection>
  );
}

export default async function CookiesPage() {
  const raw = (await cookies()).get(CONSENT_COOKIE)?.value;
  const c = parseConsent(raw ? `${CONSENT_COOKIE}=${raw}` : "");
  const state = (on: boolean) => (on ? "On for this device" : "Off for this device");
  return (
    <DocPage
      eyebrow="Cookies & storage"
      title={
        <>
          What SaveFirst keeps <em>on your device.</em>
        </>
      }
      lede="Only what it needs to sign you in and remember your choices. Analytics stays off unless you allow it, and you can change any of this in Settings › Cookies & privacy."
      toc={TOC}
    >
      <Group n={1} status="Always on" on rows={ESSENTIAL} />
      <Group n={2} status={state(c?.prefs !== false)} on={c?.prefs !== false} rows={PREFERENCES} />
      <Group n={3} status={state(c?.offline !== false)} on={c?.offline !== false} rows={OFFLINE} />
      <Group n={4} status={state(!!c?.analytics)} on={!!c?.analytics} rows={ANALYTICS} />
      <div className="flex flex-wrap gap-2.5 border-t border-line pt-8">
        <Link href="/settings?s=priv" className={LIME_BUTTON}>
          Change your choices
        </Link>
      </div>
    </DocPage>
  );
}
