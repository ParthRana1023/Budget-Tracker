import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { dedupeKey, parseBankSms } from "@/lib/bankSms.mjs";
import { errorFields, log } from "@/lib/log.mjs";

const ROUTE = "/api/ingest/sms";

// An iOS Shortcut forwards a bank SMS here with the user's ingest token (Settings › Notifications ›
// Bank messages). The text is parsed and stored as a draft by ingest_bank_sms, which checks the
// token; nothing reaches the ledger until the user logs the draft. Promo texts and OTPs get 200
// "skipped" so the Shortcut never shows an error for them, and are never stored.
const PER_MINUTE = 30;
const MAX_TEXT = 2000;
// shortcut: the rate limit is per server instance (in memory); ingest_bank_sms caps 200 drafts a day.
const hits = new Map<string, { n: number; at: number }>();

const supabase = () =>
  createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? "";
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const key = `${ip}:${token.slice(0, 11)}`;
  const now = Date.now();
  const h = hits.get(key);
  if (h && now - h.at < 60_000) {
    if (++h.n > PER_MINUTE) return NextResponse.json({ error: { code: "over_request_rate_limit" } }, { status: 429 });
  } else {
    if (hits.size > 5_000) hits.clear();
    hits.set(key, { n: 1, at: now });
  }
  if (!/^sf_[0-9a-f]{64}$/.test(token)) {
    return NextResponse.json({ error: { code: "invalid_token" } }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text : "";
  if (!text.trim() || text.length > MAX_TEXT) {
    return NextResponse.json({ error: { code: "bad_text" } }, { status: 400 });
  }

  // Dates are read in India time: bank SMS are Indian, and the server runs in UTC.
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const parsed = parseBankSms(text, { today });
  if ("skip" in parsed) {
    log.info("ingest_sms", { route: ROUTE, code: `skipped:${parsed.skip}` });
    return NextResponse.json({ status: "skipped", reason: parsed.skip });
  }

  const { data, error } = await supabase().rpc("ingest_bank_sms", {
    p_token: token,
    p_draft: {
      kind: parsed.kind,
      amount: parsed.amount,
      currency: parsed.currency,
      payee: parsed.payee,
      last4: parsed.last4,
      upi_ref: parsed.upiRef,
      sms_date: parsed.date,
      raw: text.slice(0, 500),
      dedupe_key: await dedupeKey(parsed, text),
    },
  });
  if (error) {
    const status = error.code === "28000" ? 401 : error.code === "54000" ? 429 : 500;
    const code = status === 401 ? "invalid_token" : status === 429 ? "draft_limit" : "server_error";
    if (status === 500) log.error("ingest_sms_failed", { ...errorFields(error), route: ROUTE });
    else log.info("ingest_sms", { route: ROUTE, code });
    return NextResponse.json({ error: { code } }, { status });
  }
  log.info("ingest_sms", { route: ROUTE, code: String(data), name: parsed.kind });
  return NextResponse.json({ status: data, kind: parsed.kind });
}
