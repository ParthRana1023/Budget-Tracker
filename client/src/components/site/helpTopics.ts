import type { HelpTopic } from "@/lib/helpSearch.mjs";

// Help guides (design handoff v11), steps rewritten to match the app's real labels and flows:
// recurring items are added on Record, bonuses are other income, bank messages live under
// Settings › Notifications, deletion is immediate. Recap sharing, email choices and unlocking a
// paused sign-in follow the app's v11 flows. Loans, net worth and What if follow v12.
export const HELP_TOPICS: HelpTopic[] = [
  {
    id: "h-start",
    title: "Getting started",
    guides: [
      [
        "Set up your first cycle",
        [
          "Confirm you’re 18 or older, enter your first and last names, and sign up with email or Google where it’s available.",
          "Enter your regular take-home pay. Bonuses are added later, when they arrive.",
          "Set how much to save first, as a share of pay or a fixed amount.",
          "Pick a goal and add fixed bills such as rent, EMIs and insurance.",
          "Choose the flexible categories you use. Your safe-to-spend number appears on the dashboard.",
        ],
      ],
      [
        "Read your Safe to spend card",
        [
          "Open the Dashboard and look for Safe to spend this cycle. The large amount is what’s left for the whole cycle. The line below shows how much that gives you per day and how much is set aside for savings and bills still due.",
          "Compare this week’s flexible spending with your usual spending for each weekday. The bar legend marks days below, near or above usual.",
          "Look below the chart for the cycle breakdown and Income this cycle. Orange inside Spent shows purchases still unpaid on cards. Earlier card debt carried over is shown separately.",
          "Planned savings appear as recorded income funds them. Trip budgets are for planning and logged trip purchases count on their expense dates.",
          "Try the example on the home page or on wide-screen signup and sign-in pages. All three use the same fictional cycle and a breakdown bar that fills the tile.",
        ],
      ],
      [
        "Review your cycle and move leftover money",
        [
          "On the last day of your cycle, open Dashboard › Notices › Payday tomorrow and choose Review cycle.",
          "Choose how much to carry forward, move to savings or put toward goals. The payday job applies your saved choice when the new cycle starts.",
          "If money is still waiting to be moved after payday, choose Review cycle from Notices. The review opens on your first visit each day until the money is allocated. Choose Review later to close it for now.",
          "If you expect salary and haven’t recorded it for the new cycle, choose Record salary from the first-day notice. Early pay recorded for the new cycle satisfies the reminder.",
        ],
      ],
      [
        "Install SaveFirst on your phone",
        [
          "iPhone: open SaveFirst in Safari, tap Share, then Add to Home Screen.",
          "Android: open it in Chrome, tap the menu, then Install app.",
          "Open it from your Home Screen. The launch page follows your saved theme and uses the Safe to spend colors while the Dashboard loads. If you’re disconnected, it opens the offline screen.",
          "If an existing iPhone installation keeps opening the old start page, add SaveFirst to the Home Screen again from Safari.",
        ],
      ],
    ],
  },
  {
    id: "h-log",
    title: "Logging spending",
    guides: [
      [
        "Log an expense",
        [
          "Tap Log expense on the dashboard.",
          "Type the amount.",
          "Pick a category.",
          "Save it. Safe to spend updates straight away.",
        ],
      ],
      [
        "Split an expense across categories",
        [
          "In Log expense, enter the total and tap Split across categories.",
          "Pick two to five categories using the category tiles at the top. Choose Equally, Custom amounts or By ratio.",
          "Check the amount assigned to each category and save. Ledger shows one expense and each share counts in its category.",
        ],
      ],
      [
        "Log a previous expense again",
        [
          "On the Dashboard, tap a Log again suggestion under Safe to Spend.",
          "Check the amount, category, payee and note filled in from the previous expense. Each field can be edited before saving.",
        ],
      ],
      [
        "Edit or delete an entry",
        [
          "Open the ledger.",
          "Tap the entry.",
          "Change what you need and save, or delete it. Deleting has an Undo for a few seconds.",
        ],
      ],
      [
        "Record a bonus or incentive",
        [
          "When it reaches your bank, tap Record income.",
          "Record it as other income. It counts toward this cycle straight away.",
          "In your cycle review, choose what to do with any money left at payday.",
        ],
      ],
    ],
  },
  {
    id: "h-balances",
    title: "Bank balance and cash",
    guides: [
      [
        "Check your bank balance",
        [
          "On the Dashboard, choose Check against my bank and enter the amount and date shown by your bank.",
          "If the figures differ, choose Fix old entries. Select the entries with incorrect amounts and enter the correct figures.",
        ],
      ],
      [
        "Check your balances from Notices",
        [
          "After at least seven days since your last check or count, Dashboard Notices can show Bank check or Cash count.",
          "Choose Check now or Count now, or Remind me tomorrow if you want to do it later.",
        ],
      ],
      [
        "Reconcile a cash difference",
        [
          "On the Dashboard, choose Count my cash and enter what’s in your wallet.",
          "Choose Fix old entries to correct amounts you already logged. For a missing entry, choose Log new expense or Record income to open a cash entry with the difference filled in.",
          "Give the new entry its actual date in this pay cycle or the previous one, then save. Editing or deleting it in Ledger updates Cash in hand.",
        ],
      ],
    ],
  },
  {
    id: "h-bills",
    title: "Bills and recurring",
    guides: [
      [
        "Add a monthly bill",
        [
          "Log the bill as an expense and set it to repeat monthly.",
          "Pick a day from 1 to 28.",
          "On that day it shows as due. Tap Record to add it, so nothing is counted twice.",
        ],
      ],
      ["Stop a recurring bill", ["Open Bills.", "Find the bill.", "Tap Stop. Resume brings it back."]],
      [
        "Track card spending and payments",
        [
          "When you log a card purchase, it counts toward spending and increases what you owe. Use Mark bill paid to record the payment and update your bank balance and card debt.",
          "Unpaid card debt can carry into your next pay cycle. Safe to spend shows the carried amount and the separate Debt total includes current card balances and loans.",
        ],
      ],
      [
        "Set a monthly credit card reminder",
        [
          "Open Settings › Credit cards, then open the card and enable its Bill reminders.",
          "Choose a Monthly reminder day and save. Shorter months use the last day.",
          "Allow Card bills push notifications in Settings › Notifications. SaveFirst can remind you three days before the due date, on the due date and on your extra day while the statement is unpaid. Dates that overlap send one push.",
        ],
      ],
      [
        "Review a detected monthly payment",
        [
          "Look for a monthly payment suggestion on Home or in Bills & recurring. It can appear after three similar payments in consecutive months.",
          "Tap Make recurring to add it to Bills & recurring. Future payments still need to be recorded.",
          "Tap Not recurring if you want SaveFirst to stop suggesting that payment.",
          "To get a push when a payment is detected, turn on Monthly payment found in Settings › Notifications.",
        ],
      ],
    ],
  },
  {
    id: "h-bank",
    title: "Bank messages",
    guides: [
      [
        "Set up bank messages",
        [
          "Go to Settings › Notifications › Bank messages and turn them on.",
          "Copy your token. It’s shown only once.",
          "Open the iPhone Shortcut setup guide in Bank messages and choose a bank. For Other bank or format, enter a keyword or short phrase from the alert you receive.",
          "Use Message Contains for each phrase. With Apple Intelligence on iOS 27, copy the prompt into Shortcuts and replace the token placeholder after it builds the shortcut. The guide also covers manual setup.",
        ],
      ],
      [
        "Review a draft",
        [
          "New drafts show in Dashboard Notices. If you’ve allowed phone notifications, tap New bank message to open the drafts.",
          "Log opens Log expense with the amount and payee filled in when available. Add an optional note.",
          "For money received, choose Record income or Link reimbursement. A linked reimbursement settles an outstanding share without adding income to Safe to Spend.",
          "Already logged and Dismiss take the draft off the list, with an Undo.",
        ],
      ],
      [
        "Make a new token",
        [
          "Go to Settings › Notifications › Bank messages.",
          "Tap Make new token. The old token stops working straight away.",
          "Paste the new token into the Shortcut.",
        ],
      ],
    ],
  },
  {
    id: "h-trips",
    title: "Trips and splitting",
    guides: [
      [
        "Start a trip",
        [
          "Open Trips, then choose New trip and give it a name and dates.",
          "Enter a trip budget to plan your costs. Log bookings and expenses as you spend, or use goal money where applicable.",
        ],
      ],
      [
        "Split a cost you paid",
        [
          "Open Log expense for an everyday cost, or Add expense from a trip.",
          "Choose I paid. Turn on Others owe me part of this for an everyday expense, or I paid for others too on a trip.",
          "Pick the people you paid for, then choose Equally, Custom amounts or By ratio. Save the expense to track what they owe you in People.",
        ],
      ],
      [
        "Log a cost someone else paid",
        [
          "Open Log expense, or Add expense from a trip, and choose Someone else paid.",
          "Pick the payer, then select anyone else they paid for apart from you. Your share is included automatically.",
          "Choose Equally, Custom amounts or By ratio. Check what you owe the payer before saving. Only your share counts toward spending.",
        ],
      ],
      [
        "Record a reimbursement",
        [
          "Open People, pick the person and tap Settle up. You can also use the reimbursement actions in Ledger or Trips.",
          "Choose the payment direction if asked. Enter the amount and record it when the money changes hands.",
          "The payment appears as a separate entry in Ledger. Open it to see its allocations when it covers multiple shares.",
        ],
      ],
    ],
  },
  {
    id: "h-loans",
    title: "Loans, net worth and what if",
    guides: [
      [
        "Add a loan",
        [
          "Open Debts and tap Add a loan.",
          "Enter what you borrowed, the interest, the tenure and the month of the first EMI.",
          "Choose to add its EMI to Bills, link a bill you already have, or neither.",
          "Check EMIs paid so far, then tap Add loan.",
        ],
      ],
      [
        "Log an EMI",
        [
          "Open the loan in Debts and tap Log EMI.",
          "If its EMI is a bill, logging it records the bill too, so nothing is counted twice.",
          "Paid extra that month? Add it in Prepaid on top.",
        ],
      ],
      [
        "Plan to be debt-free sooner",
        [
          "Open Debts and tap Payoff planner.",
          "Set an extra amount a month and pick Avalanche (highest interest first) or Snowball (smallest loan first).",
          "Tap Save plan. Your debt-free date on the Dashboard follows it.",
        ],
      ],
      [
        "Fill a month in net worth",
        [
          "Tap the Net worth tile on the Dashboard.",
          "Pick a month without a number in the chart, then tap Add balances for it.",
          "Enter what was in your bank that month, and investments or cash if you know them.",
        ],
      ],
      [
        "Try a what if",
        [
          "Go to Settings › Budget plan and tap Try a what if.",
          "Turn on a change, such as saving more or a salary change, and see safe to spend, goals, your debt-free date and net worth move.",
          "Tap Apply to take save first or salary into your plan, then choose when it starts. Cuts and purchases stay a what-if.",
        ],
      ],
    ],
  },
  {
    id: "h-reports",
    title: "Reports and recaps",
    guides: [
      [
        "Compare spending across cycles",
        [
          "Open Reports. Overview, Spending habits, Categories and Plan ahead stay below the navbar with the filters as you scroll.",
          "Choose 1M to compare with the previous cycle, or All time to use all available history. 3M, 6M and 12M appear when each month in that range has entries.",
          "Include trips starts on. Turn it off to leave trip spending out of the everyday comparisons. Trip expenses stay in the cycle totals.",
          "In Spending habits, the calendar and By weekday use separate scales for low, moderate and high spending. The calendar fill shows each day relative to the highest-spend day shown.",
          "Top payees lists payees you spent with this month. The bar and average marker compare this month so far with the same days in the selected history.",
          "Credit cards labels each bill by its statement month. Check the statement and due dates separately.",
        ],
      ],
      [
        "Read the income, spending and savings summary",
        [
          "Open Reports › Overview and find Income, spending and savings. The summary includes the selected months and the current month so far.",
          "On the home page, the Reports example shows the same summary with fictional figures.",
          "Income shows salary and other income. Spent breaks out fixed bills, flexible spending and trips when included. Saved separates completed-cycle set-asides, rollover moved to savings and other additions.",
          "Net invested shows contributions less returned principal. Card payments are listed separately from spending. Debt outstanding today shows the current balance.",
        ],
      ],
      [
        "Read the Month over month chart",
        [
          "In Overview, each stack shows Savings, Invested, Bills and Spent on the same scale. The dashed line settles at recorded income as the stack grows. Select a month to see its entries.",
          "The orange part of Spent shows purchases from that period still unpaid on a card at the cutoff. The Debt row shows total outstanding debt at that point, including debt carried over.",
          "Savings includes money set aside under your plan in funded cycles and leftover money sent to savings at rollover. Transfers into investments appear under Invested.",
        ],
      ],
      [
        "Read the Until payday forecast",
        [
          "Open Until payday on the Dashboard. The line estimates what you’ll have left after upcoming bills and everyday spending.",
          "Read the Start, Today and Payday dates and balances below the graph. Today moves between the two ends as the cycle progresses.",
          "Scheduled payment names, dates and amounts appear below the graph. Hover, tap or use the arrow keys to read the balance and payment details for a day.",
          "After three finished pay cycles with enough spending history, the chart shows a likely range at your usual pace.",
          "Could get tight means the low end of the range falls below zero. Likely short means the most likely line falls below zero.",
          "Try a different daily amount on the slider. Choose Use my pace to see the likely range again.",
        ],
      ],
      [
        "Apply a suggested category limit",
        [
          "Open Reports › Plan ahead and scroll to Suggestions.",
          "Tap Apply, then pick the named month for the next pay cycle only, or Every month from now to change the regular limit.",
          "Tap Undo to restore the previous limit. If you choose Not now, you can recover the suggestion under Not now › Bring it back.",
        ],
      ],
      [
        "Save for a seasonal expense",
        [
          "If Home shows a seasonal heads-up, it compares spending in the same period last year with your usual spending.",
          "Tap Start a goal to open a goal for the extra amount, due on the 20th of the forecast month.",
        ],
      ],
      [
        "Read your savings rate",
        [
          "In Reports › Overview, the trend shows how much of your recorded income went to savings. Its headline averages completed periods that had income.",
          "When the chart comes into view, the line draws across the months and each dot appears as the line reaches it. Select a dot to see that month’s savings entries.",
          "Savings includes funded set-asides from completed cycles and savings you recorded, including rollover you chose to save.",
          "The rate in Income, spending and savings divides total savings by total income across the selected range and current month so far.",
        ],
      ],
      [
        "Open a recap",
        ["Open Recaps from the account menu.", "Tap a cycle or a year.", "Swipe or tap through the story."],
      ],
      [
        "Share a recap",
        [
          "Open the recap and tap Share this recap.",
          "Pick Story or Square. Amounts stay hidden unless you turn them on.",
          "Tap Share image, or save it to your device.",
        ],
      ],
      ["Turn recaps off", ["Go to Settings › Notifications.", "Turn off Recaps."]],
    ],
  },
  {
    id: "h-account",
    title: "Account and data",
    guides: [
      [
        "Accept a Family invitation",
        [
          "Sign in with the confirmed email address that received the invitation.",
          "Open Dashboard Notices or the invitation email and accept to open Family. You can also find Family in the account menu.",
          "Family members must be adults. Each member uses their own account and keeps a private ledger.",
        ],
      ],
      [
        "Use your Google profile photo",
        [
          "If SaveFirst offers your Google photo on the Dashboard, choose Use Google photo to save a private copy as your avatar.",
          "You can also choose Use Google photo in Settings › Profile when a photo is available.",
        ],
      ],
      [
        "Customize chart and expense colors",
        [
          "Open Settings › Colors & palettes and choose a preset.",
          "Customize the light and dark colors for chart series, categories, payment methods and credit cards. Your choices sync to your account.",
          "In Log expense, selected category tiles use their assigned color for the background and focus ring. The selected payment method gets a subtle background tint.",
        ],
      ],
      [
        "Download your data",
        [
          "Go to Settings › Data.",
          "Tap Download account data.",
          "Choose JSON for the account export, or CSV for selected spreadsheet sections. Use Contact to request other records.",
        ],
      ],
      [
        "Change which emails you get",
        [
          "Go to Settings › Notifications.",
          "Turn Email me too, Weekly summary email or Recaps on or off.",
          "Or tap the email settings link at the bottom of any reminder, summary or recap email.",
        ],
      ],
      [
        "Unlock a paused sign-in",
        [
          "Open the unlock email we sent when sign-in was paused.",
          "Tap the link within an hour, choose Unlock my account, then set a new password.",
          "Or sign in with a code or link sent to your email: a pause stops passwords only.",
          "Or reset your password from Forgot password, which lifts the pause too.",
          "Or wait 24 hours and sign in as usual.",
        ],
      ],
      [
        "Delete your account",
        [
          "Go to Settings › Delete account.",
          "If you like, pick why you’re leaving. It’s stored without your name or email.",
          "Type DELETE to confirm.",
          "Your account and everything in it is deleted straight away.",
        ],
      ],
      [
        "Change theme, text size or motion",
        [
          "Use the sun or moon button at the top to switch theme.",
          "For text size, contrast and motion, go to Settings › Accessibility.",
        ],
      ],
    ],
  },
];
