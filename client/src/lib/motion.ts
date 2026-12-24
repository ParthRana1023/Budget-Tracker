"use client";

// Motion tokens and switches (handoff v9 §2). Components animate with the `motion` package;
// MotionProvider turns transforms off when Settings › Accessibility or the device asks for less motion.

import { useEffect, useRef, useSyncExternalStore } from "react";
import { reducedMotion } from "@/lib/a11y";

const noSubscribe = () => () => {};
/**
 * True while a component renders for hydration, i.e. its markup came from the server and is
 * already on screen (a full page load, such as opening the installed app); false for client
 * renders. Keep the first value in a ref: entrances skip content that was painted before the app's
 * JavaScript ran, instead of hiding it to fade it back in.
 */
export const useFromServer = () =>
  useSyncExternalStore(
    noSubscribe,
    () => false,
    () => true,
  );

/** Menus (v9 §2): drop in from the top-right corner (260ms spring); close toward it (220ms, accelerating). */
export const MENU = {
  initial: { opacity: 0, y: -8, scale: 0.95 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.26, ease: [0.34, 1.56, 0.64, 1] } },
  exit: { opacity: 0, y: -6, scale: 0.92, transition: { duration: 0.22, ease: [0.4, 0, 1, 1] } },
  style: { transformOrigin: "top right" },
} as const;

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

const bezier = (c: readonly number[]) => `cubic-bezier(${c.join(",")})`;
/** The spring and ease-out curves as CSS easing strings. */
export const spring = bezier(SPRING);
export const easeOut = bezier(EASE_OUT);
const onScreen = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
};
const outermost = (els: Element[]) => els.filter((e) => !els.some((o) => o !== e && o.contains(e)));
/** The blocks a page animates: the outermost <section> and .bg-tile elements, outside the header and dialogs. */
const blocksOn = (root: ParentNode) =>
  outermost([...root.querySelectorAll("section, .bg-tile")].filter((e) => !e.closest('header, [role="dialog"]')))
    .filter(onScreen)
    .slice(0, 16);

/**
 * How deep a page sits, for the cross-page slide (v9 §2): Landing and Onboarding 0, Log in and
 * Sign up 1, the other auth pages 2; app pages 1, Settings 2, Account 3 (Settings → Account is forward).
 */
export function depthOf(path: string): number {
  if (path === "/" || path.startsWith("/onboarding")) return 0;
  if (/^\/(forgot-password|reset-password|verify)/.test(path)) return 2;
  if (path.startsWith("/settings/account")) return 3;
  if (path.startsWith("/settings")) return 2;
  return 1;
}
type Slide = "forward" | "back";
let lastPath: string | null = null;
let leaving: Animation[] = [];

/** Which way the page moved since the last call (deeper is forward), and remember where it is now. */
export function takeSlide(): Slide | null {
  const from = lastPath;
  lastPath = location.pathname;
  leaving.forEach((a) => a.cancel());
  leaving = [];
  if (from === null) return null;
  const a = depthOf(from);
  const b = depthOf(lastPath);
  return b > a ? "forward" : b < a ? "back" : null;
}

/** The new page's sections slide in from the right going deeper, from the left going back (460ms spring, 40ms apart). */
export function slideIn(root: ParentNode, dir: Slide) {
  const reduce = reducedMotion();
  const x = dir === "forward" ? "36px" : "-36px";
  blocksOn(root).forEach((el, i) =>
    el.animate(
      reduce ? { opacity: [0, 1] } : { opacity: [0, 1], transform: [`translateX(${x}) scale(.985)`, "none"] },
      { duration: 460, easing: spring, delay: i * 40, fill: "backwards" },
    ),
  );
}

/** The current page's sections slide out to the left going deeper (to the right going back), 180ms ease-in. */
export function slideOut(root: ParentNode, dir: Slide): Promise<void> {
  if (reducedMotion()) return Promise.resolve();
  const x = dir === "forward" ? "-28px" : "28px";
  leaving = blocksOn(root).map((el) =>
    el.animate(
      { opacity: [1, 0], transform: ["none", `translateX(${x}) scale(.985)`] },
      {
        duration: 180,
        easing: "ease-in",
        fill: "forwards",
      },
    ),
  );
  return new Promise((done) => setTimeout(done, 180));
}

