import type { Metadata } from "next";
import Link from "next/link";
import EmailSettings from "@/components/site/EmailSettings";
import { adminClient } from "@/utils/supabase/admin";
import { EMAIL_PREFS, emailPrefsOf, maskEmail, verifyEmailToken } from "@/lib/emails.mjs";

export const metadata: Metadata = { title: "Email settings · SaveFirst", robots: { index: false } };

type Pref = keyof typeof EMAIL_PREFS;

// Opened from the footer of an optional email (design handoff v11, Email Settings). The link's
// token stands in for signing in, for these three switches only. ?u=<pref> is the email's
// "Unsubscribe from …" link: the page turns that one off as it opens.
export default async function EmailSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { t, u } = await searchParams;
  const admin = adminClient();
  const userId = admin ? await verifyEmailToken(t, process.env.EMAIL_TOKEN_SECRET ?? "") : null;
  const [{ data: row }, { data: auth }] =
    userId && admin
      ? await Promise.all([
          admin.from("user_settings").select(Object.values(EMAIL_PREFS).join(", ")).eq("user_id", userId).maybeSingle(),
          admin.auth.admin.getUserById(userId),
        ])
      : [{ data: null }, { data: null }];

  if (!row || !auth?.user?.email)
    return (
      <main className="mx-auto flex w-full max-w-[680px] flex-1 flex-col gap-4 px-5 pt-[clamp(40px,7vw,80px)] pb-24">
        <span className="eyebrow">Email settings</span>
        <h1 className="m-0 font-serif text-[clamp(40px,7vw,64px)] leading-[.98] font-normal tracking-[-0.02em] text-balance">
          This link <em className="text-lime-text">doesn’t work.</em>
        </h1>
        <p className="m-0 text-ink-2">
          It may be incomplete or from an account that’s been deleted. Sign in and change your emails in{" "}
          <Link href="/settings">Settings › Notifications</Link> instead.
        </p>
      </main>
    );

  return (
    <EmailSettings
      token={t}
      masked={maskEmail(auth.user.email)}
      initial={emailPrefsOf(row as unknown as Record<string, boolean>)}
      unsubscribe={u && u in EMAIL_PREFS ? (u as Pref) : null}
    />
  );
}
