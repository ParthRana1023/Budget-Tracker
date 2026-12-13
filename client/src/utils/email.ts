// Server-only email through Resend, for the emails the Next app sends itself (v11: sign-in
// paused). Same service and env as the send-notifications job: RESEND_API_KEY and EMAIL_FROM.
// Without them nothing is sent and false comes back, so callers carry on.

import { errorFields, log } from "@/lib/log.mjs";

export async function sendEmail(msg: { to: string; subject: string; text: string; kind: string }) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) {
    log.warn("email_skipped", { kind: msg.kind, message: "RESEND_API_KEY or EMAIL_FROM is not set" });
    return false;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: msg.to, subject: msg.subject, text: msg.text }),
    });
    if (!res.ok) throw new Error(`Resend ${res.status}`);
    return true;
  } catch (error) {
    log.error("email_failed", { kind: msg.kind, ...errorFields(error) });
    return false;
  }
}
