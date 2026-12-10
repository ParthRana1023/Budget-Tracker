"use client";

// Motion tokens and switches (handoff v9 §2). Components animate with the `motion` package;
// MotionProvider turns transforms off when Settings › Accessibility or the device asks for less motion.

import { createContext, useEffect, useRef, useSyncExternalStore } from "react";
import { reducedMotion } from "@/lib/a11y";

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

/** Whether the shell view on screen is on its first visit this session (count-ups run then). */
export const FirstVisit = createContext(true);

const bezier = (c: readonly number[]) => `cubic-bezier(${c.join(",")})`;
const spring = bezier(SPRING);
const easeOut = bezier(EASE_OUT);
const onScreen = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
};
const outermost = (els: Element[]) => els.filter((e) => !els.some((o) => o !== e && o.contains(e)));

/**
 * Page entry (v9 §2). First visit: the header drops in, on-screen sections rise in a 55ms stagger
 * (max 16) and charts draw. Later visits: sections rise 10px, 25ms apart; the header stays put.
 * Sections are the outermost <section> and .bg-tile blocks. Reduced motion keeps the fades.
 */
export function enterPage(root: HTMLElement, first: boolean) {
  const reduce = reducedMotion();
  const fade = { opacity: [0, 1] };
  if (first)
    root.querySelector("header")?.animate(reduce ? fade : { ...fade, transform: ["translateY(-10px)", "none"] }, {
      duration: 400,
      easing: easeOut,
      fill: "backwards",
    });
  const blocks = outermost([...root.querySelectorAll("section, .bg-tile")].filter((e) => !e.closest("header")))
    .filter(onScreen)
    .slice(0, 16);
  blocks.forEach((el, i) =>
    el.animate(
      reduce ? fade : { ...fade, transform: [first ? "translateY(22px) scale(.97)" : "translateY(10px)", "none"] },
      first
        ? { duration: 520, easing: spring, delay: 60 + i * 55, fill: "backwards" }
        : { duration: 320, easing: easeOut, delay: i * 25, fill: "backwards" },
    ),
  );
  if (first && !reduce) blocks.forEach((b) => b.querySelectorAll("svg").forEach(drawChart));
}

/** Chart draw-in (v9 §2): lines draw, areas fade, bars grow from the baseline, dots pop; dashes only fade. */
function drawChart(svg: SVGSVGElement) {
  if (svg.getAttribute("aria-hidden") === "true" || svg.getBoundingClientRect().width < 80) return;
  let line = 0;
  let bar = 0;
  svg.querySelectorAll<SVGGeometryElement>("path, polyline, polygon, line, rect, circle").forEach((el) => {
    const css = getComputedStyle(el);
    const fill = css.fill !== "none" && css.fillOpacity !== "0";
    const stroke = css.stroke !== "none";
    const at = { fill: "backwards" as const };
    if (el.tagName === "circle") {
      Object.assign(el.style, { transformBox: "fill-box", transformOrigin: "center" });
      el.animate({ transform: ["scale(0)", "none"] }, { ...at, duration: 500, easing: spring, delay: 300 + line * 50 });
    } else if (el.tagName === "rect" && fill) {
      Object.assign(el.style, { transformBox: "fill-box", transformOrigin: "bottom" });
      el.animate({ transform: ["scaleY(0)", "none"] }, { ...at, duration: 600, easing: spring, delay: bar++ * 22 });
    } else if (stroke && !fill && css.strokeDasharray !== "none")
      el.animate({ opacity: [0, 1] }, { ...at, duration: 700, delay: 350 });
    else if (stroke && !fill && el.getTotalLength) {
      const len = el.getTotalLength();
      el.animate(
        { strokeDasharray: [`${len}`, `${len}`], strokeDashoffset: [len, 0] },
        { ...at, duration: 950, easing: easeOut, delay: line++ * 50 },
      );
    } else if (fill && el.tagName !== "rect") el.animate({ opacity: [0, 1] }, { ...at, duration: 700, delay: 350 });
  });
}

/**
 * New list rows (v9 §2): rows whose id wasn't in the list before rise in, 35ms apart (max 12).
 * Rows carry the id in `attr`; the first render only records what's there.
 */
export function useNewRows(attr: string, ids: string[]) {
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (seen.current) {
      const reduce = reducedMotion();
      ids
        .filter((id) => !seen.current!.has(id))
        .flatMap((id) => [...document.querySelectorAll(`[${attr}="${CSS.escape(id)}"]`)])
        .slice(0, 12)
        .forEach((el, i) =>
          el.animate(
            reduce ? { opacity: [0, 1] } : { opacity: [0, 1], transform: ["translateY(12px) scale(.985)", "none"] },
            { duration: 340, easing: spring, delay: i * 35, fill: "backwards" },
          ),
        );
    }
    seen.current = new Set(ids);
  }, [attr, ids]);
}

const PRESSABLE = 'button, a[href], [role="button"], [role="tab"], [role="switch"], [role="radio"], [role="menuitem"]';

/**
 * Press, hover lift and invalid-input shake for the whole app (v9 §2). They use the `scale` and
 * `translate` properties, so they stack on any transform an element already has. Off with reduced motion.
 */
export function installGestures(): () => void {
  const lifted = new Map<Element, Animation>();
  const down = (e: PointerEvent) => {
    const el = (e.target as Element).closest<HTMLElement>(PRESSABLE);
    if (!el || reducedMotion() || el.matches(":disabled, [aria-disabled='true']")) return;
    const r = el.getBoundingClientRect();
    const to = r.width > 280 || r.height > 90 ? 0.985 : 0.94;
    const press = el.animate({ scale: [1, to] }, { duration: 90, easing: "ease-out", fill: "forwards" });
    const up = () => {
      el.animate({ scale: [to, 1.04, 1] }, { duration: 340, easing: "ease-out" });
      press.cancel();
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const over = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || reducedMotion()) return;
    const el = (e.target as Element).closest(PRESSABLE);
    if (!el || lifted.has(el) || el.closest('header, nav, [role="dialog"]')) return;
    const r = el.getBoundingClientRect();
    if (r.width < 140 || r.height < 56 || r.height > 420) return;
    lifted.set(el, el.animate({ translate: ["0 0", "0 -3px"] }, { duration: 220, easing: spring, fill: "forwards" }));
    const leave = () => {
      lifted.get(el)?.reverse();
      lifted.delete(el);
      el.removeEventListener("pointerleave", leave);
    };
    el.addEventListener("pointerleave", leave);
  };
  const shake = (el: Element) =>
    !reducedMotion() &&
    el.animate({ translate: ["0", "-7px 0", "6px 0", "-4px 0", "2px 0", "0"] }, { duration: 380, easing: "ease-out" });
  const watch = new MutationObserver((changes) => {
    for (const c of changes) {
      if (c.type === "attributes" && (c.target as Element).getAttribute("aria-invalid") === "true")
        shake(c.target as Element);
      for (const n of c.addedNodes)
        if (n instanceof Element && n.closest('[role="dialog"]'))
          (n.matches('[role="alert"]') ? [n] : [...n.querySelectorAll('[role="alert"]')]).forEach(shake);
    }
  });
  watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-invalid"] });
  document.addEventListener("pointerdown", down);
  document.addEventListener("pointerover", over);
  return () => {
    watch.disconnect();
    document.removeEventListener("pointerdown", down);
    document.removeEventListener("pointerover", over);
  };
}
