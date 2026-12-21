import type { Metadata } from "next";
import DocPage, { DocSection } from "@/components/site/DocPage";

export const metadata: Metadata = { title: "Security · SaveFirst" };

const TOC = [
  { id: "s-bank", title: "No access to your bank" },
  { id: "s-encrypt", title: "Encryption" },
  { id: "s-access", title: "Who can see your data" },
  { id: "s-token", title: "Your bank messages token" },
  { id: "s-signin", title: "Signing in" },
  { id: "s-email", title: "Links in our emails" },
  { id: "s-report", title: "Report a vulnerability" },
];

// Section 7 follows SECURITY.md (GitHub private advisory, 48-hour acknowledgement); keep in step.
const ADVISORY = "https://github.com/ParthRana1023/Budget-Tracker/security/advisories/new";

export default function SecurityPage() {
  return (
    <DocPage
      eyebrow="Security"
      title={
        <>
          How we keep <em>your data safe.</em>
        </>
      }
      lede="SaveFirst never connects to your bank, so it can’t move money. What it does hold is your budget, and this page covers how that’s protected."
      toc={TOC}
    >
      <DocSection id="s-bank" n={1} title="No access to your bank">
        <p>
          We never ask for bank passwords, PINs, OTPs or card numbers, and SaveFirst has no way to move money. If anyone
          claiming to be SaveFirst asks for one of these, it isn’t us.
        </p>
      </DocSection>
      <DocSection id="s-encrypt" n={2} title="Encryption">
        <p>
          Every connection to SaveFirst uses HTTPS. The database is encrypted at rest. Passwords are hashed by our
          sign-in provider, so nobody at SaveFirst can see them.
        </p>
      </DocSection>
      <DocSection id="s-access" n={3} title="Who can see your data">
        <p>
          Each request to the database is checked against your account, so one account can never read another’s entries.
          We look at an account’s data only when you ask us to help with a problem, or when the law requires it.
        </p>
        <p>
          The same account checks cover dismissed suggestions and category limits you set for a single pay cycle. A
          limit can only belong to a category in the same account.
        </p>
      </DocSection>
      <DocSection id="s-token" n={4} title="Your bank messages token">
        <p>
          The Shortcut sends matching messages with a token that can only add drafts. You review the drafts in your
          signed-in account before they become Ledger entries. The iOS 27 setup prompt contains a placeholder. Paste
          your token into the generated Shortcut. If you lose your phone or share the Shortcut by mistake, make a new
          token in Settings › Notifications › Bank messages to revoke the old one.
        </p>
      </DocSection>
      <DocSection id="s-signin" n={5} title="Signing in">
        <p>
          Sign-in links, 6-digit codes and password reset links expire after an hour. The offline cache holds public app
          files and the launch and offline screens. Dashboard entries require a signed-in connection. On a shared
          device, sign out from the account menu when you’re done.
        </p>
        <ul>
          <li>After 5 wrong passwords or codes in 15 minutes, you wait 15 minutes or reset your password.</li>
          <li>
            After 10 wrong tries in a day, password sign-in to that account is paused for 24 hours and we email you an
            unlock link. It works once, for an hour, and asks you to set a new password. An emailed code or link, or
            Google, still signs you in, so someone guessing can’t lock you out.
          </li>
          <li>
            We answer the same whether or not an account exists, so tries can’t reveal who uses SaveFirst. The unlock
            link opens a page with an Unlock button, so an email scanner opening it can’t use it up.
          </li>
          <li>
            Setting a new password, from the unlock link, Forgot password or Settings › Password, lifts a pause at once.
            Wrong current passwords in Settings › Password count as wrong tries too.
          </li>
          <li>
            When a browser that hasn’t signed in to your account in the last 90 days does, we email you. If it wasn’t
            you, change your password in Settings › Password.
          </li>
          <li>Other sites can’t show SaveFirst inside a frame, so they can’t trick you into tapping its buttons.</li>
        </ul>
      </DocSection>
      <DocSection id="s-email" n={6} title="Links in our emails">
        <p>
          Bill reminders, the weekly summary and recap emails carry a link to change your email choices without signing
          in. That link can only turn those three emails on or off; it can’t read or change anything else. Account and
          security emails can’t be turned off.
        </p>
      </DocSection>
      <DocSection id="s-report" n={7} title="Report a vulnerability">
        <p>
          If you’ve found a security problem, open a <a href={ADVISORY}>private security advisory</a> on GitHub with the
          steps to reproduce it, rather than a public issue. We’ll acknowledge it within 48 hours and send a status
          update within 5 business days.
        </p>
        <ul>
          <li>Don’t read or change personal data in other people’s accounts.</li>
          <li>Don’t run denial of service attacks.</li>
          <li>Don’t slow down or break the app for other people.</li>
        </ul>
        <p>Research that follows these rules is considered authorised, and we won’t take action against you.</p>
      </DocSection>
    </DocPage>
  );
}
