"use client";

import { useLayoutEffect, useRef, useState, type HTMLAttributes } from "react";
import { clsx } from "clsx";
import { reducedMotion } from "@/lib/a11y";
import { easeOut, spring, useFromServer } from "@/lib/motion";

type RevealProps = HTMLAttributes<HTMLDivElement> & {
  /** Reveal right after mount (above-the-fold content) instead of on scroll. */
  immediate?: boolean;
  /** Landing marketing block (v9 §2): a bigger rise, and its children follow one after another. */
  landing?: boolean;
  /** Above the fold in the app shell, where the page entry (enterPage) already moves it: only switch
   * it on (its bars still fill), so a later visit doesn't rise twice. */
  byPage?: boolean;
};

/** Gently reveal blocks once they enter view. Related content follows with a short stagger. */
export default function Reveal({
  immediate = false,
  landing = false,
  byPage = false,
  className,
  ...rest
}: RevealProps) {
  const ref = useRef<HTMLDivElement>(null);
  const server = useFromServer();
  /** Hydrated from the server's HTML: it may already be on screen, so it doesn't start hidden. */
  const fromServer = useRef(server).current;
  const [on, setOn] = useState(false);
  const [wait, setWait] = useState(!fromServer);

  useLayoutEffect(() => {
    const el = ref.current;
    if (fromServer && el) {
      // Already painted on screen: switch it on in place rather than hide it to fade it in.
      const r = el.getBoundingClientRect();
      if (r.top < innerHeight && r.bottom > 0) {
        setOn(true);
        return;
      }
      setWait(true);
    }
    const show = () => {
      setWait(false);
      setOn(true);
      if (!el || byPage) return;
      const reduce = reducedMotion();
      const from = landing ? "translateY(24px)" : "translateY(14px)";
      el.animate(reduce ? { opacity: [0, 1] } : { opacity: [0, 1], transform: [from, "none"] }, {
        duration: reduce ? 180 : landing ? 500 : 400,
        easing: landing ? spring : easeOut,
      });
      if (landing && !reduce)
        [...el.children].forEach((child, i) =>
          child.animate(
            { opacity: [0.4, 1], transform: ["translateY(6px)", "none"] },
            { duration: 320, easing: easeOut, delay: Math.min(i * 34, 150), fill: "backwards" },
          ),
        );
    };
    if (immediate || byPage || !el || !("IntersectionObserver" in window)) {
      const frame = requestAnimationFrame(show);
      return () => cancelAnimationFrame(frame);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          show();
          io.disconnect();
        }
      },
      { threshold: 0.15, rootMargin: "0px 0px -6% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [immediate, landing, byPage, fromServer]);

  return <div ref={ref} className={clsx("rv", on && "rv-on", wait && "rv-wait", className)} {...rest} />;
}
