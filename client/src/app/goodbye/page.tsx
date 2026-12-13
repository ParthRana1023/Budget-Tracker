import type { Metadata } from "next";
import StatusPage from "@/components/StatusPage";

export const metadata: Metadata = { title: "Account deleted · SaveFirst" };

// Where Settings › Delete account lands (design handoff v11, Status Pages › Account deleted).
// App-faithful: deletion is immediate and no confirmation email is sent.
export default function GoodbyePage() {
  return (
    <StatusPage
      eyebrow="Account deleted"
      title="Your account"
      em="is deleted."
      body="Your plan, entries, goals and sign-in are gone, and you’ve been signed out. Thanks for trying SaveFirst."
      primary={{ label: "Back to home", href: "/" }}
      secondary={{ label: "Tell us why you left", href: "/contact?topic=feedback" }}
      code="0"
      cardLabel="Entries left"
      cardNote="Everything was deleted straight away. If you didn’t do this, write to us from the Contact page."
      tone="muted"
      bar="100%"
    />
  );
}
