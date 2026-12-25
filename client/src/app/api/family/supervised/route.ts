import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { isValidEmail } from "@/lib/auth.mjs";
import { localSupervisedEnrollment } from "@/lib/localSupervision";
import { adminClient } from "@/utils/supabase/admin";
import { createClient } from "@/utils/supabase/server";

export async function POST(request: Request) {
  if (!localSupervisedEnrollment()) return NextResponse.json({ error: "Teen enrollment is closed." }, { status: 404 });
  const url = new URL(request.url);
  if (request.headers.get("origin") !== url.origin)
    return NextResponse.json({ error: "Invalid origin." }, { status: 403 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const admin = adminClient();
  if (!user?.email_confirmed_at || !admin)
    return NextResponse.json({ error: "Sign in with a verified email first." }, { status: 403 });

  const body = await request.json().catch(() => null);
  if (body?.consent !== true) return NextResponse.json({ error: "Consent is required." }, { status: 400 });
  const verification = "local-test:" + randomUUID();

  if (typeof body.request === "string") {
    const { error } = await admin.rpc("add_supervised_guardian", {
      p_request: body.request,
      p_guardian: user.id,
      p_verification: verification,
    });
    return error
      ? NextResponse.json({ error: "Could not accept supervision." }, { status: 400 })
      : NextResponse.json({ ok: true });
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const dob = typeof body.birthDate === "string" ? body.birthDate : "";
  if (!isValidEmail(email) || email.length > 254 || !name || name.length > 60 || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
    return NextResponse.json({ error: "Enter a name, email and date of birth." }, { status: 400 });
  }
  const [year, month, day] = dob.split("-").map(Number);
  const birthday = new Date(Date.UTC(year, month - 1, day));
  if (birthday.toISOString().slice(0, 10) !== dob)
    return NextResponse.json({ error: "Enter a valid date of birth." }, { status: 400 });
  birthday.setUTCFullYear(year + 18);
  if (birthday.getUTCMonth() !== month - 1) birthday.setUTCDate(0);
  const { data: enrollment, error } = await admin.rpc("reserve_supervised_enrollment", {
    p_guardian: user.id,
    p_family: body.family,
    p_email: email,
    p_name: name,
    p_adult_on: birthday.toISOString().slice(0, 10),
    p_verification: verification,
  });
  if (error || !enrollment)
    return NextResponse.json(
      { error: "This test account must be for a teen aged 13–17 in your family." },
      { status: 400 },
    );

  // Do not confirm an email on someone else's behalf. The recipient follows the email link.
  const { error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { supervised_invitation: enrollment },
    redirectTo: url.origin + "/auth/confirm",
  });
  if (inviteError) {
    // Existing accounts stay independent. A failed attempt cannot be reused as an authorization.
    await admin.rpc("cancel_supervised_enrollment", { p_id: enrollment });
    return NextResponse.json(
      { error: "Could not invite the teen. Use an email without a SaveFirst account." },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: true });
}
