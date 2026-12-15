import type { Metadata } from "next";
import StatusPage from "@/components/StatusPage";

export const metadata: Metadata = { title: "Unlock your account · SaveFirst" };

// The "sign-in paused" email links here. Opening the link changes nothing (email scanners open
// links too); the button POSTs the token to /auth/unlock, which clears the lock.
export default async function UnlockPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { t = "" } = await searchParams;
  return (
    <StatusPage
      eyebrow="Sign-in paused"
      title="Unlock"
      em="your account."
      body="We paused password sign-in after too many wrong tries. Unlock it, then choose a new password."
      primary={{ label: "Unlock my account", post: "/auth/unlock", fields: { t } }}
      secondary={{ label: "Sign in", href: "/login" }}
      code="423"
      cardLabel="Unlock link"
      cardNote="The link works once, for an hour after we sent it."
      tone="warn"
      bar="50%"
    />
  );
}