/**
 * Page entry (v9 §2). Arriving from a deeper or shallower page: the cross-page slide. Otherwise, on
 * the first visit the header drops in and on-screen sections rise in a 55ms stagger (max 16); later
 * visits rise softly (14px at .99, 400ms spring, 35ms apart) and the header stays put.
 */
export function enterPage(root: HTMLElement, first: boolean) {
  const dir = takeSlide();
  if (dir) return slideIn(root, dir);
  const reduce = reducedMotion();
  const fade = { opacity: [0, 1] };
  if (first)
    root.querySelector("header")?.animate(reduce ? fade : { ...fade, transform: ["translateY(-10px)", "none"] }, {
      duration: 400,
      easing: easeOut,
      fill: "backwards",
    });
  blocksOn(root).forEach((el, i) =>
    el.animate(
      reduce
        ? fade
        : { ...fade, transform: [first ? "translateY(22px) scale(.97)" : "translateY(14px) scale(.99)", "none"] },
      first
        ? { duration: 520, easing: spring, delay: 60 + i * 55, fill: "backwards" }
        : { duration: 400, easing: spring, delay: i * 35, fill: "backwards" },
    ),
  );
}

const clear = (fill: string) => fill === "none" || fill === "transparent" || /,\s*0\)$/.test(fill);
const ownSize = (css: CSSStyleDeclaration) =>
  /\b(all|width|height)\b/.test(css.transitionProperty) && css.transitionDuration !== "0s";
// A bar is a narrow rect; a wide one (a shaded region, a background band) sweeps in with the lines.
const wide = (r: Element) =>
  r.getBoundingClientRect().width > (r as SVGElement).ownerSVGElement!.getBoundingClientRect().width * 0.2;
const shows = (css: CSSStyleDeclaration) => !clear(css.fill) && css.fillOpacity !== "0" && css.opacity !== "0";
const bars = (svg: Element) =>
  [...svg.querySelectorAll<SVGRectElement>("rect")].filter((r) => {
    const css = getComputedStyle(r);
    return shows(css) && !ownSize(css) && !wide(r) && r.getBBox().height >= 3;
  });
/** Lines and areas: paths, polylines, polygons, lines and wide rects that show a stroke or a fill (not hit-zones). */
const traces = (svg: Element) =>
  [...svg.querySelectorAll<SVGGraphicsElement>("path, polyline, polygon, line, rect")].filter((el) => {
    const css = getComputedStyle(el);
    if (el.tagName === "rect") return shows(css) && wide(el);
    return css.opacity !== "0" && (css.stroke !== "none" || shows(css));
  });

/** How long the left-to-right sweep takes across a whole chart. */
const SWEEP = 1000;
// Negative insets keep stroke edges and joins from being cut while the clip moves.
const HIDDEN = "inset(-20px 100% -20px -20px)";
const SHOWN = "inset(-20px -20px -20px -20px)";
const span = (el: Element, box: DOMRect) => {
  const r = el.getBoundingClientRect();
  const at = (x: number) => Math.min(1, Math.max(0, (x - box.left) / box.width));
  return [at(r.left), at(r.right)] as const;
};

/**
 * Reveals a line or area left to right, in step with one sweep across the chart: it starts when the
 * sweep reaches its left edge and ends at its right edge. So the actual line finishes at today and
 * the projection then grows on towards payday. A clip, not a dash offset, so dashed lines and
 * non-scaling strokes on stretched charts reveal correctly too.
 */
const wipe = (el: Element, box: DOMRect, opts: KeyframeAnimationOptions = {}) => {
  const [from, to] = span(el, box);
  return el.animate(
    { clipPath: [HIDDEN, SHOWN] },
    { duration: Math.max(1, (to - from) * SWEEP), delay: from * SWEEP, easing: "linear", ...opts },
  );
};

/**
 * Chart draw-in (v9 §2). Lines and areas grow left to right in one sweep across the chart, points pop
 * as the sweep reaches them, and bars grow up from the baseline. Returns paused animations.
 */
