import { createHash } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/utils/supabase/admin";
import { errorFields, log } from "@/lib/log.mjs";

// The Unlock button on /unlock (the "sign-in paused" email's link, v11) posts here: a POST, so an
// email scanner opening the link can't spend it. unlock_account clears the lock if the token is
// right and under an hour old; then a recovery link made here goes through /auth/confirm, which
// signs the person in to /reset-password to choose a new password. Anything else lands on the
// sign-in page with "that unlock link has expired". 303: the browser follows with a GET.
export async function POST(request: NextRequest) {
  const url = request.nextUrl.clone();
  url.search = "";
  const fail = () => {
    url.pathname = "/login";
    url.searchParams.set("error", "unlock_expired");
    return NextResponse.redirect(url, 303);
  };

  const form = await request.formData().catch(() => null);
  const t = form?.get("t");
  const token = typeof t === "string" ? t : "";
  const admin = adminClient();
  if (!admin || !/^[\w-]{20,100}$/.test(token)) return fail();

  const { data: email, error } = await admin.rpc("unlock_account", {
    p_token_hash: createHash("sha256").update(token).digest("hex"),
  });
  if (error) log.error("unlock_failed", { ...errorFields(error), route: "/auth/unlock" });
  if (typeof email !== "string" || !email) return fail();

  const link = await admin.auth.admin.generateLink({ type: "recovery", email });
  const tokenHash = link.data?.properties?.hashed_token;
  if (link.error || !tokenHash) {
    log.error("unlock_recovery_link_failed", { ...errorFields(link.error), route: "/auth/unlock" });
    // Unlocked anyway: they can sign in, or reset their password from the sign-in page.
    url.pathname = "/login";
    return NextResponse.redirect(url, 303);
  }
  url.pathname = "/auth/confirm";
  url.searchParams.set("token_hash", tokenHash);
  url.searchParams.set("type", "recovery");
  url.searchParams.set("next", "/reset-password");
  return NextResponse.redirect(url, 303);
}
