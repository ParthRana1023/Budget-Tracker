import { NextResponse } from "next/server";
import { createClient } from "@/utils/supabase/server";
import { adminClient, ipHashOf } from "@/utils/supabase/admin";
import { validateFeedback } from "@/lib/feedback.mjs";
import { errorFields, log } from "@/lib/log.mjs";
import { botRejectionStatus } from "@/utils/botProtection";

const ROUTE = "/api/feedback";

// The Contact page and the in-app feedback sheet post here. submit_feedback (service role only)
// stores the message and enforces the hourly limits per IP hash and per account; nothing is sent
// anywhere else. The IP is kept only as a salted hash, for the limit.
export async function POST(request: Request) {
  const blocked = await botRejectionStatus();
  if (blocked) return NextResponse.json({ error: { code: "browser_verification" } }, { status: blocked });

  const admin = adminClient();
  if (!admin) {
    log.error("feedback_unconfigured", { route: ROUTE, message: "SUPABASE_SECRET_KEY is not set" });
    return NextResponse.json({ error: { code: "unavailable" } }, { status: 503 });
  }

  const body = await request.json().catch(() => null);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const checked = validateFeedback({ ...body, email: body?.email || user?.email });
  if (checked.error) return NextResponse.json({ error: { code: checked.error } }, { status: 400 });
  const v = checked.value!;

  const ipHash = ipHashOf(request.headers);
  const { data, error } = await admin.rpc("submit_feedback", {
    p_topic: v.topic,
    p_rating: v.rating,
    p_message: v.message,
    p_name: v.name,
    p_email: v.email,
    p_device: v.device,
    p_page: v.page,
    p_source: v.source,
    p_user_id: user?.id ?? null,
    p_ip_hash: ipHash,
  });
  if (error) {
    if (error.code === "P0429") return NextResponse.json({ error: { code: "too_many" } }, { status: 429 });
    log.error("feedback_failed", { route: ROUTE, ...errorFields(error) });
    return NextResponse.json({ error: { code: "failed" } }, { status: 500 });
  }
  log.info("feedback_received", { route: ROUTE, topic: v.topic, source: v.source });
  return NextResponse.json({ ref: data as string });
}