function drawIn(svg: SVGSVGElement): Animation[] {
  const box = svg.getBoundingClientRect();
  // Icons are small; charts are at least 80px wide (most are aria-hidden inside a role="img").
  if (box.width < 80) return [];
  const back = { fill: "backwards" as const };
  const out = traces(svg).map((el) => wipe(el, box, back));
  svg.querySelectorAll<SVGCircleElement>("circle").forEach((el) => {
    const [from, to] = span(el, box);
    Object.assign(el.style, { transformBox: "fill-box", transformOrigin: "center" });
    out.push(
      el.animate(
        { transform: ["scale(0)", "none"] },
        { ...back, duration: 480, easing: spring, delay: ((from + to) / 2) * SWEEP },
      ),
    );
  });
  bars(svg).forEach((el, i) => {
    Object.assign(el.style, { transformBox: "fill-box", transformOrigin: "bottom" });
    out.push(
      el.animate({ transform: ["scaleY(0)", "none"] }, { ...back, duration: 640, easing: spring, delay: i * 22 }),
    );
  });
  return out;
}

/**
 * Charts (v9 §2), for the whole app: each chart holds its start frame until 35% of it is on screen,
 * then draws in once, including charts that mount later (tab switches, range changes). Afterwards a
 * changed bar morphs from its old size and a changed line redraws left to right. Changes that come
 * faster than every 120ms (a slider drag, a tween) apply without animation. HTML line bars marked
 * data-grow fill from empty, left to right, when their card comes into view.
 */
