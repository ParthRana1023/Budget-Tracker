"use client";

// Cookie banner (handoff v4 §4, Cookie Banner.dc.html): on Landing, Dashboard and Settings until a
// choice is made on this device (lib/consent.mjs). Above the bottom nav on phones. The copy doesn't
// say "no tracking": Analytics is a 4th group, off unless allowed (handoff v4.1 B). "Choose" opens the
// four switches in place.

import { useEffect, useState } from "react";
import Link from "next/link";
import { clearPrefs, parseConsent, saveConsent } from "@/lib/consent.mjs";
import { toLocalDateString } from "@/lib/periods.mjs";
import { Switch } from "./dashboard/popups/parts";

type Groups = { prefs: boolean; offline: boolean; analytics: boolean };
const GROUPS: Array<[keyof Groups | null, string]> = [
  [null, "Essential"],
  ["prefs", "Preferences"],
  ["offline", "Offline copy"],
  ["analytics", "Analytics"],
];

export default function CookieBanner({ nav = false }: { nav?: boolean }) {
  const [ask, setAsk] = useState(false);
  const [picking, setPicking] = useState<Groups | null>(null);
  useEffect(() => setAsk(parseConsent(document.cookie) === null), []);
  if (!ask) return null;
  const choose = (c: Groups) => {
    saveConsent(c, toLocalDateString(new Date()));
    if (!c.prefs)
      try {
        clearPrefs(localStorage);
      } catch {}
    setAsk(false);
  };
  const all = (on: boolean) => ({ prefs: on, offline: on, analytics: on });
  const btn = "h-11 w-[132px] cursor-pointer rounded-full text-sm";
  return (
    <section
      aria-label="Cookies and storage"
      className={`fixed inset-x-4 z-40 mx-auto flex max-h-[calc(100dvh-32px)] max-w-[720px] flex-wrap items-center gap-x-4 gap-y-3 overflow-y-auto rounded-2xl border border-line-2 bg-tile-2 px-[18px] py-4 shadow-[0_24px_48px_-24px_rgba(0,0,0,.6)] ${
        nav ? "bottom-[calc(64px+env(safe-area-inset-bottom)+12px)] min-[720px]:bottom-4" : "bottom-4"
      }`}
    >
      <p className="m-0 min-w-0 flex-[1_1_300px] text-sm text-pretty text-ink-2">
        SaveFirst stores what it needs to work: your sign-in, theme and a few layout choices. With your OK it also
        counts anonymous page views to improve the app. No ads.{" "}
        <Link href="/cookies" className="font-semibold text-ink underline underline-offset-2">
          How we use storage
        </Link>
      </p>
      {picking ? (
        <>
          <div className="flex w-full flex-col">
            {GROUPS.map(([k, label]) => (
              <div key={label} className="flex items-center justify-between gap-3 border-t border-line py-2.5 text-sm">
                <span className="font-semibold">{label}</span>
                {k ? (
                  <Switch on={picking[k]} onToggle={() => setPicking({ ...picking, [k]: !picking[k] })} label={label} />
                ) : (
                  <Switch on onToggle={() => {}} label={`${label}, always on`} disabled />
                )}
              </div>
            ))}
          </div>
          <div className="ml-auto flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setPicking(null)}
              className={`${btn} border border-line-2 bg-transparent font-semibold hover:border-ink-2`}
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => choose(picking)}
              className={`${btn} border-0 bg-lime font-bold text-lime-ink`}
            >
              Save choices
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPicking(all(false))}
            className="cursor-pointer border-0 bg-transparent px-2 text-sm font-semibold text-ink-2 underline underline-offset-2 hover:text-ink"
          >
            Choose
          </button>
          <button
            type="button"
            onClick={() => choose(all(false))}
            className={`${btn} border border-line-2 bg-transparent font-semibold hover:border-ink-2`}
          >
            Essential only
          </button>
          <button
            type="button"
            onClick={() => choose(all(true))}
            className={`${btn} border-0 bg-lime font-bold text-lime-ink`}
          >
            Allow all
          </button>
        </div>
      )}
    </section>
  );
}
