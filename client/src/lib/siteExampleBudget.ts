import type {
  Category,
  Contribution,
  CreditCard,
  Debt,
  DebtPayment,
  Goal,
  Investment,
  InvestmentInterest,
  InvestmentValue,
  RecurringItem,
  Settings,
  Trip,
  Tx,
} from "@/components/dashboard/types";
import { cardsSummary } from "./cards.mjs";
import { buildCycleModel } from "./cycleModel.mjs";
import { debtBreakdown } from "./debtBreakdown.mjs";
import { outstanding } from "./debts.mjs";
import { dueBetween } from "./investments.mjs";
import { cycleFor, parseLocalDate, paySchedule } from "./periods.mjs";
import { cardDebtCarry } from "./rollover.mjs";
import snapshot from "./siteExampleSnapshot.json";

// Fixed, public snapshot of server/supabase/snippets/demo_account_seed.sql.
// Generated in a disposable database. Account identifiers and credentials are excluded.
const today = snapshot.asOf;
const settings = { ...snapshot.settings, plan_changes: snapshot.plan } as Settings;
const { cycleLimits, drafts } = snapshot;
const categories = snapshot.categories as Category[];
const transactions = snapshot.transactions as Tx[];
const recurringItems = snapshot.recurringItems as RecurringItem[];
const cards = snapshot.cards as CreditCard[];
const debts = snapshot.debts as Debt[];
const payments = snapshot.payments as DebtPayment[];
const investments = snapshot.investments as Investment[];
const interest = snapshot.interest as InvestmentInterest[];
const values = snapshot.values as InvestmentValue[];
const trips = snapshot.trips as Trip[];
const goals = snapshot.goals as Goal[];
const contributions = snapshot.contributions as Contribution[];
const schedule = paySchedule(settings);
const period = cycleFor(parseLocalDate(today), schedule);
const modelInput = {
  settings,
  today,
  period,
  categories,
  recurringItems,
  transactions,
  trips,
  cycleLimits,
  cardDebtCarry: cardDebtCarry({ cards, transactions, period, settings }),
};
const model = buildCycleModel(modelInput);

export const siteExampleBudget = {
  ...modelInput,
  schedule,
  cards,
  debts,
  payments,
  investments,
  interest,
  values,
  goals,
  contributions,
  drafts,
  family: snapshot.families[0],
  invested: dueBetween(investments, period.startStr, today).reduce((total, item) => total + item.amount, 0),
  model,
  breakdown: debtBreakdown({ model, debts, recurringItems, period, today, cards, transactions }),
  outstandingDebt:
    cardsSummary(cards, transactions, today).total +
    debts.reduce((sum, debt) => sum + outstanding(debt, payments, today), 0),
  modelInput,
};
