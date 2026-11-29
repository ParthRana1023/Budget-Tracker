"use client";

// Cookie banner (handoff v4 §4, Cookie Banner.dc.html): on Landing, Dashboard and Settings until a
// choice is made on this device (lib/consent.mjs). Above the bottom nav on phones. The copy doesn't
// say "no tracking": Analytics is a 4th group, off unless allowed (agreed in plans/v4-handoff-plan.md).

import { useEffect, useState } from "react";
import Link from "next/link";
import { clearPrefs, parseConsent, saveConsent } from "@/lib/consent.mjs";
import { toLocalDateString } from "@/lib/periods.mjs";

export default function CookieBanner({ nav = false }: { nav?: boolean }) {
  const [ask, setAsk] = useState(false);
  useEffect(() => setAsk(parseConsent(document.cookie) === null), []);
  if (!ask) return null;
  const choose = (all: boolean) => {
    saveConsent({ analytics: all, prefs: all, offline: all }, toLocalDateString(new Date()));
    if (!all)
      try {
        clearPrefs(localStorage);
      } catch {}
    setAsk(false);
  };
  return (
    <section
      aria-label="Cookies and storage"
      className={`fixed inset-x-4 z-40 mx-auto flex max-w-[720px] flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-line-2 bg-tile-2 px-[18px] py-4 shadow-[0_24px_48px_-24px_rgba(0,0,0,.6)] ${
        nav ? "bottom-[calc(64px+env(safe-area-inset-bottom)+12px)] min-[720px]:bottom-4" : "bottom-4"
      }`}
    >
      <p className="m-0 min-w-0 flex-[1_1_300px] text-sm text-pretty text-ink-2">
        SaveFirst only stores what it needs to work: your sign-in, theme and a few layout choices. Anonymous usage stats
        only if you allow them, and no ads.{" "}
        <Link href="/cookies" className="font-semibold text-ink underline underline-offset-2">
          How we use storage
        </Link>
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => choose(false)}
          className="h-11 cursor-pointer rounded-full border border-line-2 bg-transparent px-4 text-sm font-semibold hover:border-ink-2"
        >
          Essential only
        </button>
        <button
          type="button"
          onClick={() => choose(true)}
          className="h-11 cursor-pointer rounded-full border-0 bg-lime px-5 text-sm font-bold text-lime-ink"
        >
          Allow all
        </button>
      </div>
    </section>
  );
}
