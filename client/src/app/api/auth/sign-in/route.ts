import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { clearFailures, countFailure, ipHashOf, recordSignIn, signInGate } from "@/utils/supabase/admin";
import { appUrl } from "@/utils/email";
import { isValidEmail } from "@/lib/auth.mjs";
import { errorFields, log } from "@/lib/log.mjs";
import { overLimit } from "@/lib/rateLimit.mjs";
import { botRejectionMessage, botRejectionStatus } from "@/utils/botProtection";

// Password and email-code sign-in run here, not in the browser, so every attempt (failed ones
// too) lands in the user's sign-in history with the city from the host's geo header.
// The session cookies are set on this response, as with /auth/confirm.
const PER_MINUTE = 10;
// Per instance (lib/rateLimit.mjs); Supabase's own auth limits still apply.
const hits = new Map<string, { n: number; at: number }>();

type Body = { method?: unknown; email?: unknown; password?: unknown; token?: unknown };

// Lockout (v11): utils/supabase/admin.ts signInGate and countFailure. A paused account and a
// throttled email get the same answer, so it never tells whether an account exists.
const ROUTE = "/api/auth/sign-in";
const tooMany = () => NextResponse.json({ error: { code: "too_many_attempts" } }, { status: 429 });

export async function POST(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (overLimit(hits, ip, PER_MINUTE))
    return NextResponse.json({ error: { code: "over_request_rate_limit" } }, { status: 429 });

  const blocked = await botRejectionStatus();
  if (blocked) return NextResponse.json({ error: { message: botRejectionMessage } }, { status: blocked });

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

  const ipHash = ipHashOf(request.headers);
  if ((await signInGate(email, ipHash, ROUTE, method)) !== "ok") return tooMany();

  const supabase = await createClient();
  const { data, error } =
    method === "password"
      ? await supabase.auth.signInWithPassword({ email, password: secret })
      : await supabase.auth.verifyOtp({ email, token: secret, type: "email" });
  await recordSignIn(
    request.headers,
    {
      email,
      method,
      success: !error,
      accessToken: data.session?.access_token,
    },
    appUrl(request),
  );
  // The try that locks the account answers like any wrong password; the next one gets tooMany.
  if (error) await countFailure(error, email, ipHash, appUrl(request), ROUTE);
  else await clearFailures(email);
  if (error) {
    if (!error.status || error.status >= 500) log.error("sign_in_failed", { ...errorFields(error), route: ROUTE });
    // Only what lib/auth.mjs authErrorFor needs to word the message.
    return NextResponse.json(
      { error: { code: error.code, status: error.status, name: error.name, message: error.message } },
      { status: error.status && error.status < 500 ? error.status : 400 },
    );
  }
  return NextResponse.json({ ok: true });
}
