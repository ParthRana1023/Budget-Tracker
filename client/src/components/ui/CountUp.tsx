"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { inr, toMinor } from "@/lib/money.mjs";
import { reducedMotion } from "@/lib/a11y";
import { FirstVisit } from "@/lib/motion";

/**
 * A money amount (whole units of the base currency) that counts up from 0 over 900ms, ease-out
 * quart, on the first visit to its page this session (v9 §2). Later, and when the value changes
 * mid-count, it shows the value straight away. Formatting is always the exact `inr` text.
 */
export default function CountUp({ rupees }: { rupees: number }) {
  const first = useContext(FirstVisit);
  const [shown, setShown] = useState(0);
  const counted = useRef(false);

  useEffect(() => {
    if (counted.current || !first || reducedMotion()) {
      counted.current = true;
      return setShown(rupees);
    }
    counted.current = true;
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / 900);
      setShown(rupees * (1 - Math.pow(1 - p, 4)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [rupees, first]);

  return <>{inr(toMinor(shown))}</>;
}
