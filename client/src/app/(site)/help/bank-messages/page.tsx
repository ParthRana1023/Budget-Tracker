import type { Metadata } from "next";
import Link from "next/link";
import DocPage, { DocRows, DocSection } from "@/components/site/DocPage";
import BankShortcutPrompt from "@/components/site/BankShortcutPrompt";
import { BANK_SHORTCUT_PROFILES } from "@/components/site/bankShortcutProfiles";

export const metadata: Metadata = { title: "Bank message setup · SaveFirst" };

const SECTIONS = [
  { id: "prepare", title: "Get your Shortcut URL and token" },
  { id: "apple-intelligence", title: "Create with Apple Intelligence" },
  { id: "choose-a-bank", title: "Choose your bank’s trigger manually" },
  { id: "configure", title: "Connect the automation to SaveFirst" },
  { id: "check", title: "Check your first draft" },
];

export default function BankMessagesGuide() {
  return (
    <DocPage
      eyebrow="Help"
      title="Set up bank messages on iPhone"
      lede="Send transaction texts to SaveFirst and review them as drafts on your Dashboard."
      toc={SECTIONS}
    >
      <DocSection {...SECTIONS[0]} n={1}>
        <p>
          In <Link href="/settings?s=notif&f=bank-msgs">Settings › Notifications › Bank messages</Link>, turn on
          <strong> Turn bank texts into drafts</strong>. Keep Settings open so you can copy the token when your Shortcut
          is ready. The token is shown once. For manual setup, you’ll also need the <strong>Shortcut URL</strong>.
        </p>
        <p>
          The Shortcut sends the full text of any message that matches your keywords. Use phrases specific to
          transaction alerts and leave verification codes out of your automations. SaveFirst stores the transaction
          details without storing the original text. Turn bank messages off to revoke the token, and use Clear pending
          drafts to remove alerts you haven’t reviewed.
        </p>
      </DocSection>

      <DocSection {...SECTIONS[1]} n={2}>
        <p>
          On an iPhone with iOS 27 and Apple Intelligence, choose your bank and check the suggested phrases against your
          alerts. Choose <strong>Other bank or format</strong> to enter your own keyword from Messages. Tap
          <strong> Copy prompt</strong>, then open <strong>Shortcuts</strong>, tap <strong>+</strong> and paste it into
          the shortcut editor.
        </p>
        <BankShortcutPrompt />
        <p>
          After Shortcuts builds it, open <strong>Get Contents of URL</strong> and replace
          <code> REPLACE_WITH_SAVEFIRST_TOKEN</code> in the Authorization header with the token from Settings. Check the
          Message triggers against your bank’s alerts before turning them on. If a trigger is missing, add it using the
          manual steps below.{" "}
          <Link href="https://support.apple.com/en-am/guide/shortcuts/apd84c576f8c/10.0/ios/27">
            Apple’s guide to creating shortcuts
          </Link>
        </p>
      </DocSection>

      <DocSection {...SECTIONS[2]} n={3}>
        <p>
          Open <strong>Shortcuts → Automation → + → Message</strong>. Tap <strong>Message Contains</strong> and enter
          one phrase from a transaction text you already received. Choose <strong>Run Immediately</strong>, then tap
          <strong> Next</strong>. Create one automation per phrase.
        </p>
        <DocRows
          rows={BANK_SHORTCUT_PROFILES.map(({ name, debit, credit, alternate }) => [
            name,
            <>
              Try <code>{debit}</code> for outgoing payments.
              {alternate && (
                <>
                  {" "}
                  Use <code>{alternate}</code> if the alert starts with that phrase.
                </>
              )}{" "}
              For incoming payments, try <code>{credit}</code>. Use the wording in your own alerts.
            </>,
          ])}
        />
        <p>
          If your alerts use different words, look for a phrase containing <code>paid</code>, <code>sent</code>,
          <code> spent</code>, or <code>received</code>. Already importing debits? Keep that automation and add a new
          one for the credit phrase.
        </p>
      </DocSection>

      <DocSection {...SECTIONS[3]} n={4}>
        <ol className="list-decimal space-y-2 pl-6">
          <li>
            Choose <strong>New Blank Automation</strong>, then add <strong>Get Contents of URL</strong>.
          </li>
          <li>
            Paste the Shortcut URL from Settings and set <strong>Method</strong> to <code>POST</code>.
          </li>
          <li>
            Under <strong>Headers</strong>, add <code>Authorization</code> with <code>Bearer</code>, a space, and your
            token.
          </li>
          <li>
            Set <strong>Request Body</strong> to <strong>JSON</strong>. Add a Text field named <code>text</code> and set
            its value to <strong>Shortcut Input</strong>. If Shortcuts offers a property picker for the input, pick{" "}
            <strong>Content</strong>.
          </li>
          <li>
            Tap <strong>Done</strong>. Use the same request settings for each phrase.
          </li>
        </ol>
      </DocSection>

      <DocSection {...SECTIONS[4]} n={5}>
        <p>
          If you’ve allowed push notifications on your device, tap <strong>New bank message</strong> to go straight to
          your drafts. The notification leaves the amount and payee inside SaveFirst.
        </p>
        <p>
          After your next matching bank text, open the Dashboard and tap <strong>Review</strong> in Bank messages. Check
          the amount, date and payee, and add a note if you want one. For credits, choose
          <strong> Record income</strong> or <strong>Link reimbursement</strong> to settle an outstanding share on an
          expense.
        </p>
      </DocSection>
    </DocPage>
  );
}
