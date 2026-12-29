"use client";

// Marketing landing page (design handoff, Landing and Auth → Landing). All figures are
// fictional sample data.

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ShieldCheck } from "lucide-react";
import SiteHeader from "./SiteHeader";
import AppHeader, { type HeaderAccount } from "./AppHeader";
import AccordionRow from "./site/Accordion";
import LandingProductPreviews from "./site/LandingProductPreviews";
import LandingConnections from "./site/LandingConnections";
import { ExampleMoneyProvider } from "./site/ExampleMoney";
import {
  BankDraftExamples,
  ExpenseExample,
  PlanExample,
  ReportExample,
  FinancialSummaryExample,
  UntilPaydayExample,
} from "./site/LandingExamples";
import SafeToSpendExample from "./SafeToSpendExample";
import Reveal from "./ui/Reveal";
import Logo from "./Logo";
import CookieBanner from "./CookieBanner";
import LandingCtaBar from "./site/LandingCtaBar";
import { BANK_SMS_GUIDE } from "./site/docLinks";

// Short labels for the one-line footer (design handoff v11, Landing footer).
const FOOTER_LINKS: Array<[string, string]> = [
  ["/about", "About"],
  ["/whats-new", "What’s new"],
  ["/faq", "FAQ"],
  ["/help", "Help"],
  ["/privacy", "Privacy"],
  ["/terms", "Terms"],
  ["/cookies", "Cookies"],
  ["/security", "Security"],
  ["/contact", "Contact"],
];

const H2 = "m-0 font-serif text-[clamp(40px,5vw,64px)] leading-none font-normal tracking-[-0.015em] text-balance";
const CARD = "rounded-[20px] border border-line bg-tile";
const PRIMARY =
  "flex h-[50px] items-center gap-2.5 rounded-full bg-lime px-6 text-[15px] font-bold text-lime-ink transition-[transform,box-shadow] duration-150 hover:-translate-y-0.5 hover:text-lime-ink hover:shadow-[0_12px_30px_-12px_var(--lime)] active:scale-[.97]";

const FAQ: Array<[string, string]> = [
  [
    "Do I need to connect my bank?",
    "SaveFirst has no bank connection. Log income and expenses yourself or use an iPhone Shortcut to turn bank alerts into drafts you review before saving.",
  ],
  [
    "What counts as safe to spend?",
    "Safe to spend starts with confirmed income and any money carried in. It accounts for savings, bills, carried-over card debt, trips and logged spending. The Dashboard shows the amount left for the cycle and divides it by the days remaining to show a daily allowance.",
  ],
  [
    "How are bonuses and incentives handled?",
    "Choose Other income when you record a bonus. If it arrives just before payday, you can assign it to the next cycle. On the last day of the cycle, choose how much to carry forward, save or put toward goals.",
  ],
  [
    // Handoff README: recurring items never record themselves; they show as due until you tap Record.
    "Can rent and subscriptions repeat every month?",
    "Yes. Mark an expense as monthly and choose a due day if it has one. Track what’s due in Bills & recurring, then record the payment when it happens.",
  ],
  [
    "Can I split expenses with friends?",
    "Yes. Log a shared expense whether you paid or someone else did. Choose an equal split, custom amounts or a ratio, and track repayments in Ledger.",
  ],
  [
    "How do credit cards affect my budget?",
    "A card purchase counts toward spending when you log it. Paying the bill reduces your bank balance and card debt. Unpaid card debt carries into the next pay cycle.",
  ],
  [
    "Is it free?",
    "Yes. Adults can create a free account with email or Google where available, then set up a pay cycle and savings target.",
  ],
];

