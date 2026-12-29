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
      [
        "Is it free?",
        "Yes. If you’re at least 18, enter your first and last names and create a free account with email or Google where available.",
      ],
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
        "Safe to spend starts with recorded income and money carried in. It accounts for savings, bills, carried-over card debt and logged spending, including trip purchases. The Dashboard divides what’s left by the days remaining. Planned savings show only as income funds them.",
      ],
      [
        "What does the Safe to spend example show?",
        "The home page and the wide-screen signup and sign-in pages use the Dashboard card with a fictional pay cycle. The weekly bars compare each day’s flexible spending with what’s usual for that weekday. The breakdown shows the cycle’s income and how it’s allocated.",
      ],
      [
        "What’s a cycle?",
        "The time from one payday to the next. You set your payday in Settings › Budget plan, and each new cycle starts on that day.",
      ],
      [
        "How are bonuses and incentives handled?",
        "Record them as other income once they reach your bank. You can assign early income to the next cycle. Choose where any leftover goes when you review the cycle.",
      ],
      [
        "What happens to money left at payday?",
        "On the last day of your cycle, open Review cycle in Dashboard Notices. Choose how much to carry forward, move to savings or put toward goals. If money is still waiting for a decision in the new cycle, the notice stays visible and the review opens the first time you return each day until you move it.",
      ],
      [
        "Why did I get a Record salary reminder?",
        "It’s the first day of a new cycle and SaveFirst expects salary from your plan or recurring income. If you already recorded this cycle’s pay, including an early salary for that cycle, the reminder stays hidden.",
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
        "Why does my card debt show up in the next cycle?",
        "The unpaid card balance carries across payday and reduces what’s available to spend. On the Dashboard, Safe to spend shows how much card debt carried over. The Debt total includes outstanding card balances and loans. Recording a card bill payment reduces your bank balance and debt without counting the original purchases again.",
      ],
      [
        "What if the cash in my wallet is different from Cash in hand?",
        "Open Count my cash on the Dashboard. Choose Fix old entries to correct a recorded amount, Log new expense for missing cash or Record income for extra cash. A missing entry can be dated in this cycle or the previous one, and deleting it from Ledger reverses its effect on Cash in hand.",
      ],
      [
        "Can I get reminders to check my balances?",
        "Dashboard Notices can remind you when it has been at least seven days since your last bank check or cash count. Choose Check now, Count now or Remind me tomorrow.",
      ],
      [
        "Where do reimbursements show up?",
        "Money you pay back or receive appears as a separate entry in Ledger on the payment date. If it covers more than one share, open the grouped entry to see the breakdown. The payment settles the balance without counting the expense again.",
      ],
      [
        "How do I read the Until payday graph?",
        "Start, Today and Payday show balances below the graph. Today moves between the two dates as the cycle progresses. Scheduled payment names and amounts sit below the graph. Hover, tap or use the arrow keys to see a day’s balance and payments.",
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
        "Add each loan in Debts. You can link its EMI to a recurring payment so the budget sets money aside for it. Plan ahead shows scheduled loan payments under Debt, separately from bills such as rent. Debts shows what’s left on the loan, the interest and your debt-free date.",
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
    id: "q-reports",
    title: "Reports and chart colors",
    qs: [
      [
        "Why don’t I see every report range?",
        "1M compares with the previous cycle and All time uses your full available history. 3M, 6M and 12M appear once there are entries in each of the preceding months for that range. The tabs, range selector and Include trips switch stay below the navbar as you scroll.",
      ],
      [
        "What counts toward Savings in Month over month?",
        "The chart includes income-funded set-asides from completed cycles, savings you recorded and leftover money you moved to savings. Amounts moved into investments appear under Invested.",
      ],
      [
        "Does Reports include trips?",
        "Include trips is on when you open Reports. Turn it off to leave trip spending out of everyday comparisons. The trip budget is for planning, and logged purchases count in the cycle in which you spent the money.",
      ],
      [
        "What’s the difference between Debt and the orange part of Spent?",
        "The orange part shows spending from that period still unpaid on a card. It’s included in the Spent total. The Debt row shows the full outstanding balance at the end of the period, or today for the current one, including earlier debt and loans.",
      ],
      [
        "Can I change the colors used in charts?",
        "In Settings › Colors & palettes, pick a preset or customize colors for light and dark mode. You can set colors for chart series, categories, payment methods and credit cards. They sync with your account.",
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
        "Can I get an alert when a bank draft is ready?",
        "Allow push notifications on your device. Tap New bank message to open the draft in SaveFirst. The notification leaves the amount and payee inside the app.",
      ],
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
        "Your budget entries and profile photo require access to your account. SaveFirst and the providers listed in the Privacy policy process data to operate the service. We never sell it or use it for advertising.",
      ],
      [
        "How do I download or delete my data?",
        "Go to Settings › Data › Download account data for JSON or a spreadsheet CSV. Delete account removes your active account and budget entries. Support, security and backup records can have separate retention periods. Use the Contact page to request other records.",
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
