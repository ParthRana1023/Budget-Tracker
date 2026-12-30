// Row shapes the dashboard reads (amounts in paise, dates 'YYYY-MM-DD').
export type { RecurringItem } from "@/lib/recurringTypes";
import type { PlanChange } from "@/lib/periods.mjs";
import type { PaymentMethod } from "@/lib/paymentMethods.mjs";

export interface Category {
  id: string;
  created_at?: string | null;
  name: string;
  type: "fixed" | "flexible";
  monthly_limit: number;
  due_day?: number | null;
  is_active?: boolean;
  /** A limit set in another currency: monthly_limit follows each cycle's rate (fx_date). */
  original_amount?: number | null;
  original_currency?: string | null;
  fx_rate?: number | null;
  fx_date?: string | null;
  /** Set by withCycleLimits (lib/cycleLimits.mjs): this cycle has its own limit; base_limit is the usual one. */
  cycle_only?: boolean;
  base_limit?: number;
}

export interface Tx {
  id: string;
  /** card_payment: a card bill marked paid, a transfer (never spending; lib/cards.mjs). */
  /** money_move: savings moved into this cycle's safe to spend (a closed investment's money). */
  /** cash_withdrawal: bank → cash; cash_correction: a cash count found more than expected (lib/cash.mjs). */
  /** repayment: a friend paying you back for a trip (payee); raises the balance, isn't income (lib/trips.mjs). */
  /** settlement: you paying back someone who paid for you (payee); lowers the balance, isn't spending. */
  type:
    | "expense"
    | "income"
    | "savings_transfer"
    | "reserve_transfer"
    | "card_payment"
    | "carry_over"
    | "money_move"
    | "cash_withdrawal"
    | "cash_correction"
    | "repayment"
    | "settlement";
  amount: number;
  date: string;
  note: string | null;
  category_id: string | null;
  external_id: string | null;
  source?: string | null;
  from_reserve?: boolean;
  /** Paid from this goal's money (v5 "Use this money"): outside safe to spend. */
  from_goal?: string | null;
  /** What the goal paid of a trip expense (v6 D8); null = all of it. */
  goal_cover?: number | null;
  /** The trip it belongs to (trips.id). */
  trip_id?: string | null;
  group_entry_id?: string | null;
  /** What others owe you for it, { name: amount } (v6 D7); only your share counts. */
  shares?: Record<string, number> | null;
  split_mode?: "equal" | "custom" | "ratio" | null;
  split_ratios?: Record<string, number> | null;
  /** money_move: where a trip's leftover went; null = this cycle's safe to spend. */
  dest?: "savings" | "goal" | null;
  payee?: string | null;
  /** How an expense was paid (lib/paymentMethods.mjs); null = not recorded. Tracking only. */
  payment_method?: PaymentMethod | "offset" | null;
  /** Someone else paid this trip expense (v7); your share of it is my_share. */
  paid_by?: string | null;
  my_share?: number | null;
  payer_split?: {
    mode: "equal" | "custom" | "ratio";
    shares: Record<string, number>;
    ratios: Record<string, number> | null;
  } | null;
  reimbursement_id?: string | null;
  pay_group?: string | null;
  /** repayment / settlement: the expense it's for. */
  repays?: string | null;
  /** repayment / settlement: who handed the money over, when it isn't the payee. */
  via?: string | null;
  /** repayment: paid past what they owed, "owe" (you owe it back) or "keep" (yours). */
  extra?: "owe" | "keep" | null;
  /** The card on credit-card spend and card payments (credit_cards.id); null otherwise. */
  card_id?: string | null;
  /** A split expense (handoff v4 §7): base amounts per category; category_id is the first part's. */
  split?: Array<{ category_id: string; amount: number }> | null;
  /** A foreign entry: what was typed (minor units of original_currency), the cycle's rate and its date. */
  original_amount?: number | null;
  original_currency?: string | null;
  fx_rate?: number | null;
  fx_date?: string | null;
  /** Early income counted toward the cycle starting on this date ('YYYY-MM-DD'). */
  counts_from?: string | null;
  /** Its place within its day in the ledger, from 1 (reorder_day); null = never placed, on top. */
  day_pos?: number | null;
  created_at?: string;
  updated_at?: string;
  /** The base currency the entry was made in (a base switch keeps older entries as made). */
  base_currency?: string;
  /** Set on a copy converted into today's base (lib/baseSwitch.mjs): the amount as stored. */
  recorded_amount?: number;
  recorded_currency?: string;
  category?: { name: string; type: string } | null;
  /** Income only: its income_sources row (salary / other), for the ledger filter. */
  income?: Array<{ type: string }> | null;
}

