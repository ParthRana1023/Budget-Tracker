"use client";

import { MotionConfig } from "motion/react";
import { useEffect, useLayoutEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { reducedMotion } from "@/lib/a11y";
import {
  BASE,
  EASE_OUT,
  depthOf,
  installCharts,
  installGestures,
  slideIn,
  slideOut,
  takeSlide,
  useReducedMotion,
} from "@/lib/motion";

/**
 * With reduced motion on, `motion` drops transform and layout animations and keeps fades (v9 §2).
 * Also installs press, hover lift, invalid-input shake and chart draw-in for the whole app, and the
 * cross-page slide.
 */
export default function MotionProvider({ children }: { children: ReactNode }) {
  useEffect(installGestures, []);
  useEffect(installCharts, []);
  usePageSlide();
  return (
    <MotionConfig
      reducedMotion={useReducedMotion() ? "always" : "never"}
      transition={{ duration: BASE, ease: EASE_OUT }}
    >
      {children}
    </MotionConfig>
  );
}

/**
 * Cross-page slide (v9 §2). A link to a deeper or shallower page first slides the current sections
 * out, then navigates; the new page's sections slide in. Back/Forward can't wait for an exit, so they
 * only get the entrance. The shell (DashboardClient) takes its own slide in its page entry.
 */
function usePageSlide() {
  const path = usePathname();
  const router = useRouter();

  useLayoutEffect(() => {
    const dir = takeSlide();
    if (dir) slideIn(document.body, dir);
  }, [path]);

  useEffect(() => {
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const to = new URL(a.href, location.href);
      if (to.origin !== location.origin || to.pathname === location.pathname) return;
      const from = depthOf(location.pathname);
      const next = depthOf(to.pathname);
      if (from === next || reducedMotion()) return;
      e.preventDefault();
      void slideOut(document.body, next > from ? "forward" : "back").then(() =>
        router.push(to.pathname + to.search + to.hash),
      );
    };
    document.addEventListener("click", click, true);
    return () => document.removeEventListener("click", click, true);
  }, [router]);
}
