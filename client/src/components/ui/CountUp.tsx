"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { inr, toMinor } from "@/lib/money.mjs";
import { reducedMotion } from "@/lib/a11y";
import { countable, countText } from "@/lib/countText.mjs";

const NO_COUNT = '[role="dialog"], [role="tooltip"], [role="status"], [aria-live]';

/**
 * A large figure that counts up from 0 over 900ms, ease-out quart (v9 §2). It starts the first time
 * it is 60% on screen and shows 0 until then; each figure counts once per browser session (keyed by
 * route and its place in the page), so panels that mount later count too. It takes the final text
 * and counts its first number, keeping grouping, sign, decimals and L/Cr/K/% suffixes exactly; only
 * text with a currency symbol or % counts. `value` is a shorthand for a base-currency amount in whole
 * units. A value that changes mid-count, reduced motion, and figures inside dialogs, tooltips or
 * live regions show the final text straight away.
 */
export default function CountUp({ text, value = 0 }: { text?: string; value?: number }) {
  const final = text ?? inr(toMinor(value));
  const key = `sf-count:${usePathname()}:${useId()}`;
  const span = useRef<HTMLSpanElement>(null);
  const counted = useRef(false);
  const [p, setP] = useState(() => (countable(final) ? 0 : 1));

  // Before paint, so a figure that has already counted never flashes 0.
  useLayoutEffect(() => {
    const el = span.current;
    let seen = true;
    try {
      seen = !!sessionStorage.getItem(key);
    } catch {}
    if (counted.current || seen || !el || !countable(final) || reducedMotion() || el.closest(NO_COUNT)) {
      counted.current = true;
      return setP(1);
    }
    let raf = 0;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        counted.current = true;
        try {
          sessionStorage.setItem(key, "1");
        } catch {}
        const t0 = performance.now();
        const step = (now: number) => {
          const t = Math.min(1, (now - t0) / 900);
          setP(1 - Math.pow(1 - t, 4));
          if (t < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [final, key]);

  return <span ref={span}>{countText(final, p)}</span>;
}
