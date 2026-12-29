import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import DocPage, { DocRows, DocSection, LIME_BUTTON, LINE_BUTTON } from "@/components/site/DocPage";
import { BANK_SMS_GUIDE } from "@/components/site/docLinks";

export const metadata: Metadata = { title: "About · SaveFirst" };

const TOC = [
  { id: "a-why", title: "Why it exists" },
  { id: "a-how", title: "How we build it" },
  { id: "a-who", title: "Who’s behind it" },
  { id: "a-talk", title: "Tell us what you think" },
];

export default function AboutPage() {
  return (
    <DocPage
      eyebrow="About"
      title={
        <>
          Budgeting that starts with <em>what you keep.</em>
        </>
      }
      lede="SaveFirst is a budgeting app for monthly pay cycles. See what you can spend after setting aside savings and bills, and how much that gives you per day until payday."
      toc={TOC}
    >
      <DocSection id="a-why" n={1} title="Why it exists">
        <p>
          Most budgeting apps show you what you spent once the month is over. By then the money you meant to save has
          often gone too. SaveFirst works in the other order: savings and bills come out first, and spending works from
          what’s left, so a problem shows up in week two while there’s still time to adjust.
        </p>
      </DocSection>
      <DocSection id="a-how" n={2} title="How we build it">
        <DocRows
          rows={[
            [
              "No bank login",
              <>
                Log entries yourself or use an <Link href={BANK_SMS_GUIDE}>iPhone Shortcut</Link> to forward bank texts.
                Review payments and credits before recording them as expenses, income or linked reimbursements.
              </>,
            ],
            [
              "Safe to spend",
              <>
                Start with recorded income and any money you carried into the cycle. The Dashboard accounts for savings,
                bills, carried-over card debt and logged spending, including trip purchases. It shows what’s left for
                the cycle and how much that gives you per day. <Link href="/">See an example on the home page.</Link>
              </>,
            ],
            [
              "Choose where leftovers go",
              "On the last day of the cycle, choose how much to carry forward, save or put toward goals. If there’s money left and you haven’t decided, the Dashboard keeps the review available until you allocate it.",
            ],
            [
              "See how your spending changes",
              <>
                Compare pay cycles in Reports. See where income came from, what went to bills and spending, how much you
                saved or invested, and what you still owe. <Link href="/#reports">Try the Reports example.</Link>
              </>,
            ],
            [
              "Shared costs count your share",
              "Split everyday and trip expenses whether you paid or someone else did. Record repayments in Ledger without counting the spending twice.",
            ],
            [
              "Your data stays yours",
              "Download everything as JSON or CSV whenever you like, and delete your account from Settings. No ads, and nothing sold.",
            ],
            [
              "Works where you spend",
              "Install it on your phone’s Home Screen. If you allow notifications, you can get reminders to review your cycle, log your salary or check a new bank draft.",
            ],
            [
              "Only the emails you want",
              "Account and security emails, plus bill reminders, a weekly summary and recaps you can turn off from any of them.",
            ],
          ]}
        />
      </DocSection>
      <DocSection id="a-who" n={3} title="Who’s behind it">
        <p>SaveFirst is an independent project built and run in India. It’s free to use.</p>
      </DocSection>
      <DocSection id="a-talk" n={4} title="Tell us what you think">
        <p>
          Bugs, ideas and complaints all go through the <Link href="/contact">Contact page</Link>, or Send feedback in
          the account menu once you’re signed in.
        </p>
        <div className="flex flex-wrap gap-2.5 pt-2">
          <Link href="/signup" className={LIME_BUTTON}>
            Create free account
            <ArrowRight size={16} aria-hidden />
          </Link>
          <Link href="/contact" className={LINE_BUTTON}>
            Contact us
          </Link>
        </div>
      </DocSection>
    </DocPage>
  );
}
