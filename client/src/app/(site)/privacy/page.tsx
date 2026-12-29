import type { Metadata } from "next";
import Link from "next/link";
import DocPage, { DocRows, DocSection, POLICY_DATE } from "@/components/site/DocPage";

export const metadata: Metadata = { title: "Privacy policy · SaveFirst" };

const TOC = [
  { id: "p-who", title: "Who we are" },
  { id: "p-collect", title: "What we collect" },
  { id: "p-use", title: "How we use it" },
  { id: "p-share", title: "Who we share it with" },
  { id: "p-keep", title: "How long we keep it" },
  { id: "p-rights", title: "Your rights" },
  { id: "p-security", title: "Security" },
  { id: "p-children", title: "Children" },
  { id: "p-changes", title: "Changes to this policy" },
  { id: "p-contact", title: "Questions and complaints" },
];

// Facts here follow the app: retention from delete_my_account, bank_drafts, sign_in_events,
// sign_in_failures and feedback clean-up in savefirst_full_setup.sql; processors from the code.
export default function PrivacyPage() {
  return (
    <DocPage
      eyebrow="Privacy policy"
      title={
        <>
          Your money data, <em>and what we do with it.</em>
        </>
      }
      updated={POLICY_DATE}
      toc={TOC}
    >
      <div className="mb-8 flex flex-col gap-3 rounded-[20px] bg-tile px-[26px] py-6">
        <span className="eyebrow !text-lime-text">The short version</span>
        <ul className="!gap-2 !text-ink">
          <li>We store what you enter so your budget works. We don’t collect anything else about your finances.</li>
          <li>We never ask for bank logins, and never sell your data or use it for advertising.</li>
          <li>Optional site measurement is off unless you’re 18 or older and opt in. It stays off in your account.</li>
          <li>You can download or delete everything from Settings at any time.</li>
        </ul>
      </div>
      <DocSection id="p-who" n={1} title="Who we are">
        <p>
          SaveFirst is operated independently by its developer in India. The operator decides how the personal data
          described here is used and is responsible for handling privacy requests.
        </p>
      </DocSection>
      <DocSection id="p-collect" n={2} title="What we collect">
        <ul>
          <li>
            <strong>Your account.</strong> Your email address and password, which our sign-in provider stores hashed so
            we can’t read it. If you use Google, we get your Google email and account ID instead. We also store the name
            you enter when registering and a profile photo if you add one. Google may share your profile details when
            you sign in. If you choose to use your Google photo, we save a private copy as your SaveFirst avatar. Which
            version of the Terms and this policy you accepted, and when.
          </li>
          <li>
            <strong>What you enter.</strong> Income, expenses, payees, categories, bills, savings goals, payment methods
            and the nicknames you give your cards, trips, the names of people you split costs with, investment values,
            loans and their EMIs, net worth months you fill in, and your settings, including chart color and palette
            preferences saved to your account.
          </li>
          <li>
            <strong>Your forecast choices.</strong> Category limits you set for a single pay cycle and suggestions you
            dismiss. For a limit suggestion, we save its score so we can tell whether it has become more useful. These
            choices are included in your JSON download.
          </li>
          <li>
            <strong>Bank messages, if you set them up.</strong> Your Shortcut forwards texts that match the keywords you
            choose. SaveFirst receives matching text and reads it to make a draft. We store the transaction details,
            which can include the amount, currency, payee, last four digits, UPI reference and date. Drafts do not store
            the message text.
          </li>
          <li>
            <strong>Sign-in history.</strong> For each sign-in: when, how, whether it worked, your browser and device,
            and the city it came from.
          </li>
          <li>
            <strong>Failed sign-in tries.</strong> A hash of the email that was tried and a salted hash of the IP
            address, never the address itself, so repeated wrong passwords can be paused.
          </li>
          <li>
            <strong>Messages you send us.</strong> What you write through Send feedback or the Contact page, the topic
            and rating, the name and email you give, the page you sent it from, your browser and device, and a salted
            hash of your IP address to limit how many can be sent.
          </li>
          <li>
            <strong>Why you left, if you tell us.</strong> The reason you pick when deleting your account, stored on its
            own with no email or account ID.
          </li>
          <li>
            <strong>Notifications, if you allow them.</strong> A push address for each browser or device you turn them
            on for, along with delivery records for queued notifications and retries.
          </li>
          <li>
            <strong>Technical details.</strong> Error reports when something breaks (the page, browser and error
            message) and your IP address in server logs.
          </li>
          <li>
            <strong>Site measurement, if you opt in.</strong> On eligible signed-out visits to our homepage, About, FAQ
            and What’s New, Vercel counts page views and measures performance. It can receive the public URL, an
            eligible referrer, coarse location, and technical browser and device information. Speed Insights uses
            pseudonymous performance data. SaveFirst does not attach account IDs or budget entries to these events. See{" "}
            <Link href="/cookies#k-analytics">site measurement and your choices</Link>.
          </li>
        </ul>
        <p>
          We don’t ask for bank passwords, full card numbers, your address book or precise device location. Our host
          estimates the city from the sign-in connection for your security history. We don’t use advertising trackers.
        </p>
      </DocSection>
      <DocSection id="p-use" n={3} title="How we use it">
        <ul>
          <li>
            To run your budget: safe to spend, forecasts, suggestions, reports, recaps, streaks and alerts are worked
            out from what you entered.
          </li>
          <li>To sign you in and keep your account secure.</li>
          <li>
            To send notifications to devices where you allowed them, including Dashboard notices, credit card reminders
            and alerts for new bank drafts. Bank draft alerts use a generic message. Transaction details are available
            in the signed-in app.
          </li>
          <li>
            To prepare bank message drafts for your review. The optional iOS 27 prompt contains setup instructions and a
            token placeholder. Add your token in Shortcuts after generation.
          </li>
          <li>
            To send account emails: a welcome, an alert when a new browser signs in, an unlock link if sign-in is
            paused, and notice of changes to these policies. Bill reminders, the weekly summary and recaps by email can
            be turned off in Settings › Notifications or from the link in each email.
          </li>
          <li>To read and reply to feedback and messages you send us.</li>
          <li>To find and fix bugs and keep the service running.</li>
        </ul>
        <p>
          We use account details and budget entries to provide the service you request. Optional bank-message forwarding
          and notifications have their own controls. We don’t use your data for advertising or to train AI models.
        </p>
      </DocSection>
      <DocSection id="p-share" n={4} title="Who we share it with">
        <p>Only the companies that help us run SaveFirst, and only what each one needs.</p>
        <DocRows
          rows={[
            [
              "Supabase",
              "Database, sign-in and file storage. Your account, entries and profile photo are stored with them.",
            ],
            [
              "Vercel",
              "Hosts the app, processes operational logs, and runs browser checks to prevent automated abuse of signup, sign-in, and feedback. Public-site measurement is optional.",
            ],
            ["Google", "Only if you sign in with Google. They confirm who you are; they don’t see your budget."],
            ["Resend", "Sends our emails. They get your email address and the content of each email."],
            [
              "Push services",
              "Apple, Google or Mozilla, depending on your browser, deliver notifications. The content is encrypted on the way.",
            ],
          ]}
        />
        <p>
          Exchange rates are European Central Bank rates, fetched by our server from Frankfurter; nothing about you is
          sent to fetch them. People you split costs with are names in your account only; we never contact them. We’ll
          disclose data to authorities only when Indian law requires it.
        </p>
      </DocSection>
      <DocSection id="p-keep" n={5} title="How long we keep it">
        <DocRows
          strong={false}
          rows={[
            ["Account and entries", "While your account is open"],
            [
              "After account deletion",
              "Your active account, budget entries and profile photo are removed. Support correspondence, security logs, backups and records that need to be kept by law can remain for their separate retention periods.",
            ],
            [
              "Bank message drafts",
              "Unreviewed drafts can be cleared in Settings. The scheduled cleanup expires pending drafts after 30 days when the retention job is enabled. Dismissed drafts are removed on a later ingest after 30 days.",
            ],
            [
              "Logged bank credits",
              "The Ledger entry keeps a key to recognise duplicate alerts after the draft is removed.",
            ],
            ["Sign-in history", "90 days"],
            ["Failed sign-in tries", "1 day"],
            ["Feedback and Contact messages", "1 year"],
            ["Reason for deleting an account", "Kept, with nothing that identifies you"],
          ]}
        />
      </DocSection>
      <DocSection id="p-rights" n={6} title="Your rights">
        <ul>
          <li>
            <strong>See and take your data.</strong> Settings › Data › Download account data includes budgeting data,
            bank drafts, sign-in history and privacy choices in JSON. CSV is a spreadsheet export of selected account
            and budget sections. For other records, such as support correspondence, make a privacy request.
          </li>
          <li>
            <strong>Correct it.</strong> Edit any entry or setting in the app, or ask us.
          </li>
          <li>
            <strong>Delete it.</strong> Settings › Delete account removes your active account and entries. The retention
            section explains which records can remain.
          </li>
          <li>
            <strong>Withdraw consent.</strong> Turn off notifications, optional emails or bank messages in Settings.
            Turning off bank messages stops new imports. You can also clear pending drafts there. Turn off optional site
            measurement on the <Link href="/cookies#k-analytics">Cookies &amp; storage page</Link>.
          </li>
          <li>
            <strong>Nominate someone</strong> to act for you if you die or can’t act yourself.
          </li>
          <li>
            <strong>Complain.</strong> Write to us (see below). If you’re not satisfied, you can go to the Data
            Protection Board of India.
          </li>
        </ul>
        <p>We reply to every request.</p>
      </DocSection>
      <DocSection id="p-security" n={7} title="Security">
        <p>
          We use encrypted connections, database encryption at rest and account-level access controls for budget entries
          and profile photos. We respond to incidents and notify affected users and authorities when required. More on
          the <Link href="/security">Security</Link> page.
        </p>
      </DocSection>
      <DocSection id="p-children" n={8} title="Children">
        <p>
          SaveFirst is for people aged 18 and over. If you think a child has made an account, write to us and we’ll
          delete it.
        </p>
      </DocSection>
      <DocSection id="p-changes" n={9} title="Changes to this policy">
        <p>
          When this policy changes we update the date at the top. If a change affects how your data is used, we’ll email
          you and show a notice in the app before it applies.
        </p>
      </DocSection>
      <DocSection id="p-contact" n={10} title="Questions and complaints">
        <p>
          Use the <Link href="/contact?topic=privacy">Contact page</Link> for access, correction, deletion, consent
          withdrawal, nomination or a complaint. Keep the reference number. We may verify your identity before we
          disclose or change records. Please leave passwords, bank texts and identity documents out of the form.
        </p>
      </DocSection>
    </DocPage>
  );
}