export interface Goal {
  id: string;
  name: string;
  target_amount: number;
  /** A target set in another currency: target_amount follows each cycle's rate (fx_date). */
  original_amount?: number | null;
  original_currency?: string | null;
  fx_rate?: number | null;
  fx_date?: string | null;
  target_date: string | null;
  saved_before?: number;
  /** A sub-goal's main goal (one level). A main goal's target is the sum of its sub-goals'. */
  parent_id?: string | null;
}

export interface Contribution {
  transaction_id?: string | null;
  /** Needed to split a goal's contributions into its sub-goals (lib/goalSplit.mjs planSplit). */
  id?: string;
  goal_id: string;
  amount: number;
  date?: string | null;
}

export interface Settings {
  /** Pay day from onboarding: 1-28, or 31 for the last day of the month. */
  month_start_day: number;
  /** Plan history: every change to salary, payday and save-first % (lib/plan.mjs, periods.mjs). */
  plan_changes?: PlanChange[] | null;
  display_name?: string | null;
  avatar_url?: string | null;
  number_format?: "indian" | "international" | "european";
  /** Base currency (ISO code, lib/money.mjs CURRENCIES): every stored amount is in its minor units. */
  currency?: string;
  /** A new base chosen after the first entry: switches on currency_from (the next cycle start). */
  currency_next?: string | null;
  currency_from?: string | null;
  /** 0 = Sunday, 1 = Monday. */
  week_start?: 0 | 1;
  /** Theme saved to the account; null = not chosen yet. */
  theme?: "dark" | "light" | "system" | null;
  color_palette?: import("@/lib/colorPalette.mjs").ColorPalette | null;
  take_home_pay?: number | null;
  savings_pct?: number | null;
  /** Fixed amount saved first each cycle (minor units); null = savings_pct of salary. */
  savings_amount?: number | null;
  /** Account balance (v5): what the bank showed on balance_as_of; the last bank check. */
  balance_amount?: number | null;
  balance_as_of?: string | null;
  bank_amount?: number | null;
  bank_date?: string | null;
  /** When the bank figure was entered: entries logged after it aren't part of the check. */
  bank_checked_at?: string | null;
  bank_check_payments?: import("@/lib/ledgerPayments.mjs").CheckedPayment[] | null;
  bank_reminder_snoozed_until?: string | null;
  /** Cash in hand (v6 §4): the last count, its day, that day's entries it includes, the day tracking
   * started, and the low-cash reminder (lib/cash.mjs). */
  cash_amount?: number | null;
  cash_as_of?: string | null;
  cash_seen?: string[] | null;
  cash_check_payments?: import("@/lib/ledgerPayments.mjs").CheckedPayment[] | null;
  cash_from?: string | null;
  cash_low?: number | null;
  cash_reminder_snoozed_until?: string | null;
  onboarded_at?: string | null;
  /** v11: the policy version (YYYY-MM-DD) accepted, and when (sign-up or accept_policy). */
  policy_version?: string | null;
  policy_accepted_at?: string | null;
  /** Settings › Notifications (Notices on the Dashboard; email is backend-only for now). */
  notify_due?: boolean;
  notify_warn?: boolean;
  notify_over?: boolean;
  email_notifications?: boolean;
  weekly_summary?: boolean;
  /** Web Push kinds, sent to devices that turned push on (push_subscriptions). */
  push_bills?: boolean;
  push_weekly?: boolean;
  /** Email reminders this many days before a bill is due: 1, 3 or 7. */
  bill_reminder_days?: number;
  quiet_hours_on?: boolean;
  /** Local hours 0-23 in `timezone`; the window may wrap past midnight. */
  quiet_from?: number;
  quiet_to?: number;
  timezone?: string;
  /** Push reminders for unpaid card bills. */
  push_cards?: boolean;
  /** Category alerts (v10): push when a category runs this % above its usual pace, and at least
   * category_alert_min (minor units) over it. */
  push_category_alerts?: boolean;
  category_alert_pct?: 25 | 40 | 60;
  category_alert_min?: number;
  /** Recaps (v10): when a cycle ends and each 1 January, by push and (with weekly_summary) email. */
  recaps?: boolean;
  /** Nudges (v12, lib/nudges.mjs), push only: everyday spending pace, a bill logged above its
   * amount, loan milestones, and last month's net worth change on the 1st. */
  push_pace?: boolean;
  push_price_up?: boolean;
  push_debt?: boolean;
  push_net_worth?: boolean;
  /** Forecast pushes (v13): likely short before payday (on by default), monthly payment found (off). */
  push_short?: boolean;
  push_recurring_found?: boolean;
  /** Saved payoff plan (v12 Debts planner): extra a month on loans (minor units) and the order. */
  payoff_extra?: number;
  payoff_method?: "avalanche" | "snowball";
}

