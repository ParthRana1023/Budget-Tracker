"use client";

import { MotionConfig } from "motion/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { reducedMotion } from "@/lib/a11y";
import BudgetLoading from "../BudgetLoading";
import {
  BASE,
  EASE_OUT,
  depthOf,
  installCharts,
  installGestures,
  slideIn,
  takeSlide,
  useReducedMotion,
} from "@/lib/motion";

const PageNavigation = createContext<(destination: string | (() => void)) => void>(() => {});
const LOADER_DELAY_MS = 250;

export function usePageNavigation() {
  return useContext(PageNavigation);
}

/**
 * With reduced motion on, `motion` drops transform and layout animations and keeps fades (v9 §2).
 * Also installs press, hover lift, invalid-input shake and chart draw-in for the whole app, and the
 * cross-page slide.
 */
export default function MotionProvider({ children }: { children: ReactNode }) {
  useEffect(installGestures, []);
  useEffect(installCharts, []);
  const { navigate, fading, pending } = usePageSlide();
  const [loaderReady, setLoaderReady] = useState(false);
  useEffect(() => {
    if (!pending) {
      setLoaderReady(false);
      return;
    }
    const timer = window.setTimeout(() => setLoaderReady(true), LOADER_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [pending]);
  return (
    <MotionConfig
      reducedMotion={useReducedMotion() ? "always" : "never"}
      transition={{ duration: BASE, ease: EASE_OUT }}
    >
      <PageNavigation.Provider value={navigate}>
        <div
          data-route-content
          inert={fading || pending}
          className={`flex min-w-0 flex-1 flex-col ${fading ? "transition-opacity duration-[140ms]" : ""} ${fading || pending ? "opacity-0" : ""} ${pending ? "invisible" : ""}`}
        >
          {children}
        </div>
        {pending && loaderReady && (
          <div data-route-pending role="status" className="fixed inset-0 z-[100] grid place-items-center bg-bg">
            <BudgetLoading />
          </div>
        )}
      </PageNavigation.Provider>
    </MotionConfig>
  );
}

/**
 * Fade the outgoing page before a route or main tab changes and keep it hidden until the update commits.
 * Back/Forward and the Dashboard shell still manage their entrance animations.
 */
function usePageSlide() {
  const path = usePathname();
  const router = useRouter();
  const [fading, setFading] = useState(false);
  const [pending, startTransition] = useTransition();
  const timer = useRef<number | null>(null);

  const navigate = useCallback(
    (destination: string | (() => void)) => {
      if (timer.current !== null) return;
      const push = () => {
        timer.current = null;
        startTransition(() => {
          setFading(false);
          if (typeof destination === "string") router.push(destination);
          else destination();
        });
      };
      if (reducedMotion()) {
        push();
      } else {
        setFading(true);
        timer.current = window.setTimeout(push, 140);
      }
    },
    [router],
  );

  useLayoutEffect(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
      setFading(false);
    }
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
      if (from === next && !a.closest('nav[aria-label="Main"]')) return;
      e.preventDefault();
      navigate(to.pathname + to.search + to.hash);
    };
    document.addEventListener("click", click, true);
    return () => document.removeEventListener("click", click, true);
  }, [navigate]);
  return { navigate, fading, pending };
}
