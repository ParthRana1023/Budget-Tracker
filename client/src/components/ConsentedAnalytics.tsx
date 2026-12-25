"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { CONSENT_EVENT } from "@/lib/consent.mjs";
import {
  browserRejectsMeasurement,
  eligibleMeasurementPage,
  matchesMeasurementPage,
  readMeasurementChoice,
} from "@/lib/siteMeasurement.mjs";

function currentMeasurementPage() {
  return eligibleMeasurementPage({
    url: window.location.href,
    origin: window.location.origin,
    from: document.referrer,
    navigation: performance.getEntriesByType("navigation")[0]?.name ?? "",
    startedAt: performance.timeOrigin,
    choice: readMeasurementChoice(),
    cookies: document.cookie,
    blocked: browserRejectsMeasurement(navigator),
  });
}

/** Mounted only in signed-out public page shells. */
export default function ConsentedAnalytics() {
  const pathname = usePathname();
  const [page, setPage] = useState<string | null>(null);
  const allowedPage = useRef<string | null>(null);
  useEffect(() => {
    const read = () => {
      allowedPage.current = currentMeasurementPage();
      setPage(allowedPage.current);
    };
    read();
    window.addEventListener(CONSENT_EVENT, read);
    window.addEventListener("pageshow", read);
    return () => {
      allowedPage.current = null;
      window.removeEventListener(CONSENT_EVENT, read);
      window.removeEventListener("pageshow", read);
    };
  }, [pathname]);

  const safeUrl = (url: string) => {
    const current = allowedPage.current;
    return current && current === currentMeasurementPage() && matchesMeasurementPage(url, current) ? current : null;
  };

  return page && new URL(page).pathname === pathname ? (
    <>
      <Analytics
        debug={false}
        beforeSend={(event) => {
          const url = event.type === "pageview" ? safeUrl(event.url) : null;
          return url ? { type: "pageview", url } : null;
        }}
      />
      <SpeedInsights
        debug={false}
        softNavs={false}
        beforeSend={(event) => {
          const url = event.type === "vital" ? safeUrl(event.url) : null;
          return url ? { ...event, url } : null;
        }}
      />
    </>
  ) : null;
}
