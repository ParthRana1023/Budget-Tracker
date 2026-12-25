"use client";

import { useEffect, useState } from "react";
import { CONSENT_EVENT } from "@/lib/consent.mjs";
import { browserRejectsMeasurement, hasMeasurementOptIn, setMeasurementChoice } from "@/lib/siteMeasurement.mjs";

export default function MeasurementChoice({ signedIn }: { signedIn: boolean }) {
  const [choice, setChoice] = useState<{ enabled: boolean; blocked: boolean } | null>(null);
  useEffect(() => {
    const read = () =>
      setChoice({
        enabled: hasMeasurementOptIn(),
        blocked: browserRejectsMeasurement(navigator),
      });
    read();
    window.addEventListener(CONSENT_EVENT, read);
    window.addEventListener("pageshow", read);
    window.addEventListener("focus", read);
    return () => {
      window.removeEventListener(CONSENT_EVENT, read);
      window.removeEventListener("pageshow", read);
      window.removeEventListener("focus", read);
    };
  }, []);

  const enable = () => {
    if (!browserRejectsMeasurement(navigator)) {
      setMeasurementChoice(true);
    }
  };

  return (
    <div className={`flex flex-wrap items-center gap-3 ${signedIn ? "justify-end" : "pt-4"}`}>
      {choice && (
        <>
          <span role="status" className="text-sm text-muted">
            {choice.blocked
              ? "Your browser’s privacy signal keeps measurement off."
              : choice.enabled
                ? "Allowed for signed-out visits in this tab."
                : "Measurement is off."}
          </span>
          {choice.enabled ? (
            <>
              <button
                type="button"
                className="cursor-pointer text-sm font-semibold text-lime-text underline underline-offset-2"
                onClick={() => setMeasurementChoice(false)}
              >
                Turn off site measurement
              </button>
              {!signedIn && !choice.blocked && (
                <a href="/" className="text-sm font-semibold text-ink underline underline-offset-2">
                  Open homepage
                </a>
              )}
            </>
          ) : (
            !choice.blocked && (
              <button
                type="button"
                className="cursor-pointer rounded-full border border-line-2 px-4 py-2 text-sm font-semibold text-ink hover:border-ink-2"
                onClick={enable}
              >
                {signedIn
                  ? "I’m 18 or older and allow signed-out site measurement"
                  : "I’m 18 or older and allow site measurement"}
              </button>
            )
          )}
        </>
      )}
    </div>
  );
}
