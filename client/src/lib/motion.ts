"use client";

// Motion tokens and switches (handoff v9 §2). Components animate with the `motion` package;
// MotionProvider turns transforms off when Settings › Accessibility or the device asks for less motion.

import { useSyncExternalStore } from "react";

/** Base duration, in seconds as `motion` takes it. */
export const BASE = 0.2;
/** Overshooting spring curve, cubic-bezier(.34,1.56,.64,1). */
export const SPRING = [0.34, 1.56, 0.64, 1] as const;
/** Ease-out curve, cubic-bezier(.22,1,.36,1). */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

// html[data-motion] is set before first paint by A11Y_INIT_SCRIPT and again by applyA11y.
const subscribe = (onChange: () => void) => {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
  return () => watch.disconnect();
};

/** True when animations should keep to fades: the device asks for it, or Settings does. */
export const useReducedMotion = () =>
  useSyncExternalStore(
    subscribe,
    () => document.documentElement.dataset.motion === "reduce",
    () => false,
  );

/**
 * True the first time a route is shown in this browser session (page entry, count-ups and chart
 * draw-ins run then; later visits get the softer route-switch motion). Read once per mount.
 */
export function firstVisit(route: string): boolean {
  const key = `sf-seen:${route}`;
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, "1");
  } catch {}
  return true;
}
