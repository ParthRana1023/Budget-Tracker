// Cookies and storage choice (handoff v4 §4, plus Analytics as agreed in plans/v4-handoff-plan.md).
// Four groups: Essential (sign-in, this choice, accessibility; always on), Preferences (theme, layout
// and last-used choices), Offline copy (the service worker's cache) and Analytics (Vercel Analytics
// and Speed Insights). The choice lives on this device in a first-party cookie, so the server can
// read it too: sf_consent = v2.a<0|1>.p<0|1>.o<0|1>.<YYYY-MM-DD>. A v1 cookie (analytics only) keeps
// Preferences and Offline on. No choice yet: Preferences and Offline work, Analytics stays off, and
// the banner asks.

export const CONSENT_COOKIE = "sf_consent";
const MAX_AGE = 60 * 60 * 24 * 180; // 180 days, then ask again
/** Fired on window when the choice changes, so the page can react without a reload. */
export const CONSENT_EVENT = "sf-consent";

/** localStorage keys that are Preferences (cleared when Preferences is turned off). */
export const PREF_KEYS = [
  "sf-theme-d",
  "savefirst-theme",
  "sf-ledger-open",
  "sf-cyc-open",
  "sf-inv-nudge",
  "sf-split-last",
  "sf-notices-hidden",
  "sf-notes-off",
  "sf-last-method",
  "sf-visits",
  "sf-install-dismissed",
  "sf-installed",
  "sf-version-seen",
];
/** Per-user keys with this prefix are Preferences too ("Which card" remembers the last card). */
export const PREF_PREFIXES = ["sf-last-card:"];

/** @typedef {{ analytics: boolean, prefs: boolean, offline: boolean, date: string }} Consent */

/**
 * The saved choice in a cookie string (document.cookie, or a request's Cookie header), or null.
 * @param {string} cookies @returns {Consent | null}
 */
export function parseConsent(cookies) {
  const raw = cookies
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${CONSENT_COOKIE}=`));
  const v = raw?.slice(CONSENT_COOKIE.length + 1) ?? "";
  const v2 = /^v2\.a([01])\.p([01])\.o([01])\.(\d{4}-\d{2}-\d{2})$/.exec(v);
  if (v2) return { analytics: v2[1] === "1", prefs: v2[2] === "1", offline: v2[3] === "1", date: v2[4] };
  const v1 = /^v1\.a([01])\.(\d{4}-\d{2}-\d{2})$/.exec(v);
  return v1 ? { analytics: v1[1] === "1", prefs: true, offline: true, date: v1[2] } : null;
}

/** Analytics may load only after an explicit yes. @param {string} cookies */
export const analyticsAllowed = (cookies) => parseConsent(cookies)?.analytics === true;
/** Preferences may be stored unless the visitor said no. @param {string} cookies */
export const prefsAllowed = (cookies) => parseConsent(cookies)?.prefs !== false;
/** The offline copy (service worker) unless the visitor said no. @param {string} cookies */
export const offlineAllowed = (cookies) => parseConsent(cookies)?.offline !== false;

/**
 * The Set-Cookie / document.cookie string for a choice.
 * @param {{ analytics: boolean, prefs: boolean, offline: boolean }} c @param {string} today YYYY-MM-DD
 * @param {boolean} secure on https
 */
export const consentCookie = (c, today, secure) =>
  `${CONSENT_COOKIE}=v2.a${+c.analytics}.p${+c.prefs}.o${+c.offline}.${today}; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax${secure ? "; Secure" : ""}`;

/**
 * Save a choice (null forgets it, so the banner asks again) and tell the page. Turning analytics
 * off after it has loaded needs a reload to unload its scripts; the caller does that.
 * @param {{ analytics: boolean, prefs: boolean, offline: boolean } | null} c @param {string} today YYYY-MM-DD
 * @param {{ cookie: string }} [doc] @param {{ location: { protocol: string }, dispatchEvent: (e: Event) => unknown }} [win]
 */
export function saveConsent(c, today, doc = document, win = window) {
  const secure = win.location.protocol === "https:";
  doc.cookie =
    c === null
      ? `${CONSENT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure ? "; Secure" : ""}`
      : consentCookie(c, today, secure);
  win.dispatchEvent(new Event(CONSENT_EVENT));
}

/**
 * localStorage.setItem for a Preferences key: skipped when Preferences is off on this device.
 * @param {string} key @param {string} value
 */
export function setPref(key, value) {
  try {
    if (prefsAllowed(document.cookie)) localStorage.setItem(key, value);
  } catch {}
}

/**
 * Removes every Preferences key from a Storage (Preferences turned off).
 * @param {{ length: number, key: (i: number) => string | null, removeItem: (k: string) => void }} store
 */
export function clearPrefs(store) {
  const keys = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k && (PREF_KEYS.includes(k) || PREF_PREFIXES.some((p) => k.startsWith(p)))) keys.push(k);
  }
  keys.forEach((k) => store.removeItem(k));
}
