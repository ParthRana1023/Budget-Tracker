import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/utils/supabase/server";
import { validateFeedback } from "@/lib/feedback.mjs";
import { errorFields, log } from "@/lib/log.mjs";

const ROUTE = "/api/feedback";

// The Contact page and the in-app feedback sheet post here. submit_feedback (service role only)
// stores the message and enforces the hourly limits per IP hash and per account; nothing is sent
// anywhere else. The IP is kept only as a salted hash, for the limit.
export async function POST(request: Request) {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) {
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

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ipHash = ip
    ? createHash("sha256")
        .update(`${key.slice(0, 16)}:${ip}`)
        .digest("hex")
        .slice(0, 32)
    : null;
  const admin = createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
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
