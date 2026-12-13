import { NextResponse } from "next/server";
import { adminClient } from "@/utils/supabase/admin";
import { EMAIL_PREFS, emailPrefsOf, verifyEmailToken } from "@/lib/emails.mjs";
import { errorFields, log } from "@/lib/log.mjs";

const ROUTE = "/api/email/unsubscribe";
type Pref = keyof typeof EMAIL_PREFS;
const isPref = (k: unknown): k is Pref => typeof k === "string" && k in EMAIL_PREFS;

// Email settings without signing in (v11), with the link token from an optional email:
// - one-click (RFC 8058, the List-Unsubscribe-Post header): POST ?t=<token>&u=<bills|weekly|recaps>
//   turns that email off;
// - the /email-settings page: POST JSON { t, prefs: { bills?: boolean, ... } } changes those.
// Answers with all three settings. Account and security emails have no switch here.
export async function POST(request: Request) {
  const secret = process.env.EMAIL_TOKEN_SECRET ?? "";
  const admin = adminClient();
  if (!secret || !admin) {
    log.error("email_settings_unconfigured", {
      route: ROUTE,
      message: "EMAIL_TOKEN_SECRET or SUPABASE_SECRET_KEY is not set",
    });
    return NextResponse.json({ error: { code: "unavailable" } }, { status: 503 });
  }
  const url = new URL(request.url);
  const json = (request.headers.get("content-type") ?? "").includes("application/json")
    ? await request.json().catch(() => null)
    : null;
  const userId = await verifyEmailToken(json?.t ?? url.searchParams.get("t"), secret);
  if (!userId) return NextResponse.json({ error: { code: "invalid_link" } }, { status: 400 });

  const changes: Record<string, boolean> = {};
  if (json?.prefs && typeof json.prefs === "object") {
    for (const [k, v] of Object.entries(json.prefs))
      if (isPref(k) && typeof v === "boolean") changes[EMAIL_PREFS[k]] = v;
  } else {
    const u = url.searchParams.get("u");
    if (isPref(u)) changes[EMAIL_PREFS[u]] = false;
  }

  const cols = Object.values(EMAIL_PREFS).join(", ");
  const { data, error } = Object.keys(changes).length
    ? await admin.from("user_settings").update(changes).eq("user_id", userId).select(cols).maybeSingle()
    : await admin.from("user_settings").select(cols).eq("user_id", userId).maybeSingle();
  if (error) {
    log.error("email_settings_failed", { ...errorFields(error), route: ROUTE });
    return NextResponse.json({ error: { code: "unavailable" } }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: { code: "invalid_link" } }, { status: 400 });
  return NextResponse.json({ prefs: emailPrefsOf(data as unknown as Record<string, boolean>) });
}
