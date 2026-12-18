// The current policy versions and the latest change summary. Used by
// the legal pages, the Dashboard notice (appNotices.mjs) and the policy email the hourly job sends
// (copied to server/supabase/functions/_shared/budget by sync-shared.mjs).

/** Effective date of the latest policy update. Used for acceptance and notifications. */
export const POLICY_VERSION = "2026-12-18";

/** The Terms were last updated before the forecast privacy disclosure. */
export const TERMS_VERSION = "2026-12-16";

/** What changed, in a few short lines (the notice and the email list these). */
export const POLICY_POINTS = [
  "We store category limits you set for a single pay cycle and suggestions you dismiss",
  "We save a dismissed limit suggestion’s score so it can return if it becomes more useful",
  "These choices are included when you download your data as JSON",
];

/**
 * Use the recorded version first. For accounts without one, fall back to the date they last
 * accepted or signed up. Dates are YYYY-MM-DD.
 * @param {{ policyVersion?: string | null, acceptedOn?: string | null }} s
 */
export const needsPolicyNotice = ({ policyVersion, acceptedOn }, policy = POLICY_VERSION) =>
  (policyVersion ?? acceptedOn ?? "") < policy;
