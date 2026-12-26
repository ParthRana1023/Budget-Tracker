import { NextResponse } from "next/server";
import { appUrl, sendEmail } from "@/utils/email";
import { createClient } from "@/utils/supabase/server";
import { isValidEmail } from "@/lib/auth.mjs";

export async function POST(request: Request) {
  const origin = new URL(request.url);
  if (request.headers.get("origin") !== origin.origin) {
    return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to invite a family member." }, { status: 401 });

  const body = await request.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const family = typeof body?.family === "string" ? body.family : "";
  if (email.length > 254 || !isValidEmail(email) || !/^[a-f0-9-]{36}$/i.test(family)) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }

  const { data: token, error } = await supabase.rpc("invite_family_adult", { p_family: family, p_email: email });
  if (error || typeof token !== "string") {
    return NextResponse.json(
      {
        error:
          error?.message === "invitation_limit"
            ? "This family has reached its invitation limit."
            : "Could not create the invitation.",
      },
      { status: error?.code === "42501" ? 403 : 400 },
    );
  }

  const local = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  const url = new URL("/family/join", local ? origin.origin : appUrl(request));
  url.hash = token;
  const link = url.href;
  const sent =
    !local && process.env.RESEND_API_KEY && process.env.EMAIL_FROM
      ? await sendEmail({
          kind: "family_invitation",
          to: email,
          subject: "You’re invited to a family on SaveFirst",
          text:
            "Sign in with this email address to accept or decline from the Family invitation notice in SaveFirst, or review the invitation at " +
            link +
            ". The invitation expires in 7 days.",
          html:
            '<p>You’re invited to join a family on SaveFirst. Sign in with this email address to accept or decline from your Family invitation notice.</p><p><a href="' +
            link.replace(/&/g, "&amp;").replace(/"/g, "&quot;") +
            '">View invitation</a></p><p>This invitation expires in 7 days.</p>',
        })
      : false;

  return NextResponse.json({ link, sent }, { headers: { "Cache-Control": "no-store" } });
}
