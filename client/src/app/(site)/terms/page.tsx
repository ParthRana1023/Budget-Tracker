import type { Metadata } from "next";
import Link from "next/link";
import DocPage, { DocSection, POLICY_DATE } from "@/components/site/DocPage";

export const metadata: Metadata = { title: "Terms of service · SaveFirst" };

const TOC = [
  { id: "t-agree", title: "Agreeing to these terms" },
  { id: "t-account", title: "Your account" },
  { id: "t-what", title: "What SaveFirst is, and isn’t" },
  { id: "t-data", title: "Your data" },
  { id: "t-use", title: "Fair use" },
  { id: "t-price", title: "Price" },
  { id: "t-service", title: "Changes and downtime" },
  { id: "t-end", title: "Closing your account" },
  { id: "t-liability", title: "Liability" },
  { id: "t-law", title: "Law and disputes" },
  { id: "t-changes", title: "Changes to these terms" },
];

export default function TermsPage() {
  return (
    <DocPage
      eyebrow="Terms of service"
      title={
        <>
          The terms for <em>using SaveFirst.</em>
        </>
      }
      updated={POLICY_DATE}
      toc={TOC}
    >
      <DocSection id="t-agree" n={1} title="Agreeing to these terms">
        <p>
          By creating an account or using the app, you accept these terms and our{" "}
          <Link href="/privacy">Privacy policy</Link>. If you don’t agree, please don’t use SaveFirst.
        </p>
      </DocSection>
      <DocSection id="t-account" n={2} title="Your account">
        <ul>
          <li>You must be 18 or older.</li>
          <li>Use an email address you control, and keep your password and your bank messages token to yourself.</li>
          <li>
            Repeated wrong passwords pause sign-in to protect your account; see the{" "}
            <Link href="/security">Security</Link> page.
          </li>
          <li>
            You’re responsible for what happens in your account. Tell us straight away if you think someone else has got
            in.
          </li>
        </ul>
      </DocSection>
      <DocSection id="t-what" n={3} title="What SaveFirst is, and isn’t">
        <p>
          SaveFirst is a budgeting tool. It isn’t a bank, it doesn’t hold or move your money, and it doesn’t give
          financial, investment or tax advice.
        </p>
        <p>
          Safe to spend, reports, recaps and warnings are worked out from what you enter, so they’re only as accurate as
          your entries. Bank messages are read automatically and can be wrong; check each draft before you log it.
          Exchange rates are European Central Bank rates and can be a day or more behind.
        </p>
      </DocSection>
      <DocSection id="t-data" n={4} title="Your data">
        <p>
          What you put into SaveFirst stays yours. You let us store and process it only to run the app for you, as set
          out in the Privacy policy. You can download or delete it at any time.
        </p>
      </DocSection>
      <DocSection id="t-use" n={5} title="Fair use">
        <p>Please don’t:</p>
        <ul>
          <li>try to get into other people’s accounts or data;</li>
          <li>test our security outside the rules on the Security page;</li>
          <li>
            scrape the app, flood the bank messages address or the feedback form, or use automation to overload it;
          </li>
          <li>use SaveFirst for anything unlawful, including hiding the proceeds of crime.</li>
        </ul>
      </DocSection>
      <DocSection id="t-price" n={6} title="Price">
        <p>
          SaveFirst is free. If we ever add paid features, we’ll tell you at least 30 days ahead, and nothing you use
          today will start costing money without your agreement.
        </p>
      </DocSection>
      <DocSection id="t-service" n={7} title="Changes and downtime">
        <p>
          We work to keep SaveFirst running, but it may sometimes be down for maintenance or because something broke. We
          may change or remove features; if a change takes something you rely on away, we’ll give you notice and time to
          export your data.
        </p>
      </DocSection>
      <DocSection id="t-end" n={8} title="Closing your account">
        <p>
          You can delete your account at any time from Settings › Delete account. We may suspend or close an account
          that breaks these terms. Unless the law stops us, we’ll tell you why and give you a chance to download your
          data first.
        </p>
      </DocSection>
      <DocSection id="t-liability" n={9} title="Liability">
        <p>
          SaveFirst is provided as it is. As far as the law allows, we aren’t responsible for indirect losses, or for
          decisions you make based on numbers in the app. Our total liability to you is limited to ₹1,000. Nothing in
          these terms limits rights you have under the Consumer Protection Act, 2019 or other law that can’t be
          excluded.
        </p>
      </DocSection>
      <DocSection id="t-law" n={10} title="Law and disputes">
        <p>
          These terms are governed by the laws of India. If something goes wrong, write to us first and we’ll try to
          sort it out.
        </p>
      </DocSection>
      <DocSection id="t-changes" n={11} title="Changes to these terms">
        <p>
          We’ll email you and show a notice in the app at least 14 days before a significant change applies. If you keep
          using SaveFirst after that, the new terms apply. Questions go through the{" "}
          <Link href="/contact">Contact page</Link>.
        </p>
      </DocSection>
    </DocPage>
  );
}
