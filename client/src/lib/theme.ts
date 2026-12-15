import { setPref } from "@/lib/consent.mjs";

/** A user's choice; "system" follows the device's light/dark setting. */
export type Theme = "dark" | "light" | "system";
/** What is actually shown. */
export type ThemeMode = "dark" | "light";

export const THEME_KEY = "sf-theme-d";
/** Pre-redesign key, read once so existing preferences carry over. */
export const LEGACY_THEME_KEY = "savefirst-theme";
/** Fired on window when the shown theme changes from outside the toggle (e.g. the account's saved theme). */
export const THEME_EVENT = "sf-theme";

export const resolveTheme = (theme: Theme): ThemeMode =>
  theme === "system" ? (window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark") : theme;

/**
 * Applies a theme to <html>. Dark is the default; light is html[data-theme="light"]. With `fade`
 * (a switch the user made), the change cross-fades where the browser has View Transitions
 * (globals.css sets the fade); loading a saved theme is instant. Resolves once <html> shows it.
 */
// shortcut: "system" is resolved when applied, not live; listen to the media query if the Settings screen needs it.
export async function applyTheme(theme: Theme, fade = false) {
  const root = document.documentElement;
  const next = resolveTheme(theme);
  if (root.dataset.theme === next) return;
  const set = () => {
    root.dataset.theme = next;
  };
  if (!fade || document.visibilityState !== "visible" || !document.startViewTransition) return set();
  await document.startViewTransition(set).updateCallbackDone.catch(set);
}

/**
 * The account's saved theme (user_settings.theme) wins over this device's last choice:
 * apply it, remember it locally for a flash-free next load, and tell the toggle. `fade` when the
 * user just chose it.
 */
export function syncSavedTheme(saved: Theme | null | undefined, fade = false) {
  if (!saved) return;
  try {
    setPref(THEME_KEY, saved);
  } catch {
    // Storage blocked (private mode): the theme still applies for this visit.
  }
  void applyTheme(saved, fade).then(() => window.dispatchEvent(new Event(THEME_EVENT)));
}

/** Inline <head> script: runs before paint so the page never flashes the wrong theme. */
/**
 * iOS zooms into any field under 16px when it gets focus. maximum-scale=1 stops that, and iOS still
 * lets people pinch-zoom (it ignores maximum-scale for gestures). iOS only: Android honours it and
 * would lose pinch-zoom (WCAG 1.4.4), and Android doesn't zoom on focus anyway. Next adds a second
 * viewport tag on the client, so every one is patched, now and whenever <head> changes.
 */
export const IOS_NO_FOCUS_ZOOM_SCRIPT = `if(/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1)){var f=function(){document.querySelectorAll('meta[name="viewport"]').forEach(function(m){if(m.content.indexOf("maximum-scale")<0)m.content+=", maximum-scale=1"})};f();new MutationObserver(f).observe(document.head,{childList:true})}`;

export const THEME_INIT_SCRIPT = `try{var t=localStorage.getItem("${THEME_KEY}")||localStorage.getItem("${LEGACY_THEME_KEY}");if(t==="system")t=window.matchMedia&&matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";t=t==="light"?"light":"dark";document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme="dark"}`;
