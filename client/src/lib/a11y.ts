// Settings › Accessibility (handoff v4 §10): per-device choices in localStorage (sf-a11y), applied
// before first paint by A11Y_INIT_SCRIPT (app/layout.tsx) and straight away when changed. They set
// html[data-motion|data-contrast|data-links|data-focus] and zoom; app/globals.css does the rest.
// Essential storage: it's how the app stays usable, so it doesn't wait for the cookie choice.

export type A11y = {
  motion: "system" | "reduce" | "full";
  text: 100 | 112 | 125;
  contrast: boolean;
  links: boolean;
  focus: boolean;
};
export const A11Y_KEY = "sf-a11y";
export const A11Y_DEFAULT: A11y = { motion: "system", text: 100, contrast: false, links: false, focus: false };

declare global {
  interface Window {
    /** True when animations should be skipped: the device asks for it, or Settings › Accessibility does. */
    sfReducedMotion?: () => boolean;
  }
}

/** The handoff's a11y.js, as an inline script (like the theme script). Keep in step with applyA11y. */
export const A11Y_INIT_SCRIPT = `(function(){var a={};try{a=JSON.parse(localStorage.getItem("${A11Y_KEY}")||"{}")||{}}catch(e){}var h=document.documentElement,mq=window.matchMedia?matchMedia("(prefers-reduced-motion: reduce)"):null;var r=a.motion==="reduce"||(a.motion!=="full"&&!!(mq&&mq.matches));h.dataset.motion=r?"reduce":"full";if(a.contrast)h.dataset.contrast="more";else delete h.dataset.contrast;if(a.links)h.dataset.links="underline";else delete h.dataset.links;if(a.focus)h.dataset.focus="strong";else delete h.dataset.focus;h.style.zoom=a.text&&a.text!==100?String(a.text/100):"";window.sfReducedMotion=function(){return h.dataset.motion==="reduce"}})();`;

export const deviceReducesMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** What the init script does, for a change made in Settings. */
export function applyA11y(a: A11y) {
  const h = document.documentElement;
  h.dataset.motion = a.motion === "reduce" || (a.motion !== "full" && deviceReducesMotion()) ? "reduce" : "full";
  const flag = (key: "contrast" | "links" | "focus", on: boolean, value: string) => {
    if (on) h.dataset[key] = value;
    else delete h.dataset[key];
  };
  flag("contrast", a.contrast, "more");
  flag("links", a.links, "underline");
  flag("focus", a.focus, "strong");
  h.style.setProperty("zoom", a.text !== 100 ? String(a.text / 100) : "");
  window.sfReducedMotion = () => h.dataset.motion === "reduce";
}

export function readA11y(): A11y {
  try {
    return { ...A11Y_DEFAULT, ...JSON.parse(localStorage.getItem(A11Y_KEY) || "{}") };
  } catch {
    return A11Y_DEFAULT;
  }
}

export function saveA11y(a: A11y) {
  try {
    localStorage.setItem(A11Y_KEY, JSON.stringify(a));
  } catch {}
  applyA11y(a);
}

/** Pages use this instead of the raw media query (handoff v4 §10). */
export const reducedMotion = () =>
  typeof window !== "undefined" && (window.sfReducedMotion?.() ?? deviceReducesMotion());
