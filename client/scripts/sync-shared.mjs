// Copies the budget maths the hourly notification job needs (the weekly summary's safe to spend)
// from client/src/lib into server/supabase/functions/_shared/budget, so the job and the Dashboard
// compute it the same way. Run after changing any of these files: `npm run sync:shared -w client`.
// server/supabase/functions/_shared/budget/shared.test.mjs fails if a copy drifts.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const SHARED = [
  "cycleModel.mjs",
  "recurringStatus.mjs",
  "cycle.mjs",
  "periods.mjs",
  "plan.mjs",
  "cards.mjs",
  "split.mjs",
  "goalSplit.mjs",
  "rollover.mjs",
  // Late recurring-share reminders (v8): People's items and what they need.
  "money.mjs",
  "moneySplit.mjs",
  "consent.mjs", // moneySplit remembers choices only with Preferences allowed
  "trips.mjs",
  "people.mjs",
  // Category alerts (v10).
  "categoryPace.mjs",
  // Recaps (v10) and what they need.
  "recap.mjs",
  "streaks.mjs",
  "weekSpend.mjs",
  // Emails (v11): the shell and templates, and the policy date the policy email uses.
  "emails.mjs",
  "policy.mjs",
  // Paged reads past the API's 1000-row limit.
  "fetchAll.mjs",
  // Nudges (v12): overall pace, price rises, loan milestones, monthly net worth and what they need.
  "nudges.mjs",
  "debts.mjs",
  "netWorth.mjs",
  "accountBalance.mjs",
  "ledgerPayments.mjs",
  "cash.mjs",
  "investments.mjs",
  "invChart.mjs",
  // Forecasting (v13): the one "usual", the learned projection, suggestions and recurring detection.
  "forecast.mjs",
  "cycleLimits.mjs",
  "untilPayday.mjs",
];

const here = dirname(fileURLToPath(import.meta.url));
const from = join(here, "..", "src", "lib");
const to = join(here, "..", "..", "server", "supabase", "functions", "_shared", "budget");

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(to, { recursive: true });
  for (const f of SHARED) copyFileSync(join(from, f), join(to, f));
  console.log(`Copied ${SHARED.length} files to ${to}`);
}