export default function Landing({ account = null }: { account?: HeaderAccount | null }) {
  const [faq, setFaq] = useState(0);

  return (
    <ExampleMoneyProvider>
      <div id="top" className="min-h-screen w-full overflow-x-clip">
        {account ? (
          <div className="sticky top-0 z-50 bg-bg">
            <div className="mx-auto max-w-[1200px] px-6 pt-[18px] max-[480px]:px-4">
              <AppHeader account={account} home="#top" signOutTo="/">
                <Link
                  href="/dashboard"
                  className="flex h-[38px] items-center gap-2 rounded-full bg-lime px-4 text-sm font-bold text-lime-ink transition-[transform,box-shadow] duration-200 hover:-translate-y-px hover:text-lime-ink hover:shadow-[0_8px_24px_-10px_var(--lime)] active:scale-[.96] max-[559px]:hidden"
                >
                  Open dashboard
                  <ArrowRight size={16} />
                </Link>
              </AppHeader>
            </div>
          </div>
        ) : (
          <SiteHeader nav />
        )}

        {/* Hero */}
        <section className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-14 px-6 pt-[72px] pb-24">
          <div className="flex min-w-0 flex-[1_1_460px] flex-col gap-[26px]">
            <span className="eyebrow">Savings-first budgeting</span>
            <h1 className="m-0 font-serif text-[clamp(52px,7vw,92px)] leading-[.95] font-normal tracking-[-0.02em] text-balance">
              Know what’s safe to spend <em className="text-lime-text">until payday.</em>
            </h1>
            <p className="m-0 max-w-[500px] text-lg text-pretty text-ink-2">
              Record what comes in and what you spend. Your Dashboard shows what’s left for this pay cycle after your
              savings, bills, debt and recorded spending, plus how much that gives you per day.
            </p>
            <div className="flex flex-wrap gap-2.5">
              <Link href={account ? "/dashboard" : "/signup"} className={PRIMARY}>
                {account ? "Open dashboard" : "Create free account"}
                <ArrowRight size={16} />
              </Link>
              {!account && (
                <Link
                  href="/login"
                  className="flex h-[50px] items-center rounded-full border border-line-2 px-[22px] text-[15px] font-semibold text-ink transition-colors hover:border-ink-2 hover:text-ink active:scale-[.97]"
                >
                  Sign in
                </Link>
              )}
            </div>
            <span className="flex items-center gap-2 text-[13px] text-muted">
              <ShieldCheck size={14} className="text-lime-text" />
              Free to use. No bank login required.
            </span>
          </div>

          <div className="min-w-0 flex-[1_1_460px]">
            <SafeToSpendExample />
          </div>
        </section>

        <section id="dashboard" aria-labelledby="dashboard-title" className="scroll-mt-16 border-t border-line">
          <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-6 py-[clamp(3rem,7vw,5.5rem)]">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex max-w-[620px] flex-col gap-2">
                <span className="eyebrow">Dashboard · Example</span>
                <h2 id="dashboard-title" className={H2}>
                  See how your pay cycle is going.
                </h2>
              </div>
              <p className="m-0 max-w-[360px] text-pretty text-ink-2">
                See how the balance changed since the cycle started and what might be left on payday. Hover, tap, or use
                the arrow keys on the graph to check a day’s spending and payments.
              </p>
            </div>
            <div className="flex flex-wrap items-start gap-4">
              <UntilPaydayExample />
              <div className="min-w-0 flex-[2_1_390px]">
                <ExpenseExample />
              </div>
            </div>
            <div className={`${CARD} px-6 py-5`}>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex max-w-[650px] flex-col gap-1">
                  <h3 className="m-0 font-serif text-[28px] leading-none font-normal">Review bank messages</h3>
                  <p className="m-0 text-sm text-ink-2">
                    Forward bank alerts with an iPhone Shortcut and review expense, income and reimbursement drafts.
                  </p>
                </div>
                <Link
                  href={BANK_SMS_GUIDE}
                  className="text-sm font-semibold text-lime-text underline underline-offset-4"
                >
                  Bank message setup <span aria-hidden>›</span>
                </Link>
              </div>
              <BankDraftExamples />
            </div>
          </div>
        </section>

        <section id="reports" aria-labelledby="reports-title" className="scroll-mt-16 border-t border-line">
          <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-6 py-[clamp(3rem,7vw,5.5rem)]">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex max-w-[620px] flex-col gap-2">
                <span className="eyebrow">Reports · Example</span>
                <h2 id="reports-title" className={H2}>
                  Compare cycles and plan the next.
                </h2>
              </div>
              <p className="m-0 max-w-[360px] text-pretty text-ink-2">
                Compare each month’s recorded income with what went to savings, investments, bills and spending. The
                summary below brings those figures together with card payments and outstanding debt.
              </p>
            </div>
            <ReportExample />
            <FinancialSummaryExample />
            <PlanExample />
          </div>
        </section>

        <LandingProductPreviews signedIn={!!account} />
        <LandingConnections signedIn={!!account} />

        {/* FAQ */}
        <section id="faq" className="scroll-mt-16 border-t border-line">
          <div className="mx-auto flex max-w-[1200px] flex-wrap gap-x-16 gap-y-10 px-6 py-24">
            <div className="flex flex-[1_1_280px] flex-col gap-3">
              <span className="eyebrow">FAQ</span>
              <h2 className="m-0 font-serif text-[clamp(40px,5vw,64px)] leading-none font-normal">Questions</h2>
              <Link
                href="/faq"
                className="self-start text-[14px] font-semibold text-lime-text underline decoration-line-2 underline-offset-[3px] hover:text-ink hover:decoration-ink"
              >
                See all questions
              </Link>
            </div>
            <Reveal landing className="min-w-0 flex-[2_1_520px] border-t border-line-2">
              {FAQ.map(([question, answer], i) => (
                <AccordionRow
                  key={question}
                  title={question}
                  open={faq === i}
                  onToggle={() => setFaq(faq === i ? -1 : i)}
                >
                  <p className="m-0 pr-10 pb-[22px] text-pretty text-ink-2">{answer}</p>
                </AccordionRow>
              ))}
            </Reveal>
          </div>
        </section>

        {/* Call to action */}
        <section className="px-6 pb-24">
          <Reveal
            landing
            className="mx-auto flex max-w-[1152px] flex-wrap items-end justify-between gap-8 rounded-3xl bg-lime p-[clamp(36px,6vw,72px)] text-lime-ink"
          >
            <h2 className="m-0 max-w-[680px] font-serif text-[clamp(40px,5.6vw,72px)] leading-[.98] font-normal tracking-[-0.015em] text-balance">
              Set a savings target. <em>Build your budget around it.</em>
            </h2>
            <Link
              href={account ? "/dashboard" : "/signup"}
              className="flex min-h-[54px] items-center gap-2.5 rounded-full bg-[#0b0b0c] px-[26px] text-base font-bold text-[#f2f2ee] transition-transform duration-150 hover:-translate-y-0.5 hover:text-[#f2f2ee] active:scale-[.97]"
            >
              {account ? "Open dashboard" : "Create free account"}
              <ArrowRight size={16} />
            </Link>
          </Reveal>
        </section>

        <footer className="border-t border-line">
          <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-7 gap-y-3.5 px-6 py-7 text-[13px] text-muted">
            <Logo size={24} />
            <span>Savings-first budgeting by pay cycle.</span>
            <span className="ml-auto flex flex-wrap gap-x-5 gap-y-2">
              {account ? (
                <Link href="/dashboard" className="text-muted hover:text-ink">
                  Open dashboard
                </Link>
              ) : (
                <>
                  <Link href="/login" className="text-muted hover:text-ink">
                    Sign in
                  </Link>
                  <Link href="/signup" className="text-muted hover:text-ink">
                    Create account
                  </Link>
                </>
              )}
              {FOOTER_LINKS.map(([href, label]) => (
                <Link key={href} href={href} className="text-muted hover:text-ink">
                  {label}
                </Link>
              ))}
              <span>© 2026</span>
            </span>
          </div>
        </footer>
        <LandingCtaBar signedIn={!!account} />
        <CookieBanner />
      </div>
    </ExampleMoneyProvider>
  );
}
