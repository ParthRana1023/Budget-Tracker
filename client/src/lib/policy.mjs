// The current Terms and Privacy policy (v11): the date they apply from and what changed. Used by
// the legal pages, the Dashboard notice (appNotices.mjs) and the policy email the hourly job sends
// (copied to server/supabase/functions/_shared/budget by sync-shared.mjs).

/** Date the current Terms and Privacy policy apply from. Change it when either changes. */
export const POLICY_VERSION = "2026-12-13";

/** What changed, in a few short lines (the notice and the email list these). */
export const POLICY_POINTS = [
  "What we keep from bank messages, and for how long",
  "Each company we share data with, by name",
  "Your rights under India’s data protection law",
];

/**
 * Whether an account still has to be told about POLICY_VERSION: it hasn't accepted it, and wasn't
 * made on or after the day it applies. Dates are YYYY-MM-DD; `acceptedOn` is when it last accepted.
 * @param {{ policyVersion?: string | null, acceptedOn?: string | null }} s
 */
export const needsPolicyNotice = ({ policyVersion, acceptedOn }, policy = POLICY_VERSION) =>
  (policyVersion ?? "") < policy && (acceptedOn ?? "") < policy;