export function installCharts(): () => void {
  const known = new WeakSet<SVGSVGElement>();
  const played = new WeakSet<Element>();
  const grown = new WeakSet<Element>();
  const pending = new WeakMap<Element, Animation[]>();
  // Start frames still waiting to play. Uninstalling cancels them, or one would hold its bar or line
  // hidden for good (React Strict Mode installs twice in development).
  const held = new Set<Animation>();
  const changedAt = new WeakMap<Element, number>();
  const view = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        pending.get(e.target)?.forEach((a) => {
          held.delete(a);
          a.play();
        });
        played.add(e.target);
        view.unobserve(e.target);
      }
    },
    { threshold: 0.35 },
  );
  // A chart often mounts before its box has a size: wait for one, then set it up.
  const sized = new ResizeObserver((entries) => {
    for (const e of entries)
      if (e.contentRect.width > 0) {
        sized.unobserve(e.target);
        setUp(e.target as SVGSVGElement);
      }
  });
  const setUp = (svg: SVGSVGElement) => {
    if (known.has(svg) || svg.closest("header, nav, [inert]")) return;
    if (svg.getBoundingClientRect().width === 0) return sized.observe(svg);
    known.add(svg);
    if (reducedMotion()) return played.add(svg);
    const anims = drawIn(svg);
    if (!anims.length) return played.add(svg);
    anims.forEach((a) => {
      a.pause();
      held.add(a);
    });
    pending.set(svg, anims);
    view.observe(svg);
  };
  // HTML line bars (data-grow) fill from empty, left to right and one after another like the Safe to
  // spend bar, once their card (closest section) is in view. Bars added after that just show.
  // data-grow="up" bars grow from the bottom instead: a stacked column's segments rise together as one
  // column. data-grow="stack" grows each segment after the one below finishes. Columns start left to right.
  // The first starts after 300ms, as on Safe to
  // spend, so a bar at the top of a page grows once the page has risen in.
  const stacked = (b: HTMLElement) => b.dataset.grow === "stack";
  const size = (b: HTMLElement) => {
    if (b.dataset.grow === "drop") return "bottom";
    return b.dataset.grow === "up" || b.dataset.grow === "liquid" || stacked(b) ? "height" : "width";
  };
  const grow = (bar: HTMLElement) => {
    if (grown.has(bar) || !bar.style[size(bar)] || reducedMotion()) return;
    const group = bar.closest("[data-grow-group], section") ?? bar.parentElement!;
    if (played.has(group)) return grown.add(bar);
    const bars = [...group.querySelectorAll<HTMLElement>("[data-grow]")].filter(
      (b) => !grown.has(b) && b.style[size(b)] && (!stacked(b) || parseFloat(b.style.height) > 0),
    );
    if (!bars.length) return;
    const stackedBars = new Map<HTMLElement, number>();
    const segmentsPerColumn = new Map<HTMLElement | null, number>();
    for (const b of [...bars].reverse()) {
      if (!stacked(b)) continue;
      const index = segmentsPerColumn.get(b.parentElement) ?? 0;
      stackedBars.set(b, index);
      segmentsPerColumn.set(b.parentElement, index + 1);
    }
    const cols = new Map<Element | null, number>();
    const anims = bars.flatMap((b, i) => {
      grown.add(b);
      const prop = size(b);
      if (!cols.has(b.parentElement)) cols.set(b.parentElement, cols.size);
      const liquid = b.dataset.grow === "liquid";
      const drop = b.dataset.grow === "drop";
      const at = prop === "width" ? i : cols.get(b.parentElement)!;
      const duration = stacked(b) ? 220 : liquid ? 1500 : drop ? 1050 : 800;
      const delay = (liquid ? 90 : 300) + Math.min(at, 8) * (liquid ? 25 : 80) + (stackedBars.get(b) ?? 0) * duration;
      const animations: Animation[] = [];
      const add = (
        element: Element | null | undefined,
        frames: Keyframe[] | PropertyIndexedKeyframes,
        easing = "linear",
      ) => {
        if (!element) return;
        const animation = element.animate(frames, { duration, easing, delay, fill: "backwards" });
        animation.pause();
        held.add(animation);
        animations.push(animation);
      };
      if (drop) {
        const height = b.parentElement?.clientHeight ?? 220;
        const fall = Math.max(28, height * (1 - parseFloat(b.style.bottom) / 100) - 28);
        // Raise the center as it rotates so alternating ends touch the reference level.
        const pose = (x: number, angle: number, clearance = 0) => {
          const lift = Math.round((b.offsetWidth / 2) * Math.sin((Math.abs(angle) * Math.PI) / 180));
          return `translate(${x}px, ${-(lift + clearance)}px) rotate(${angle}deg)`;
        };
        add(b, [
          { transform: pose(-9, -17, fall), opacity: 0, easing: "ease-in" },
          { transform: pose(-8, -17, fall * 0.85), opacity: 1, offset: 0.12, easing: "ease-in" },
          { transform: pose(-5, -12), opacity: 1, offset: 0.42, easing: "ease-out" },
          { transform: pose(0, 0, 14), offset: 0.53, easing: "ease-in" },
          { transform: pose(5, 9), offset: 0.64, easing: "ease-out" },
          { transform: pose(0, 0, 6), offset: 0.7, easing: "ease-in" },
          { transform: pose(-3, -5), offset: 0.77 },
          { transform: pose(2, 3), offset: 0.86 },
          { transform: pose(-1, -1), offset: 0.94 },
          { transform: pose(0, 0), opacity: 1 },
        ]);
      } else if (liquid) {
        const level = b.style.height;
        const wave = Math.min(6, b.offsetHeight * 0.2);
        const surface = (left: number, right: number) => `polygon(0 ${left}px, 100% ${right}px, 100% 100%, 0 100%)`;
        const flat = surface(0, 0);
        const slosh = (amplitude: number, leftHigh: boolean, offset: number) => ({
          height: `calc(${level} + ${amplitude}px)`,
          clipPath: leftHigh ? surface(0, 2 * amplitude) : surface(2 * amplitude, 0),
          offset,
        });
        add(b, [
          { height: "0%", clipPath: flat },
          { height: level, clipPath: flat, offset: 0.58 },
          slosh(wave, true, 0.66),
          slosh(wave * 0.65, false, 0.76),
          slosh(wave * 0.3, true, 0.86),
          slosh(wave * 0.12, false, 0.94),
          { height: level, clipPath: flat },
        ]);
        add(b.parentElement?.querySelector("[data-water-inlet]"), [
          { transform: "translateY(0) scale(.4)", opacity: 0 },
          { transform: "translateY(-3px) scale(1)", opacity: 0.65, offset: 0.06 },
          { transform: "translateY(-12px) scale(.65)", opacity: 0, offset: 0.24 },
          { transform: "translateY(0) scale(.4)", opacity: 0, offset: 0.27 },
          { transform: "translateY(-4px) scale(1)", opacity: 0.55, offset: 0.35 },
          { transform: "translateY(-16px) scale(.5)", opacity: 0, offset: 0.58 },
          { transform: "translateY(-16px) scale(.5)", opacity: 0 },
        ]);
        add(b.querySelector("[data-water-surface] > span"), { transform: ["translateX(-24px)", "translateX(0)"] });
      } else add(b, { [prop]: ["0px", b.style[prop]] }, easeOut);
      return animations;
    });
    pending.set(group, [...(pending.get(group) ?? []), ...anims]);
    view.observe(group);
  };
  const scan = (n: Node) => {
    if (n instanceof SVGSVGElement) setUp(n);
    else if (n instanceof Element) {
      n.querySelectorAll("svg").forEach(setUp);
      if (n instanceof HTMLElement && n.matches("[data-grow]")) grow(n);
      n.querySelectorAll<HTMLElement>("[data-grow]").forEach(grow);
    }
  };
  const morph = (el: Element, attr: string, was: string | null) => {
    const svg = (el as SVGElement).ownerSVGElement;
    if (!svg || !played.has(svg) || reducedMotion()) return;
    const now = performance.now();
    const quick = now - (changedAt.get(el) ?? -Infinity) < 120;
    changedAt.set(el, now);
    if ((attr === "d" || attr === "points") && traces(svg).includes(el as SVGGraphicsElement)) {
      // Lines are decided per chart below, quick ones included, so a rescale can't pass for a change.
      redraw.set(svg, [...(redraw.get(svg) ?? []), [el, quick]]);
      return;
    }
    if (quick) return;
    if (el.tagName === "rect" && (attr === "height" || attr === "width")) {
      const from = Number(was);
      const to = Number(el.getAttribute(attr));
      if (!from || !to || from === to) return;
      Object.assign((el as SVGElement).style, {
        transformBox: "fill-box",
        transformOrigin: attr === "height" ? "bottom" : "left",
      });
      const s = attr === "height" ? `scaleY(${from / to})` : `scaleX(${from / to})`;
      el.animate({ transform: [s, "none"] }, { duration: 560, easing: spring });
    }
  };
  let redraw = new Map<SVGSVGElement, Array<[Element, boolean]>>();
  const watch = new MutationObserver((changes) => {
    redraw = new Map();
    for (const c of changes) {
      if (c.type === "attributes") morph(c.target as Element, c.attributeName!, c.oldValue);
      else c.addedNodes.forEach(scan);
    }
    // Changed lines redraw left to right across their own extent. When several change at once, only
    // those starting furthest right do: the rest moved because the axis rescaled (a projection that
    // runs short deepens the chart), so the actual line stays put while the projection regrows. A
    // quick change (mid-drag) still counts towards furthest right but doesn't animate.
    redraw.forEach((els, svg) => {
      const box = svg.getBoundingClientRect();
      const from = els.map(([el]) => span(el, box)[0]);
      const last = Math.max(...from);
      els.forEach(([el, quick], i) => {
        if (!quick && from[i] >= last - 0.01)
          el.animate({ clipPath: [HIDDEN, SHOWN] }, { duration: SWEEP, easing: easeOut });
      });
    });
  });
  scan(document.body);
  watch.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ["d", "points", "height", "width"],
  });
  return () => {
    watch.disconnect();
    view.disconnect();
    sized.disconnect();
    held.forEach((a) => a.cancel());
  };
}

