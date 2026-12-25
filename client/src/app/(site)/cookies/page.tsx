import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import DocPage, { DocSection, LIME_BUTTON } from "@/components/site/DocPage";
import MeasurementChoice from "@/components/site/MeasurementChoice";
import { CONSENT_COOKIE, parseConsent } from "@/lib/consent.mjs";
import { hasMeasurementAuthCookie } from "@/lib/siteMeasurement.mjs";

export const metadata: Metadata = { title: "Cookies & storage · SaveFirst" };

type Row = [name: string, purpose: string, kept: string];

// Everything SaveFirst stores on the device (handoff v4 §4), with the real keys: keep in step with
// lib/consent.mjs (PREF_KEYS), lib/a11y.ts, lib/install.ts and the *_KEY constants.
const ESSENTIAL: Row[] = [
  ["sb-…-auth-token", "Keeps you signed in (Supabase). Split into .0/.1 when long.", "Until you sign out"],
  ["sb-…-auth-token-code-verifier", "Finishes a Google or email-link sign-in.", "A few minutes"],
  ["sf_consent", "Your storage choice on this device, so we don’t ask again.", "180 days"],
  [
    "sf-site-measurement (session storage)",
    "Remembers that you confirmed you’re 18 or older and allowed site measurement in this tab.",
    "Until the tab closes, you turn it off, or 24 hours pass",
  ],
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
    "Counts views of our homepage, About, FAQ and What’s New. Vercel may receive the public URL, an eligible referrer, approximate location and browser or device details.",
    "Not stored on device",
  ],
  [
    "Speed Insights",
    "Measures how quickly those public pages load and respond. Vercel uses technical browser and device details and a device identifier that changes daily.",
    "Not stored on device",
  ],
];

const TOC = [
  { id: "k-ess", title: "Essential" },
  { id: "k-prefs", title: "Preferences" },
  { id: "k-offline", title: "Offline copy" },
  { id: "k-analytics", title: "Analytics" },
];

function Group({
  n,
  status,
  on,
  rows,
  children,
}: {
  n: number;
  status: string;
  on: boolean;
  rows: Row[];
  children?: React.ReactNode;
}) {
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
      {children}
    </DocSection>
  );
}

export default async function CookiesPage() {
  const cookieStore = await cookies();
  const raw = cookieStore.get(CONSENT_COOKIE)?.value;
  const signedIn = hasMeasurementAuthCookie(cookieStore.toString());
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
      lede="Manage optional site measurement here. Change preferences and offline storage in Settings › Cookies & privacy."
      toc={TOC}
    >
      <Group n={1} status="Always on" on rows={ESSENTIAL} />
      <Group n={2} status={state(c?.prefs === true)} on={c?.prefs === true} rows={PREFERENCES} />
      <Group n={3} status={state(c?.offline === true)} on={c?.offline === true} rows={OFFLINE} />
      <Group n={4} status="Optional" on={false} rows={ANALYTICS}>
        <p>
          Both tools are off by default. If you’re 18 or older, you can opt in to help us understand how often these
          public pages are visited and how well they perform. You can opt in here, from the cookie banner or in
          Settings. It stays off on signed-in, sign-in and account pages. Turn it off here, in Settings or from the
          cookie banner when it appears.
        </p>
        <MeasurementChoice signedIn={signedIn} />
      </Group>
      <div className="flex flex-wrap gap-2.5 border-t border-line pt-8">
        <Link href="/settings?s=priv" className={LIME_BUTTON}>
          Change your choices
        </Link>
      </div>
    </DocPage>
  );
}
