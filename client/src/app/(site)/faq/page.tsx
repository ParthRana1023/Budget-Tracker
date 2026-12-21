import type { Metadata } from "next";
import Link from "next/link";
import DocPage, { StillStuck } from "@/components/site/DocPage";
import FaqList, { type FaqGroup } from "@/components/site/FaqList";
import { BANK_SMS_GUIDE } from "@/components/site/docLinks";

export const metadata: Metadata = { title: "FAQ · SaveFirst" };

// Answers follow the app (the landing FAQ's wording where they overlap): recurring items show as
// due and are added on Record; bonuses are other income; links and codes last an hour.
const GROUPS: FaqGroup[] = [
  {
    id: "q-basics",
    title: "The basics",
    qs: [
      [
        "What is SaveFirst?",
        "A budgeting app for people paid a monthly salary. It sets aside your savings and fixed bills the day your salary lands, and shows what’s left as one daily safe-to-spend number.",
      ],
      [
        "Do I need to connect my bank?",
        "You can log income and expenses yourself or review drafts forwarded by an iPhone Shortcut. SaveFirst never connects to your bank account.",
      ],
      ["Is it free?", "Yes. Create an account with your email and start your first cycle today."],
      [
        "Does it work on my phone?",
        "Open SaveFirst in your phone’s browser and add it to your Home Screen. The installed app starts with a branded page and shows an offline screen if you have no connection.",
      ],
    ],
  },
  {
    id: "q-money",
    title: "Money and numbers",
    qs: [
      [
        "What counts as safe to spend?",
        "Confirmed income, minus your savings target, minus fixed bills not yet paid, minus flexible spending so far. Divided by the days left, it becomes your daily number.",
      ],
      [
        "What’s a cycle?",
        "The time from one payday to the next. You set your payday in Settings › Budget plan, and each new cycle starts on that day.",
      ],
      [
        "How are bonuses and incentives handled?",
        "Record them as other income once they reach your bank. They count toward this cycle straight away, and whatever is left at payday is split by your leftover rule.",
      ],
      [
        "Can rent and subscriptions repeat every month?",
        "Yes. Mark an expense as monthly and pick a day from 1 to 28. On that day it shows as due, and it’s added only when you tap Record, so nothing is counted twice.",
      ],
      [
        "Can I log a shared expense someone else paid for?",
        "Yes. Choose Someone else paid when logging an everyday or trip expense, pick the payer, and choose Equally, Custom amounts or By ratio. Your share counts toward spending on the expense date.",
      ],
      [
        "Can I split one expense across several categories?",
        "In Log expense, choose Split across categories and pick two to five categories. Divide the total equally, enter custom amounts or use a ratio. It stays one Ledger entry, and each part counts in its category.",
      ],
      [
        "Can I set a reminder for my credit card bill?",
        "Open the card in Settings › Credit cards and choose a Monthly reminder day. It adds a push reminder while the statement is unpaid. Short months use the last day, and dates that overlap the automatic reminders send one push.",
      ],
      [
        "Where do reimbursements show up?",
        "Money you pay back or receive appears as a separate entry in Ledger on the payment date. If it covers more than one share, open the grouped entry to see the breakdown. The payment settles the balance without counting the expense again.",
      ],
      [
        "What does the Until payday range mean?",
        "The line estimates what will be left on payday after bills and everyday spending. After three finished cycles with enough spending history, the range shows where you might land at your usual pace. One-off purchases can change the outcome.",
      ],
      [
        "Can I change a category limit for just one cycle?",
        "Yes. Open Reports › Plan ahead › Suggestions, tap Apply and choose the named month. It applies to that pay cycle only. Every month from now changes your regular limit, and either choice has Undo.",
      ],
      [
        "Does SaveFirst record detected monthly payments for me?",
        "No. After three similar payments in consecutive months, Home or Bills & recurring can suggest adding one. If you choose Make recurring, future payments appear as due until you record them. Choose Not recurring to stop that suggestion.",
      ],
      [
        "Can I use more than one currency?",
        "Yes. Entries in other currencies are converted at European Central Bank rates. You can also switch your base currency in Settings; the switch applies from your next cycle.",
      ],
    ],
  },
  {
    id: "q-loans",
    title: "Loans and net worth",
    qs: [
      [
        "How do loans fit into my budget?",
        "Add each loan in Debts. Its EMI can be one of your fixed bills, so it’s set aside on payday like rent. Debts shows what’s left, the interest and your debt-free date.",
      ],
      [
        "How is net worth worked out?",
        "Your bank balance, cash in hand, investments and what people owe you, less card dues, loans and what you owe people. Goal money is already in your bank, so it isn’t counted twice.",
      ],
      [
        "Does What if change my plan?",
        "Not until you apply it. Save first and salary changes go back to your Budget plan, where you choose when they start; an extra loan payment is added to your payoff plan. Cuts and purchases stay a what-if.",
      ],
    ],
  },
  {
    id: "q-bank",
    title: "Bank messages and recaps",
    qs: [
      [
        "How do bank messages work?",
        "An iPhone Shortcut forwards alerts that match your bank’s message keywords. SaveFirst can read outgoing and incoming alerts and opens them as drafts with the amount and payee prefilled when available. Note starts blank.",
      ],
      [
        "How do I record money received from a bank text?",
        "In Dashboard › Bank messages, choose Record income for income or Link reimbursement to settle the outstanding share of an eligible expense. Only income affects Safe to Spend.",
      ],
      ["Will it log anything without asking me?", "No. A draft doesn’t count towards your budget until you log it."],
      [
        "What are recaps?",
        "A short story at the end of each pay cycle and each year: what you saved, where the money went and your no-spend streaks. You can turn recap notifications off in Settings › Notifications.",
      ],
      [
        "Can I share a recap?",
        "Yes. Open a recap and tap Share this recap to make a Story or Square image. Amounts are hidden unless you choose to show them, and the image doesn’t link to your account.",
      ],
    ],
  },
  {
    id: "q-account",
    title: "Privacy and your account",
    qs: [
      [
        "Who can see my data?",
        "Only you. Each account can only read its own entries, and we never sell data or use it for advertising. The Privacy policy has the details.",
      ],
      [
        "How do I download or delete my data?",
        "Settings › Data › Download all my data gives you JSON or CSV. Settings › Delete account removes everything.",
      ],
      [
        "I forgot my password.",
        "On the sign-in page, choose Forgot password and enter your email. The reset link works for an hour. You can also sign in with a link or code sent to your email.",
      ],
      [
        "Why is my sign-in paused?",
        "After 10 wrong tries in a day, password sign-in to that account pauses for 24 hours. You can still sign in with a code or link sent to your email. We also email you a link that unlocks it straight away and asks for a new password. It works once, for an hour. Resetting your password from Forgot password lifts the pause too.",
      ],
      [
        "What emails will I get?",
        "A welcome, an alert when a new browser signs in, and notice of policy changes. Bill reminders, the weekly summary and recaps by email are your choice: change them in Settings › Notifications or from the link at the bottom of each email.",
      ],
    ],
  },
];

export default function FaqPage() {
  return (
    <DocPage
      eyebrow="FAQ"
      title={
        <>
          Questions, <em>answered.</em>
        </>
      }
      lede={
        <>
          The things people ask most. For step-by-step guides, see{" "}
          <Link
            href="/help"
            className="text-lime-text underline decoration-line-2 underline-offset-[3px] hover:text-ink"
          >
            Help
          </Link>
          .
        </>
      }
      toc={GROUPS.map(({ id, title }) => ({ id, title }))}
    >
      <FaqList groups={GROUPS} />
      <p>
        <Link href={BANK_SMS_GUIDE}>Open the iPhone Shortcut setup guide</Link> for bank-specific keywords, the iOS 27
        prompt and manual setup.
      </p>
      <StillStuck />
    </DocPage>
  );
}
