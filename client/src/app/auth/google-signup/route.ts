import { type NextRequest, NextResponse } from "next/server";
import { POLICY_VERSION, TERMS_VERSION } from "@/lib/policy.mjs";
import { appUrl } from "@/utils/email";
import {
  GOOGLE_SIGNUP_COOKIE,
  GOOGLE_SIGNUP_PATH,
  GOOGLE_SIGNUP_SECONDS,
  googleSignupAuthorization,
  googleSignupCredentials,
  googleSignupIdentity,
  googleSignupState,
  makeGoogleSignup,
} from "@/utils/googleSignup";
import { adminClient, recordSignIn } from "@/utils/supabase/admin";
import { createClient } from "@/utils/supabase/server";
import { botRejectionMessage, botRejectionStatus } from "@/utils/botProtection";

const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

function signupError(origin: string) {
  const response = NextResponse.redirect(new URL("/signup?error=google_signup_failed", origin));
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.cookies.set(GOOGLE_SIGNUP_COOKIE, "", { path: GOOGLE_SIGNUP_PATH, maxAge: 0 });
  return response;
}

export async function POST(request: NextRequest) {
  const credentials = googleSignupCredentials();
  if (!credentials)
    return NextResponse.json({ error: "Google signup is unavailable." }, { status: 404, headers: noStore });
  const callback = new URL(GOOGLE_SIGNUP_PATH, appUrl(request));
  if (request.headers.get("origin") !== callback.origin) {
    return NextResponse.json({ error: "Open signup again and try again." }, { status: 403, headers: noStore });
  }
  const blocked = await botRejectionStatus();
  if (blocked) return NextResponse.json({ error: botRejectionMessage }, { status: blocked, headers: noStore });
  const body = await request.json().catch(() => null);
  if (body?.adultDeclared !== true || body?.acceptedTerms !== true) {
    return NextResponse.json(
      { error: "Confirm that you’re 18 or older and accept the terms." },
      { status: 400, headers: noStore },
    );
  }
  const signup = makeGoogleSignup();
  const response = NextResponse.json(
    { url: googleSignupAuthorization(credentials.id, callback, signup).href },
    { headers: noStore },
  );
  response.cookies.set(GOOGLE_SIGNUP_COOKIE, [signup.state, signup.verifier, signup.nonce].join("."), {
    httpOnly: true,
    secure: callback.protocol === "https:",
    sameSite: "lax",
    path: GOOGLE_SIGNUP_PATH,
    maxAge: GOOGLE_SIGNUP_SECONDS,
  });
  return response;
}

export async function GET(request: NextRequest) {
  const callback = new URL(GOOGLE_SIGNUP_PATH, appUrl(request));
  const fail = () => signupError(callback.origin);
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const state = googleSignupState(request.cookies.get(GOOGLE_SIGNUP_COOKIE)?.value, params.get("state"));
  const credentials = googleSignupCredentials();
  const admin = adminClient();
  if (!code || !state || !credentials || !admin) return fail();

  try {
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: state.verifier,
        redirect_uri: callback.href,
        client_id: credentials.id,
        client_secret: credentials.secret,
      }),
    });
    if (!tokenResponse.ok) return fail();
    const { id_token: token, access_token: accessToken } = await tokenResponse.json();
    const identity = typeof token === "string" ? googleSignupIdentity(token, credentials.id, state.nonce) : null;
    if (!identity) return fail();

    const intent = await admin.rpc("reserve_google_signup", {
      p_subject: identity.subject,
      p_email: identity.email,
      p_terms_version: TERMS_VERSION,
      p_policy_version: POLICY_VERSION,
    });
    if (intent.error || !intent.data) return fail();
    try {
      const supabase = await createClient();
      const { data, error } = await supabase.auth.signInWithIdToken({
        provider: "google",
        token,
        nonce: state.nonce,
        ...(typeof accessToken === "string" ? { access_token: accessToken } : {}),
      });
      if (error || !data.session || !data.user) return fail();
      if (data.user.email) {
        await recordSignIn(
          request.headers,
          {
            email: data.user.email,
            method: "google",
            success: true,
            accessToken: data.session.access_token,
          },
          callback.origin,
        ).catch(() => undefined);
      }
      const response = NextResponse.redirect(new URL("/dashboard", callback.origin));
      for (const [name, value] of Object.entries(noStore)) response.headers.set(name, value);
      response.cookies.set(GOOGLE_SIGNUP_COOKIE, "", { path: GOOGLE_SIGNUP_PATH, maxAge: 0 });
      return response;
    } finally {
      try {
        await admin.rpc("clear_google_signup", { p_subject: identity.subject, p_intent: intent.data });
      } catch {
        // A reserved intent expires on its own. A cleanup error must not undo sign-in.
      }
    }
  } catch {
    return fail();
  }
}
