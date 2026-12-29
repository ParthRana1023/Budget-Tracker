// What's new (design handoff v11): releases labelled by date only, no version numbers (decision
// D6). Newest first. Dates are when each handoff plan shipped in this repo; keep items to what the
// app actually does. The newest date also marks the "what's new" notice as seen (Phase 4).

/** @typedef {"New" | "Improved" | "Fixed"} Tag */
/**
 * `highlights`: up to three short lines for the Dashboard's what's new notice (else the first items).
 * @typedef {{ id: string, date: string, label: string, headline: string, highlights?: string[], items: Array<[Tag, string]> }} Release
 */

/** @type {Release[]} */
export const RELEASES = [
  {
    id: "r-2026-12-29",
    date: "2026-12-29",
    label: "29 Dec 2026",
    headline: "Review leftovers on payday and see more in Reports",
    highlights: [
      "Choose where your leftover goes",
      "Get Dashboard notices on your phone",
      "See income, spending, savings and debt together",
    ],
    items: [
      [
        "New",
        "Review your cycle on its last day. If there’s still money to allocate after payday, the notice stays on the Dashboard and the review opens once a day when you return. Carry it forward, save it or put it toward goals.",
      ],
      [
        "New",
        "If you expect a salary, Record salary appears on the first day of the cycle unless you’ve already logged this cycle’s pay. Bank checks and cash counts have weekly reminders with a Remind me tomorrow option.",
      ],
      [
        "New",
        "Allow phone notifications to get Dashboard notices and alerts for new bank drafts. Tap a draft alert to review it in SaveFirst.",
      ],
      [
        "Improved",
        "Reports Overview breaks down salary and other income, bills and spending, savings and the savings rate, investments, card payments, and outstanding debt. Savings includes income-funded set-asides from completed cycles and rollover assigned to savings.",
      ],
      [
        "Improved",
        "Include trips starts on in Reports. Spending habits compares current-month top payees with the average through the same day in the selected history. Credit card bills are labeled by statement month.",
      ],
      [
        "Improved",
        "Trip budgets are for planning. Logged trip purchases count in their own cycle. The Safe to spend card shows income-funded planned savings and shades unpaid card purchases inside Spent.",
      ],
      [
        "Improved",
        "Figures count up more gradually, and changing report filters replays the charts. Category average markers move before their spending bars fill, savings dots appear as the line reaches them, and Plan ahead draws the pay bar before the rows beneath it.",
      ],
      [
        "Improved",
        "Adults enter their first and last names when signing up with email or Google. Family invitations can be handled from Dashboard Notices or email. If Google provides a photo, you can choose to save a private copy as your avatar.",
      ],
      [
        "Fixed",
        "The payday job catches up after missed runs, and a failed notification can retry for its own email or device. Budget calculations wait for required exchange rates.",
      ],
      [
        "Improved",
        "The home page shows the Reports financial summary with example figures. The Safe to spend breakdown fills the preview on the home, sign-in and signup pages.",
      ],
      [
        "Improved",
        "The Home Screen launch and Dashboard loading screens share the Safe to spend bar’s colors and growth. The previous page fades during a tab switch, and the loading screen appears only on slower switches.",
      ],
      [
        "Improved",
        "Until payday keeps dates and balances together below the graph, with Today moving between Start and Payday. Scheduled payment labels wrap below the graph so nearby payments stay readable.",
      ],
      [
        "Fixed",
        "The Savings rate line draws when the chart comes into view. In Month over month, the income line rocks briefly on landing and then stays level as the slower-growing stack pushes it toward the income reference.",
      ],
    ],
  },
  {
    id: "r-2026-12-24",
    date: "2026-12-24",
    label: "24 Dec 2026",
    headline: "Compare more pay cycles and see what you still owe",
    highlights: [
      "Compare recent cycles or all available history",
      "See what card debt carried over",
      "Choose your chart colors",
    ],
    items: [
      [
        "Improved",
        "The home page and wide-screen signup and sign-in pages share the Dashboard’s Safe to spend card. The fictional cycle shows the daily allowance, weekly spending comparison and cycle breakdown. The home page also uses the app’s Plan ahead, Until payday, Month over month, Record interest and Log expense controls with example data. Follow the home page from Dashboard and Reports through Trips, Investments, Debts, People, Family and Recaps. Try the sample Ledger, investment filters and payoff planner with fictional data.",
      ],
      [
        "Improved",
        "Report tabs, Include trips and the month filters stay below the navbar. Compare with the previous cycle or all available history. The 3M, 6M and 12M ranges appear when each month in the range has entries.",
      ],
      [
        "Improved",
        "Month over month uses stacked bars for Savings, Invested, Bills and Spent, with a dashed income line and a separate outstanding Debt figure. Unpaid card spending is highlighted inside Spent. Savings includes the money set aside under your plan and any leftover you send to savings on payday.",
      ],
      [
        "Improved",
        "Monthly bars grow one segment at a time, income lines drop and settle, and spending calendar tiles fill from the bottom. Changing Include trips replays the charts as they come into view.",
      ],
      [
        "Improved",
        "Spending calendar tiles and weekday bars each have their own low, moderate and high spending scale. Weekly spending and top payee bars show lower, similar or higher spending compared with the relevant baseline.",
      ],
      [
        "Fixed",
        "Unpaid card debt carries across payday. Safe to spend shows the amount carried over and the total outstanding debt, and Plan ahead sets out debt payments separately from bills.",
      ],
      [
        "Improved",
        "Forecasts, alerts and limit suggestions use more of your recorded spending patterns and distinguish one-off spending from usual spending when there is enough history.",
      ],
      [
        "New",
        "Colors & palettes in Settings lets you pick a preset or customize chart, category, payment method and card colors for light and dark mode. Your choices sync across devices. Expense category tiles and payment method selections use those colors.",
      ],
      [
        "Fixed",
        "Count my cash lets you correct old entries or prefill a missing cash expense or income in either of the two most recent cycles. Cash in hand updates when you save, edit or delete the entry.",
      ],
      [
        "Fixed",
        "Split category selection uses the tiles at the top of Log expense, split saves avoid the database error, and discard confirmation buttons stay together.",
      ],
    ],
  },
  {
    id: "r-2026-12-22",
    date: "2026-12-22",
    label: "22 Dec 2026",
    headline: "Review bank credits and split spending across categories",
    highlights: [
      "Review incoming bank payments",
      "Split expenses across categories",
      "Pick a monthly card reminder day",
    ],
    items: [
      [
        "Improved",
        "Bank messages understand formats such as HSBC’s Paid and HDFC’s Sent. Review outgoing drafts as expenses and record incoming credits as income or link them to a shared expense as a reimbursement.",
      ],
      [
        "New",
        "The iPhone Shortcut setup guide in Settings and Help has bank-specific keywords, a custom option and a prompt you can copy into Shortcuts on iOS 27 with Apple Intelligence.",
      ],
      [
        "Improved",
        "SMS drafts prefill Payee and leave Note blank. Log again brings back the original payee and note separately.",
      ],
      ["Improved", "Split one expense across two to five categories with Equally, Custom amounts or By ratio."],
      [
        "New",
        "Choose an extra monthly push reminder per credit card. It only sends while the statement is unpaid, and overlapping reminders send once.",
      ],
      [
        "Improved",
        "Home Screen installs open a branded launch page before the Dashboard and show the offline page when disconnected.",
      ],
    ],
  },
  {
    id: "r-2026-12-19",
    date: "2026-12-19",
    label: "19 Dec 2026",
    headline: "Split shared expenses and track repayments",
    highlights: ["Log an expense you paid or someone else paid", "See each reimbursement in Ledger"],
    items: [
      [
        "New",
        "Record an everyday expense someone else paid. Your share counts on the expense date, and paying them back settles what you owe.",
      ],
      [
        "Improved",
        "Choose Equally, Custom amounts or By ratio for shared expenses in both everyday spending and Trips.",
      ],
      [
        "Improved",
        "Money paid back or received appears as its own Ledger entry. Open a grouped payment to see the shares it covered.",
      ],
    ],
  },
  {
    id: "r-2026-12-18",
    date: "2026-12-18",
    label: "18 Dec 2026",
    headline: "See what might be left by payday",
    highlights: [
      "See a likely range for what’s left on payday",
      "Try a suggested category limit for one pay cycle",
      "Spot monthly payments and plan for seasonal spending",
    ],
    items: [
      [
        "New",
        "Until payday learns from your finished cycles and shows a range after three cycles with enough history.",
      ],
      [
        "New",
        "Reports › Plan ahead ranks category limit suggestions. Apply one for the next cycle only or change your regular limit, with Undo after either choice.",
      ],
      ["New", "Home can suggest making a payment recurring or starting a savings goal ahead of seasonal spending."],
      [
        "New",
        "Two push alerts: a possible shortfall before payday, and Monthly payment found, which you can turn on in Notifications.",
      ],
      [
        "Fixed",
        "Ledger stays visible when you open it on a phone, and the installed app uses a single loading screen.",
      ],
    ],
  },
  {
    id: "r-2026-12-16",
    date: "2026-12-16",
    label: "16 Dec 2026",
    headline: "Loans, net worth and what if",
    highlights: [
      "Track loans, log EMIs and plan to be debt-free sooner",
      "See your net worth and how it changed",
      "Try a what if before changing your plan",
    ],
    items: [
      [
        "New",
        "Debts: add your loans, log each EMI (or let its bill log it), and see what’s left, the interest and when the last EMI is.",
      ],
      [
        "New",
        "Payoff planner: pay a little extra each month, by highest interest or smallest loan first, and save the plan.",
      ],
      [
        "New",
        "Net worth: what you have less what you owe, why it changed, and a 12-month chart. Fill in a month that wasn’t tracked.",
      ],
      ["New", "Net worth and Debts tiles on the Dashboard."],
      [
        "New",
        "What if in Settings › Budget plan: try a raise, saving more, a big purchase or paying loans faster, and see what moves before you apply it.",
      ],
      [
        "New",
        "Four push alerts: spending ahead of pace, a bill that went up, loan milestones, and your net worth on the 1st (off until you turn it on).",
      ],
      ["Fixed", "Fix old entries in Account balance now works for repayments, settle-ups and cash withdrawals too."],
    ],
  },
  {
    id: "r-2026-12-15",
    date: "2026-12-15",
    label: "15 Dec 2026",
    headline: "Safer sign-in and steadier saves",
    highlights: [
      "A paused sign-in still lets you in with an email code",
      "Theme changes fade smoothly",
      "Category and recurring changes save all at once",
    ],
    items: [
      ["Improved", "A paused sign-in stops passwords only: an emailed code or link, or Google, still signs you in."],
      ["Improved", "The unlock email opens a page with an Unlock button, so email scanners can’t use the link up."],
      ["New", "Switching between dark and light fades smoothly."],
      ["Improved", "Setting a new password, including from Forgot password, lifts a paused sign-in straight away."],
      ["Improved", "Wrong current passwords in Settings › Password count toward the sign-in pause."],
      ["Improved", "Signing in with an emailed link now shows in your sign-in history."],
      ["Improved", "The Dashboard loads faster."],
      [
        "Fixed",
        "Changes in the Categories and Recurring items popups save all together, or not at all if something fails.",
      ],
      ["Fixed", "Reminders that failed to send are tried again in the next hour instead of being skipped."],
      ["Fixed", "Accounts with more than 1,000 entries get correct reminders, summaries and payday moves."],
      ["Fixed", "Money back on trips adds up whatever a person is called."],
    ],
  },
  {
    id: "r-2026-12-13",
    date: "2026-12-13",
    label: "13 Dec 2026",
    headline: "Bank messages, recaps and streaks",
    highlights: [
      "Forward bank texts and log them as drafts",
      "A recap story for every cycle and year",
      "No-spend streaks and category alerts",
    ],
    items: [
      [
        "New",
        "Bank messages: forward bank texts from your iPhone and they appear as drafts to log, dismiss or mark as already logged.",
      ],
      ["New", "Recaps: a short story for every pay cycle and every year, with a list of past ones."],
      ["New", "No-spend streaks on the dashboard, counted from real entries."],
      ["New", "Category alerts when a category runs well above your usual."],
      ["New", "About, Help, FAQ, Contact and policy pages, and Send feedback in the account menu."],
      ["New", "Share a recap as a Story or Square image, with amounts hidden unless you show them."],
      [
        "New",
        "Emails that look like SaveFirst: a welcome, new sign-in alerts, and an email settings link in every reminder, summary and recap.",
      ],
      ["New", "Sign-in pauses after repeated wrong passwords, with an emailed link to unlock it."],
      [
        "Improved",
        "Tell us why you’re leaving when you delete your account, if you want to. It’s stored without your name.",
      ],
    ],
  },
  {
    id: "r-2026-12-11",
    date: "2026-12-11",
    label: "11 Dec 2026",
    headline: "A new home screen",
    items: [
      ["New", "Five tabs at the bottom on phones, and a Reports page of its own."],
      ["New", "A week chart under Safe to spend."],
      ["New", "Log again, for the entries you make most."],
      ["Improved", "Smoother motion across the app, and less of it when you ask for reduced motion."],
    ],
  },
  {
    id: "r-2026-12-10",
    date: "2026-12-10",
    label: "10 Dec 2026",
    headline: "People and shared bills",
    items: [
      ["New", "People: who owes whom, with Settle up."],
      ["New", "Split a monthly bill with someone, and pause or change it for a month."],
      ["New", "Charts for your investments."],
    ],
  },
  {
    id: "r-2026-12-08",
    date: "2026-12-08",
    label: "8 Dec 2026",
    headline: "Trip analysis and paybacks",
    items: [
      ["New", "Trip analysis: where the money went on each trip."],
      ["New", "Paybacks both ways, on trips and in everyday spending."],
      ["Improved", "Trip spending stays out of your everyday reports."],
    ],
  },
  {
    id: "r-2026-12-04",
    date: "2026-12-04",
    label: "4 Dec 2026",
    headline: "Cash, trips and Money Split",
    items: [
      ["New", "Trips, with shared costs and each person’s share."],
      ["New", "Cash in hand."],
      ["New", "Money Split for interest, cycle leftovers and trip leftovers."],
      ["Improved", "Reorder entries in the ledger."],
    ],
  },
  {
    id: "r-2026-12-02",
    date: "2026-12-02",
    label: "2 Dec 2026",
    headline: "Investments and balances",
    items: [
      ["New", "Move savings into investments and track their value."],
      ["New", "Your account balance on the dashboard."],
      ["New", "Save a percentage of pay or a fixed amount."],
      ["New", "Use the money in a goal once you reach it."],
    ],
  },
  {
    id: "r-2026-11-29",
    date: "2026-11-29",
    label: "29 Nov 2026",
    headline: "Cards, goals and your choices",
    items: [
      ["New", "Credit cards with their statement and due days, and pick which card you paid with."],
      ["New", "Goals without an end date, and smaller goals inside a goal."],
      ["New", "Choose what SaveFirst stores on your device."],
    ],
  },
  {
    id: "r-2026-11-25",
    date: "2026-11-25",
    label: "25 Nov 2026",
    headline: "Install it, and use any currency",
    items: [
      ["New", "Install SaveFirst on your phone, and get push reminders for bills."],
      ["New", "Payment methods on every entry."],
      ["New", "Entries in other currencies, and switching your base currency from the next cycle."],
    ],
  },
];
