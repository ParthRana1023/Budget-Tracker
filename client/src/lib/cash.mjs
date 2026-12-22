// Cash in hand (handoff v6 §2, §4, §5; plans/v6-handoff-plan.md D4, D5). Amounts are minor units,
// entries in today's base. Cash in hand = the last count + what moved the wallet since: withdrawals,
// cash income, trip repayments in cash and corrections in, cash spending out.

import { replacementPaymentIds } from "./ledgerPayments.mjs";

/**
 * @typedef {{ id: string, type: string, amount: number, date: string, payment_method?: string | null,
 *   source?: string | null, paid_by?: string | null }} Entry
 * @typedef {{ cash_amount?: number | null, cash_as_of?: string | null, cash_from?: string | null,
 *   cash_seen?: string[] | null, cash_low?: number | null,
 *   cash_check_payments?: import("./ledgerPayments.mjs").CheckedPayment[] | null }} CashSettings
 */

/** What an entry does to the wallet. @param {Entry} t @returns {-1 | 0 | 1} */
export function cashSign(t) {
  if (t.type === "cash_withdrawal" || t.type === "cash_correction") return 1;
  if (t.payment_method !== "cash") return 0;
  return t.type === "income" || t.type === "repayment" ? 1 : t.type === "expense" || t.type === "settlement" ? -1 : 0;
}

/** True once a first count has been saved. @param {CashSettings | null | undefined} s */
export const cashTracked = (s) => s?.cash_amount != null && !!s.cash_as_of;

/** @param {Entry} t */
const cashCountExpense = (t) =>
  t.source === "cash_count_expense" && t.type === "expense" && t.payment_method === "cash" && !t.paid_by;

/**
 * Entries that move cash separately from the last count, including backdated shortfalls.
 * @template {Entry} T @param {CashSettings} s @param {T[]} entries @returns {T[]}
 */
export function sinceCount(s, entries) {
  const seen = new Set(s.cash_seen ?? []);
  const asOf = s.cash_as_of ?? "";
  if (s.cash_check_payments?.length) {
    const counted = entries.filter((row) => row.date === asOf && row.payment_method === "cash");
    for (const id of replacementPaymentIds(s.cash_check_payments, counted, seen)) seen.add(id);
  }
  return entries.filter((t) => t.date > asOf || ((t.date === asOf || cashCountExpense(t)) && !seen.has(t.id)));
}

/** Cash in hand now; null until tracked. @param {CashSettings | null | undefined} s @param {Entry[]} entries */
export function cashInHand(s, entries) {
  if (!s || !cashTracked(s)) return null;
  return Math.round(sinceCount(s, entries).reduce((c, t) => c + cashSign(t) * Number(t.amount), Number(s.cash_amount)));
}

/** Cash spent since the last count ("₹2,100 spent in cash since"). @param {CashSettings} s @param {Entry[]} entries */
export const cashSpentSince = (s, entries) =>
  sinceCount(s, entries).reduce((sum, t) => sum + (cashSign(t) < 0 ? Number(t.amount) : 0), 0);

/**
 * The entries that can move the bank (accountBalance.mjs). From the day cash tracking started, cash
 * spending and cash income stay in the wallet. Backdated cash-count expenses also stay in the
 * wallet, even if dated before tracking began.
 * @template {Entry} T @param {T[]} entries @param {CashSettings | null | undefined} s @returns {T[]}
 */
export function bankEntries(entries, s) {
  const from = s?.cash_from;
  if (!from) return entries;
  return entries.filter(
    (t) =>
      !(
        (t.date >= from || cashCountExpense(t)) &&
        t.payment_method === "cash" &&
        cashSign(t) !== 0 &&
        t.type !== "cash_withdrawal" &&
        t.type !== "cash_correction"
      ),
  );
}