/** 22% lime over nothing, as a literal colour WAAPI can interpolate. */
const limeTint = () =>
  `color-mix(in srgb, ${getComputedStyle(document.documentElement).getPropertyValue("--lime").trim()} 22%, transparent)`;

/**
 * New list items (v9 §2): an item whose id wasn't in the list before rises in where it lands
 * (14px at .97, 400ms spring) with a lime tint that fades to its own background over 1400ms.
 * Max 3 at once; no tint inside dialogs; never on absolutely positioned overlays. Items carry
 * the id in `attr`; the first render only records what's there.
 */
export function useNewRows(attr: string, ids: string[]) {
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (seen.current) {
      const reduce = reducedMotion();
      ids
        .filter((id) => !seen.current!.has(id))
        .flatMap((id) => [...document.querySelectorAll<HTMLElement>(`[${attr}="${CSS.escape(id)}"]`)])
        .filter((el) => !/^(absolute|fixed)$/.test(getComputedStyle(el).position))
        .slice(0, 3)
        .forEach((el) => {
          el.animate(
            reduce ? { opacity: [0, 1] } : { opacity: [0, 1], transform: ["translateY(14px) scale(.97)", "none"] },
            { duration: 400, easing: spring, fill: "backwards" },
          );
          if (!el.closest('[role="dialog"]'))
            el.animate(
              { backgroundColor: [limeTint(), getComputedStyle(el).backgroundColor] },
              { duration: 1400, easing: "ease-out" },
            );
        });
    }
    seen.current = new Set(ids);
  }, [attr, ids]);
}

