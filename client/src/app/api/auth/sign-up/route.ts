import { NextResponse } from "next/server";
import { isValidEmail, signupDisplayName, SIGNUP_NAME_ERROR } from "@/lib/auth.mjs";
import { POLICY_VERSION, TERMS_VERSION } from "@/lib/policy.mjs";
import { botRejectionMessage, botRejectionStatus } from "@/utils/botProtection";
import { createClient } from "@/utils/supabase/server";

const headers = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const origin = new URL(request.url).origin;
  if (request.headers.get("origin") !== origin) {
    return NextResponse.json({ error: { message: "Open signup again and try again." } }, { status: 403, headers });
  }
  const blocked = await botRejectionStatus();
  if (blocked) {
    return NextResponse.json({ error: { message: botRejectionMessage } }, { status: blocked, headers });
  }

  const body = await request.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!isValidEmail(email) || email.length > 254 || password.length < 6 || password.length > 200) {
    return NextResponse.json({ error: { message: "Enter a valid email and password." } }, { status: 400, headers });
  }
  if (body?.adultDeclared !== true || body?.acceptedTerms !== true) {
    return NextResponse.json(
      { error: { message: "Confirm that you’re 18 or older and accept the terms." } },
      { status: 400, headers },
    );
  }
  const displayName = signupDisplayName(body.firstName, body.lastName);
  if (!displayName) return NextResponse.json({ error: { message: SIGNUP_NAME_ERROR } }, { status: 400, headers });

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: new URL("/auth/confirm?next=/dashboard", origin).href,
      data: {
        adult_declared: true,
        policy_version: POLICY_VERSION,
        terms_version: TERMS_VERSION,
        display_name: displayName,
      },
    },
  });
  if (error) {
    return NextResponse.json(
      { error: { code: error.code, status: error.status, name: error.name, message: error.message } },
      { status: error.status && error.status >= 400 && error.status < 500 ? error.status : 503, headers },
    );
  }
  return NextResponse.json({ signedIn: Boolean(data.session) }, { headers });
}
