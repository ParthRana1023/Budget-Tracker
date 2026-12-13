import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { adminClient, recordSignIn } from "@/utils/supabase/admin";
import { sendEmail } from "@/utils/email";
import { isValidEmail } from "@/lib/auth.mjs";
import { errorFields, log } from "@/lib/log.mjs";

// Password and email-code sign-in run here, not in the browser, so every attempt (failed ones
// too) lands in the user's sign-in history with the city from the host's geo header.
// The session cookies are set on this response, as with /auth/confirm.
const PER_MINUTE = 10;
// shortcut: the rate limit is per server instance (in memory); Supabase's own auth limits still apply.
const hits = new Map<string, { n: number; at: number }>();

type Body = { method?: unknown; email?: unknown; password?: unknown; token?: unknown };

// Lockout (v11, migration 20261230000000_sign_in_lockout.sql): sign_in_gate refuses before Supabase
// sees the password; wrong passwords and codes are counted by record_sign_in_failure.
const COUNTED = new Set(["invalid_credentials", "otp_expired"]);
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const refuse = (code: "too_many_attempts" | "account_locked") =>
  NextResponse.json({ error: { code } }, { status: code === "account_locked" ? 423 : 429 });

function pausedEmail(link: string) {
  return [
    "We paused sign-in.",
    "",
    "There were several failed attempts to sign in to your SaveFirst account, so we paused sign-in to keep it safe. Your data hasn’t been touched.",
    "",
    "Unlock and set a new password:",
    link,
    "",
    "The link works for 1 hour. If you were the one trying, this is the quickest way back in. Otherwise sign-in reopens by itself after 24 hours, or you can reset your password from the sign-in page.",
  ].join("\n");
}

export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const now = Date.now();
  const h = hits.get(ip);
  if (h && now - h.at < 60_000) {
    if (++h.n > PER_MINUTE) return NextResponse.json({ error: { code: "over_request_rate_limit" } }, { status: 429 });
  } else {
    if (hits.size > 5_000) hits.clear();
    hits.set(ip, { n: 1, at: now });
  }

  const body = (await request.json().catch(() => null)) as Body | null;
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const method = body?.method;
  const secret = method === "password" ? body?.password : body?.token;
  if (
    (method !== "password" && method !== "code") ||
    !isValidEmail(email) ||
    typeof secret !== "string" ||
    !secret ||
    secret.length > 200
  ) {
    return NextResponse.json({ error: { message: "Enter your email and password." } }, { status: 400 });
  }

  const admin = adminClient();
  const ipHash =
    ip === "unknown" ? null : sha256(`${process.env.SUPABASE_SECRET_KEY?.slice(0, 16)}:${ip}`).slice(0, 32);
  if (admin) {
    const { data: gate, error } = await admin.rpc("sign_in_gate", { p_email: email, p_ip_hash: ipHash });
    if (error) log.error("sign_in_gate_failed", { ...errorFields(error), route: "/api/auth/sign-in" });
    if (gate === "locked") return refuse("account_locked");
    if (gate === "throttled") return refuse("too_many_attempts");
  }

  const supabase = await createClient();
  const { data, error } =
    method === "password"
      ? await supabase.auth.signInWithPassword({ email, password: secret })
      : await supabase.auth.verifyOtp({ email, token: secret, type: "email" });
  await recordSignIn(request.headers, {
    email,
    method,
    success: !error,
    accessToken: data.session?.access_token,
  });
  if (error && admin && error.code && COUNTED.has(error.code)) {
    const token = randomBytes(32).toString("base64url");
    const { data: result, error: failErr } = await admin.rpc("record_sign_in_failure", {
      p_email: email,
      p_ip_hash: ipHash,
      p_token_hash: sha256(token),
    });
    if (failErr) log.error("sign_in_failure_log_failed", { ...errorFields(failErr), route: "/api/auth/sign-in" });
    if (result === "locked") {
      log.warn("sign_in_locked", { route: "/api/auth/sign-in" });
      await sendEmail({
        kind: "sign_in_paused",
        to: email,
        subject: "Sign-in to your SaveFirst account is paused",
        text: pausedEmail(`${new URL(request.url).origin}/auth/unlock?t=${token}`),
      });
      return refuse("account_locked");
    }
  }
  if (!error && admin) await admin.rpc("clear_sign_in_failures", { p_email: email });
  if (error) {
    if (!error.status || error.status >= 500)
      log.error("sign_in_failed", { ...errorFields(error), route: "/api/auth/sign-in" });
    // Only what lib/auth.mjs authErrorFor needs to word the message.
    return NextResponse.json(
      { error: { code: error.code, status: error.status, name: error.name, message: error.message } },
      { status: error.status && error.status < 500 ? error.status : 400 },
    );
  }
  return NextResponse.json({ ok: true });
}
