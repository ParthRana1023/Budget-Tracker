"use client";

// Cookie banner (handoff v4 §4, Cookie Banner.dc.html): on Landing, Dashboard and Settings until a
// choice is made on this device (lib/consent.mjs). Above the bottom nav on phones.

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { clearPrefs, CONSENT_EVENT, parseConsent, saveConsent } from "@/lib/consent.mjs";
import { browserRejectsMeasurement, hasMeasurementOptIn, setMeasurementChoice } from "@/lib/siteMeasurement.mjs";
import { toLocalDateString } from "@/lib/periods.mjs";
import { Switch } from "./dashboard/popups/parts";

type Groups = { prefs: boolean; offline: boolean; measurement: boolean };
const GROUPS: Array<[keyof Groups | null, string]> = [
  [null, "Essential"],
  ["prefs", "Preferences"],
  ["offline", "Offline copy"],
  ["measurement", "Site measurement (18+)"],
];

const optionalGroups = (on: boolean): Groups => ({ prefs: on, offline: on, measurement: on });

export default function CookieBanner({ nav = false }: { nav?: boolean }) {
  const [ask, setAsk] = useState(false);
  const [picking, setPicking] = useState<Groups | null>(null);
  const [measurementAllowed, setMeasurementAllowed] = useState(false);
  const [measurementBlocked, setMeasurementBlocked] = useState(false);
  const descriptionId = useId();
  useEffect(() => {
    const read = () => {
      setAsk(parseConsent(document.cookie) === null);
      setMeasurementBlocked(browserRejectsMeasurement(navigator));
      setMeasurementAllowed(hasMeasurementOptIn());
    };
    read();
    window.addEventListener(CONSENT_EVENT, read);
    return () => window.removeEventListener(CONSENT_EVENT, read);
  }, []);
  if (!ask) return null;
  const choose = (c: Groups) => {
    saveConsent({ prefs: c.prefs, offline: c.offline, analytics: false }, toLocalDateString(new Date()));
    setMeasurementChoice(c.measurement && !browserRejectsMeasurement(navigator));
    if (!c.prefs)
      try {
        clearPrefs(localStorage);
      } catch {}
    setAsk(false);
  };
  const btn =
    "min-h-11 cursor-pointer rounded-full border border-line-2 bg-transparent px-4 text-sm font-semibold hover:border-ink-2";
  return (
    <section
      aria-label="Cookies and storage"
      className={`fixed inset-x-4 z-40 mx-auto flex max-h-[calc(100dvh-32px)] max-w-[720px] flex-wrap items-center gap-x-4 gap-y-3 overflow-y-auto rounded-2xl border border-line-2 bg-tile-2 px-[18px] py-4 shadow-[0_24px_48px_-24px_rgba(0,0,0,.6)] ${
        nav ? "bottom-[calc(64px+env(safe-area-inset-bottom)+12px)] min-[720px]:bottom-4" : "bottom-4"
      }`}
    >
      <p className="m-0 min-w-0 flex-[1_1_300px] text-sm text-pretty text-ink-2">
        Essential storage keeps you signed in and remembers your choices. Optional features remember your preferences,
        save an offline copy, and measure eligible signed-out visits with Vercel Analytics and Speed Insights.{" "}
        <Link href="/cookies" className="font-semibold text-ink underline underline-offset-2">
          How we use storage
        </Link>
      </p>
      <p id={descriptionId} className="m-0 w-full text-xs text-muted">
        {measurementBlocked
          ? "Your browser’s privacy signal keeps site measurement off."
          : "Choosing Accept all or turning on Site measurement confirms you’re 18 or older. Measurement lasts up to 24 hours in this tab."}
      </p>
      {picking ? (
        <>
          <div className="flex w-full flex-col">
            {GROUPS.map(([k, label]) => (
              <div key={label} className="flex items-center justify-between gap-3 border-t border-line py-2.5 text-sm">
                <span className="font-semibold">{label}</span>
                {k ? (
                  <Switch
                    on={picking[k] && (k !== "measurement" || !measurementBlocked)}
                    onToggle={() => setPicking({ ...picking, [k]: !picking[k] })}
                    label={label}
                    disabled={k === "measurement" && measurementBlocked}
                  />
                ) : (
                  <Switch on onToggle={() => {}} label={`${label}, always on`} disabled />
                )}
              </div>
            ))}
          </div>
          <div className="ml-auto flex flex-wrap gap-2">
            <button type="button" onClick={() => setPicking(null)} className={btn}>
              Back
            </button>
            <button
              type="button"
              onClick={() => choose(picking)}
              className="min-h-11 cursor-pointer rounded-full bg-lime px-4 text-sm font-bold text-lime-ink"
            >
              Save choices
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => choose(optionalGroups(true))}
            aria-describedby={descriptionId}
            className={btn}
          >
            Accept all
          </button>
          <button type="button" onClick={() => choose(optionalGroups(false))} className={btn}>
            Reject all
          </button>
          <button
            type="button"
            onClick={() => setPicking({ ...optionalGroups(false), measurement: measurementAllowed })}
            className={btn}
          >
            Customize
          </button>
        </div>
      )}
    </section>
  );
}
