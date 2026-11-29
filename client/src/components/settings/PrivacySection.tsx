"use client";

// Settings › Cookies & privacy (handoff v4 §4, plus Analytics as agreed): what this device keeps.
// Saved in sf_consent (lib/consent.mjs). Preferences off clears its keys; Offline copy off drops the
// service worker and its cache (PwaRegister); changing Analytics reloads the page after 0.7s (v4.1 B).

import { useEffect, useState } from "react";
import Link from "next/link";
import { clearPrefs, parseConsent, saveConsent, type Consent } from "@/lib/consent.mjs";
import { toLocalDateString } from "@/lib/periods.mjs";
import { Switch } from "../dashboard/popups/parts";
import { Card, Row, SectionHead } from "./parts";

export default function PrivacySection() {
  const [c, setC] = useState<Consent | null>(null);
  useEffect(() => setC(parseConsent(document.cookie)), []);
  const now = c ?? { analytics: false, prefs: true, offline: true, date: "" };
  const put = (patch: Partial<Omit<Consent, "date">>) => {
    const next = { ...now, ...patch };
    saveConsent(next, toLocalDateString(new Date()));
    if (patch.prefs === false)
      try {
        clearPrefs(localStorage);
      } catch {}
    setC(parseConsent(document.cookie));
    if (patch.analytics !== undefined) setTimeout(() => window.location.reload(), 700); // loads or unloads its scripts
  };
  const when = c?.date
    ? `Choice saved ${new Date(`${c.date}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} on this device.`
    : "You haven’t made a choice on this device yet.";

  return (
    <>
      <SectionHead
        title="Cookies & privacy"
        lede="No ads, and nothing sold. These choices only change what this device keeps."
      />
      <Card>
        <Row label="Essential" help="Keeps you signed in and secure. Always on.">
          <span className="rounded-full border border-line-2 px-2.5 py-0.5 text-xs font-bold text-ink-2">Required</span>
        </Row>
        <Row label="Preferences" help="Theme, whether the ledger is open, last payment method, the install prompt.">
          <Switch on={now.prefs} onToggle={() => put({ prefs: !now.prefs })} label="Preferences storage" />
        </Row>
        <Row label="Offline copy" help="Saves the app on this device so it opens without a connection.">
          <Switch on={now.offline} onToggle={() => put({ offline: !now.offline })} label="Offline copy" />
        </Row>
        <Row
          label="Analytics"
          help={
            <>
              Anonymous page views and loading speed, to find what to improve. No ads, nothing sold.
              <span className="mt-1 block text-xs">Changing this reloads the page.</span>
            </>
          }
        >
          <Switch on={now.analytics} onToggle={() => put({ analytics: !now.analytics })} label="Analytics" />
        </Row>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-6 py-4 text-[13px] text-muted">
          <span>{when}</span>
          <Link href="/cookies" className="font-semibold text-lime-text underline underline-offset-2">
            See everything we store
          </Link>
        </div>
      </Card>
    </>
  );
}
