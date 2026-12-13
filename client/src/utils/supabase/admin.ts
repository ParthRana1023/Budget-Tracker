// Server-only Supabase access with the project's secret key, for what the app may not do as
// the user: writing sign-in history (log_sign_in) and the emails that go with it. Never import this from a
// client component; SUPABASE_SECRET_KEY has no NEXT_PUBLIC_ prefix, so it never reaches
// the browser bundle anyway.

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { errorFields, log } from "@/lib/log.mjs";
import { newSignInEmail } from "@/lib/emails.mjs";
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

/** A claim from an access token (no signature check: it came from Supabase just now). */
function claimOf(accessToken: string | null | undefined, claim: "session_id" | "sub") {
  try {
    const payload = JSON.parse(Buffer.from(accessToken!.split(".")[1], "base64url").toString());
    return typeof payload[claim] === "string" ? (payload[claim] as string) : null;
  } catch {
    return null;
  }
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
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) {
    log.warn("sign_in_log_skipped", { message: "SUPABASE_SECRET_KEY is not set" });
    return;
  }
  const city = headers.get("x-vercel-ip-city");
  const admin = createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const place = city ? decodeURIComponent(city) : null;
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
