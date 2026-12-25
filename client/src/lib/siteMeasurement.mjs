import { CONSENT_EVENT } from "./consent.mjs";

export const MEASURED_PAGE_PATHS = ["/", "/about", "/faq", "/whats-new"];
const choiceKey = "sf-site-measurement";
const maxChoiceAge = 24 * 60 * 60 * 1000;

/** @param {string | null} choice */
function measurementOptInTime(choice) {
  const stamp = /^v1\.(\d{13})$/.exec(choice ?? "");
  const time = Number(stamp?.[1]);
  const now = Date.now();
  return time <= now && now - time < maxChoiceAge ? time : null;
}

export function readMeasurementChoice() {
  try {
    return window.sessionStorage.getItem(choiceKey);
  } catch {
    return null;
  }
}

export const hasMeasurementOptIn = () => measurementOptInTime(readMeasurementChoice()) !== null;

/** @param {Navigator & {globalPrivacyControl?: boolean}} browser */
export function browserRejectsMeasurement(browser) {
  return browser.globalPrivacyControl === true || browser.doNotTrack === "1";
}

/** @param {string} cookies */
export function hasMeasurementAuthCookie(cookies) {
  return /(?:^|;\s*)sb-[^;=]+-auth-token(?:[.\w-]*)=/.test(cookies);
}

/** @param {boolean} enabled */
export function setMeasurementChoice(enabled) {
  try {
    if (enabled) window.sessionStorage.setItem(choiceKey, `v1.${Date.now()}`);
    else window.sessionStorage.removeItem(choiceKey);
  } catch {
    // No storage access means no usable opt-in.
  }
  window.dispatchEvent(new Event(CONSENT_EVENT));
}

/** @param {string} value @param {string} origin @param {string[]} paths */
function plainPage(value, origin, paths) {
  let url;
  try {
    url = new URL(value, origin);
  } catch {
    return null;
  }
  if (!url || url.origin !== origin || !paths.includes(url.pathname)) return null;
  const canonical = `${origin}${url.pathname}`;
  return url.href === canonical ? canonical : null;
}

/**
 * Measure fresh public documents opened after consent. An SDK may remain loaded during client-side
 * navigation, so apply the same gate before every send, including after withdrawal.
 * @param {{url: string, origin: string, from: string, navigation: string, startedAt: number,
 * choice: string | null, cookies: string, blocked: boolean}} context
 */
export function eligibleMeasurementPage(context) {
  const { url, origin, from, navigation, startedAt, choice, cookies, blocked } = context;
  const optIn = measurementOptInTime(choice);
  if (blocked || optIn === null || !(optIn <= startedAt)) return null;
  if (hasMeasurementAuthCookie(cookies)) return null;
  const page = plainPage(url, origin, MEASURED_PAGE_PATHS);
  if (!page || navigation !== page) return null;
  if (from && !plainPage(from, origin, [...MEASURED_PAGE_PATHS, "/cookies"])) return null;
  return page;
}

/** @param {string} eventUrl @param {string} page */
export function matchesMeasurementPage(eventUrl, page) {
  return plainPage(eventUrl, new URL(page).origin, MEASURED_PAGE_PATHS) === page;
}