/** A credit card (credit_cards; lib/cards.mjs). Removing one archives it. */
export interface CreditCard {
  id: string;
  name: string;
  /** Days of the month: 1-28, or 31 = the month's last day. */
  statement_day: number;
  due_day: number;
  /** Owed before the user started logging, in minor units of the base currency. */
  opening_balance: number;
  reminders: boolean;
  reminder_day?: number | null;
  created_at?: string;
  archived_at: string | null;
}

/** Small pill buttons used across the dashboard cards. */
export const PILL =
  "h-[34px] cursor-pointer rounded-full px-3.5 text-[13px] font-semibold transition-colors duration-200";
export const PILL_LINE = `${PILL} border border-line-2 bg-transparent hover:border-ink-2`;
export const PILL_LIME = `${PILL} border-0 bg-lime font-bold text-lime-ink active:scale-[.97]`;
export const LINK_BUTTON =
  "cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold text-lime-text hover:text-ink";
export const CARD_H2 = "m-0 font-serif text-[28px] leading-none font-normal";

/** An investment (v5 §5): kept apart from safe to spend. Amounts in minor units. */
export type Investment = {
  id: string;
  kind: string;
  name: string;
  /** The lump sum, or the monthly instalment for monthly types. */
  amount: number;
  /** % a year; null for market-linked types. */
  rate: number | null;
  compound: boolean;
  payout: "" | "maturity" | "monthly" | "quarterly" | "halfyearly" | "yearly";
  start_date: string;
  maturity_date: string | null;
  closed_on: string | null;
  closed_logged_at?: string | null;
  closed_amount: number | null;
  closed_gain: number;
  /** At maturity: pay out, or renew for the same term (v8). */
  on_mature?: "payout" | "renew" | null;
  /** PPF's usual monthly contribution (v8). */
  contrib?: number | null;
  created_at?: string;
};
/** Someone added on the People page (v8 D1); everyone else comes from the entries. */
export type Person = { id: string; name: string; note: string; kept_apart: string[] };

/** A loan (debts; lib/debts.mjs). The first EMI falls one month after start_date. */
export type Debt = {
  id: string;
  name: string;
  kind: string;
  lender: string | null;
  principal: number;
  rate: number;
  tenure_months: number;
  start_date: string;
  emi: number | null;
  recurring_item_id: string | null;
  closed_on: string | null;
  paid_before: number;
};

/** One logged EMI (debt_payments); a linked bill entry makes its own (transaction_id). */
export type DebtPayment = {
  id: string;
  debt_id: string;
  date: string;
  amount: number;
  prepaid: number;
  transaction_id: string | null;
  created_at: string;
};

/** A month of net worth filled in by hand (net_worth_months), 'YYYY-MM'. */
/** A category's limit for one pay cycle (v13, category_cycle_limits): "₹X for Dec only". */
export type CycleLimit = { category_id: string; cycle_start: string; monthly_limit: number };

export type NetWorthMonth = {
  id: string;
  month: string;
  bank: number;
  investments: number;
  cash: number;
  cards: number;
};
/** What a market-linked investment was worth on a day ("Update value", v8 §3.5). */
export type InvestmentValue = { id: string; investment_id: string; date: string; value: number };
/** A trip (v6 §7): one active at a time (ended_at null). Its entries carry trip_id. */
export type Trip = {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  /** Bookings count from this day. */
  pre_from: string;
  fund: "goal" | "safe";
  goal_id: string | null;
  trip_limit: number | null;
  legacy_trip_limit?: number | null;
  group_currency?: string | null;
  group_revision?: number;
  people: string[];
  destination: string | null;
  currency: string | null;
  kind: "leisure" | "work" | "family" | "adventure" | null;
  notes: string | null;
  ended_at: string | null;
};
/** An interest payment: kept in the investment, or paid out as income. */
export type InvestmentInterest = { id: string; investment_id: string; amount: number; date: string; kept: boolean };