const PRESSABLE = 'button, a[href], [role="button"], [role="tab"], [role="switch"], [role="radio"], [role="menuitem"]';

let lastBurst = 0;
/**
 * Celebration (v9 §2, goal reached / settle up): ~140 pieces in lime, ink, warn, blue and pink burst
 * up from a point (default: centre, a third down), fall with gravity and fade out over 1.8s. One
 * burst at a time; none with reduced motion.
 */
export function confetti(x = innerWidth / 2, y = innerHeight / 3) {
  if (reducedMotion() || performance.now() - lastBurst < 1500) return;
  lastBurst = performance.now();
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const colors = [v("--lime", "#c8f25a"), v("--ink", "#fff"), v("--warn", "#f5a524"), "#7cc4ff", "#ff7aa8"];
  const canvas = document.createElement("canvas");
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.setAttribute("aria-hidden", "true");
  canvas.dataset.confetti = "";
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:9999";
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  document.body.appendChild(canvas);
  const g = canvas.getContext("2d");
  if (!g) return canvas.remove();
  g.scale(dpr, dpr);
  const pieces = Array.from({ length: 140 }, (_, i) => {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 0.9,
      s = 6 + Math.random() * 11;
    return {
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      r: Math.random() * 6,
      vr: (Math.random() - 0.5) * 0.4,
      w: 5 + Math.random() * 5,
      h: 8 + Math.random() * 6,
      c: colors[i % colors.length],
    };
  });
  const start = performance.now();
  const frame = () => {
    const t = performance.now() - start;
    g.clearRect(0, 0, innerWidth, innerHeight);
    g.globalAlpha = Math.max(0, 1 - t / 1800);
    for (const p of pieces) {
      p.vy += 0.32;
      p.vx *= 0.985;
      p.x += p.vx;
      p.y += p.vy;
      p.r += p.vr;
      g.save();
      g.translate(p.x, p.y);
      g.rotate(p.r);
      g.fillStyle = p.c;
      g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)));
      g.restore();
    }
    if (t < 1800) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

/** Expense logged (v9 §2): a quick 1 → 1.12 → .96 → 1 bounce over 560ms, on top of any transform. */
export function bounce(els: Iterable<Element>) {
  if (reducedMotion()) return;
  for (const el of els) {
    if (!el.getClientRects().length) continue; // not shown (e.g. the phone Add button on wide screens)
    el.animate(
      [
        { transform: "scale(1)" },
        { transform: "scale(1.12)", offset: 0.35 },
        { transform: "scale(.96)", offset: 0.7 },
        { transform: "scale(1)" },
      ],
      { duration: 560, easing: "ease-out", composite: "add" },
    );
  }
}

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
    // Elements with their own CSS hover lift (hover:-translate-y-*) keep just that one.
    if (!el || lifted.has(el) || el.matches(":disabled, [aria-disabled='true'], [class*='hover:-translate-y']")) return;
    const r = el.getBoundingClientRect();
    if (r.height > 420) return;
    // Everything clickable lifts on hover, by its size: rows and cards 3px, buttons 2px, small chips 1px.
    const by = r.height >= 56 ? 3 : r.height >= 32 ? 2 : 1;
    lifted.set(
      el,
      el.animate({ translate: ["0 0", `0 -${by}px`] }, { duration: 220, easing: spring, fill: "forwards" }),
    );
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
