// Dashboard notices (design handoff v11, App Notices): at most one at a time, a policy update
// first, then what's new. Policy acceptance lives on user_settings (accept_policy); what's new
// remembers the last release seen in localStorage (sf-version-seen, a Preferences key).

import { RELEASES } from "./changelog.mjs";

/** Date the current Terms and Privacy policy apply from. Change it when either changes. */
export const POLICY_VERSION = "2026-12-13";
export const VERSION_SEEN_KEY = "sf-version-seen";

/**
 * Which notice to show: "policy", "news" or null. Dates are YYYY-MM-DD, compared as strings.
 * - policy: shown until the account accepts POLICY_VERSION. Accepting means accept_policy with that
 *   version, or creating the account on or after the day it applies (`acceptedOn`, local date).
 * - news: the newest release not yet seen, only where it can be remembered (Preferences allowed)
 *   and only for accounts made before it came out (a new account has nothing to catch up on).
 * @param {{ policyVersion?: string | null, acceptedOn?: string | null, seenRelease?: string | null,
 *   prefs: boolean, policy?: string, latest?: { id: string, date: string } }} s
 * @returns {"policy" | "news" | null}
 */
export function pickNotice({
  policyVersion,
  acceptedOn,
  seenRelease,
  prefs,
  policy = POLICY_VERSION,
  latest = RELEASES[0],
}) {
  const accepted = (policyVersion ?? "") >= policy || (acceptedOn ?? "") >= policy;
  if (!accepted) return "policy";
  if (!prefs || !latest || seenRelease === latest.id) return null;
  if (acceptedOn && acceptedOn >= latest.date) return null;
  return "news";
}

/** "13 Dec" from "2026-12-13". @param {string} iso */
export const shortDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** "13 December 2026" from "2026-12-13". @param {string} iso */
export const longDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
