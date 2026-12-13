"use client";

import { useEffect } from "react";
import StatusPage from "@/components/StatusPage";

// The proxy serves this in place of every page while MAINTENANCE=1 (design handoff v11, Status
// Pages › Maintenance). There is no set end time to show, so it checks again on its own: when the
// network comes back, and every two minutes.
export default function MaintenancePage() {
  useEffect(() => {
    document.title = "Back soon · SaveFirst";
    const retry = () => window.location.reload();
    window.addEventListener("online", retry);
    const timer = setInterval(retry, 120_000);
    return () => {
      window.removeEventListener("online", retry);
      clearInterval(timer);
    };
  }, []);
  return (
    <StatusPage
      eyebrow="Planned maintenance"
      title="We’ll be"
      em="right back."
      body="SaveFirst is down for planned maintenance. Nothing you’ve entered will change."
      primary={{ label: "Try again", onRetry: () => window.location.reload() }}
      code="503"
      cardLabel="Back soon"
      cardNote="Entries can’t be saved until we’re back. This page checks again on its own."
      tone="warn"
      bar="55%"
    />
  );
}
