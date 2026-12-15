// Server-only Supabase access with the project's secret key, for what the app may not do as
// the user: writing sign-in history (log_sign_in) and the emails that go with it. Never import this from a
// client component; SUPABASE_SECRET_KEY has no NEXT_PUBLIC_ prefix, so it never reaches
// the browser bundle anyway.

import { createHash, randomBytes } from "node:crypto";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { errorFields, log } from "@/lib/log.mjs";
import { newSignInEmail, pausedEmail } from "@/lib/emails.mjs";
import { deviceName } from "@/lib/settings.mjs";
import { sendEmail } from "@/utils/email";

type Method = "password" | "google" | "code" | "link";

/** The service client, or null when SUPABASE_SECRET_KEY is not set. */
export function adminClient() {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) return null;
  return createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// ---------------------------------------------------------------- lockout (v11)
// Migration 20261230000000_sign_in_lockout.sql: sign_in_gate refuses before Supabase sees the
// password; wrong passwords and codes are counted by record_sign_in_failure. Used by sign-in and
// by Account > Password, which checks the current password too.
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
/** Supabase error codes for a wrong password or code: the only failures that count. */
const COUNTED = new Set(["invalid_credentials", "otp_expired"]);

/** The caller's IP as the salted hash the lockout counts by, or null without one. */
export function ipHashOf(headers: Headers) {
  const ip = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return ip ? sha256(`${process.env.SUPABASE_SECRET_KEY?.slice(0, 16)}:${ip}`).slice(0, 32) : null;
}

/**
 * "locked", "throttled" or "ok" for tries at this email from this IP; "ok" when it can't check.
 * A lock refuses passwords only: an email code proves the owner holds the inbox.
 */
export async function signInGate(
  email: string,
  ipHash: string | null,
  route: string,
  method: "password" | "code" = "password",
): Promise<"locked" | "throttled" | "ok"> {
  const admin = adminClient();
  if (!admin) return "ok";
  const { data, error } = await admin.rpc("sign_in_gate", { p_email: email, p_ip_hash: ipHash, p_method: method });
  if (error) log.error("sign_in_gate_failed", { ...errorFields(error), route });
  return data === "locked" || data === "throttled" ? data : "ok";
}

/**
 * Counts a failed try when it was a wrong password or code. Returns true when this try locked the
 * account; the owner is then emailed a one-hour unlock link.
 */
export async function countFailure(
  error: { code?: string },
  email: string,
  ipHash: string | null,
  app: string,
  route: string,
) {
  const admin = adminClient();
  if (!admin || !error.code || !COUNTED.has(error.code)) return false;
  const token = randomBytes(32).toString("base64url");
  const { data, error: failErr } = await admin.rpc("record_sign_in_failure", {
    p_email: email,
    p_ip_hash: ipHash,
    p_token_hash: sha256(token),
  });
  if (failErr) log.error("sign_in_failure_log_failed", { ...errorFields(failErr), route });
  if (data !== "locked") return false;
  log.warn("sign_in_locked", { route });
  await sendEmail({
    kind: "sign_in_paused",
    to: email,
    ...pausedEmail({ app, unlockUrl: `${app}/unlock?t=${token}` }),
  });
  return true;
}

/** A right password or code clears that email's failed tries. */
export async function clearFailures(email: string) {
  await adminClient()?.rpc("clear_sign_in_failures", { p_email: email });
}

/** An access token's claims (no signature check: it came from Supabase just now). */
function claimsOf(accessToken: string | null | undefined): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(accessToken!.split(".")[1], "base64url").toString());
  } catch {
    return {};
  }
}
function claimOf(accessToken: string | null | undefined, claim: "session_id" | "sub") {
  const value = claimsOf(accessToken)[claim];
  return typeof value === "string" ? value : null;
}

/**
 * How the session was made (the token's `amr` methods, e.g. "magiclink", "otp", "recovery").
 * A link that only resets a password or changes an email isn't a sign-in.
 */
export function isLinkSignIn(accessToken: string | null | undefined) {
  const amr = claimsOf(accessToken).amr;
  const methods = Array.isArray(amr) ? amr.map((a) => (a as { method?: unknown })?.method) : [];
  return !methods.some((m) => m === "recovery" || m === "email_change");
}

/**
 * Records a sign-in attempt for Settings › Security, and emails the account when a successful
 * sign-in comes from a browser it hasn't used before (v11). City comes from Vercel's geo header
 * (absent locally). Never throws: a failed log or email must not block signing in.
 */
export async function recordSignIn(
  headers: Headers,
  attempt: { email: string; method: Method; success: boolean; accessToken?: string | null },
  app?: string,
) {
  const admin = adminClient();
  if (!admin) {
    log.warn("sign_in_log_skipped", { message: "SUPABASE_SECRET_KEY is not set" });
    return;
  }
  const city = headers.get("x-vercel-ip-city");
  let place: string | null = null;
  try {
    place = city ? decodeURIComponent(city) : null;
  } catch {} // a malformed header: no city
  const { data: newDevice, error } = await admin.rpc("log_sign_in", {
    p_email: attempt.email,
    p_method: attempt.method,
    p_success: attempt.success,
    p_user_agent: headers.get("user-agent"),
    p_city: place,
    p_session_id: claimOf(attempt.accessToken, "session_id"),
  });
  if (error) log.warn("sign_in_log_failed", { ...errorFields(error), rpc: "log_sign_in" });
  if (newDevice !== true || !app) return;
  try {
    // "When" in the account's own time zone, as the rest of the app shows times.
    const userId = claimOf(attempt.accessToken, "sub");
    const { data: s } = userId
      ? await admin.from("user_settings").select("timezone").eq("user_id", userId).maybeSingle()
      : { data: null };
    const when = new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: s?.timezone ?? "Asia/Kolkata",
    }).format(new Date());
    await sendEmail({
      kind: "new_sign_in",
      to: attempt.email,
      ...newSignInEmail({ app, device: deviceName(headers.get("user-agent")), place, when }),
    });
  } catch (e) {
    log.warn("new_sign_in_email_failed", errorFields(e));
  }
}
