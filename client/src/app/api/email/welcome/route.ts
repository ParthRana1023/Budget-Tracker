import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { adminClient } from "@/utils/supabase/admin";
import { appUrl, sendEmail } from "@/utils/email";
import { welcomeEmail } from "@/lib/emails.mjs";
import { errorFields, log } from "@/lib/log.mjs";

// The welcome email (v11, E4), asked for by Onboarding once complete_onboarding has saved. Sent
// once per account: the notification_log row ('account', 'welcome') is claimed first.
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return NextResponse.json({ error: { code: "unauthorized" } }, { status: 401 });
  const admin = adminClient();
  if (!admin) return NextResponse.json({ sent: false });

  const { data: s } = await supabase.from("user_settings").select("onboarded_at").maybeSingle();
  if (!s?.onboarded_at) return NextResponse.json({ sent: false });
  const { error } = await admin.from("notification_log").insert({ user_id: user.id, kind: "account", ref: "welcome" });
  if (error) {
    // 23505: already sent.
    if (error.code !== "23505")
      log.error("welcome_claim_failed", { ...errorFields(error), route: "/api/email/welcome" });
    return NextResponse.json({ sent: false });
  }
  const sent = await sendEmail({ kind: "welcome", to: user.email, ...welcomeEmail({ app: appUrl(request) }) });
  return NextResponse.json({ sent });
}
