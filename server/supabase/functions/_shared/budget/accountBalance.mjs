// Account balance, checked against the bank (handoff v5 §4, §4a). Amounts are minor units, entries
// in today's base (baseSwitch.mjs inTodaysBase). SaveFirst never adds a correction entry: a gap
// with the bank is closed by fixing amounts already logged (fix_entries) or logging a missed one.
import { dayLabel } from "./cycle.mjs";
import { replacementPaymentIds } from "./ledgerPayments.mjs";

/**
 * @typedef {{ id: string, type: string, amount: number, date: string, payment_method?: string | null,
 *   recorded_currency?: string, created_at?: string, paid_by?: string | null }} Entry
 * @typedef {{ balance_amount?: number | null, balance_as_of?: string | null, bank_amount?: number | null,
 *   bank_date?: string | null, bank_checked_at?: string | null,
 *   bank_check_payments?: import("./ledgerPayments.mjs").CheckedPayment[] | null }} BalanceSettings
 */

/**
 * What an entry does to the bank balance: + income, + a friend paying you back for a trip, − an
 * expense not on a credit card (all of it, shares included: v6 D7), − a card bill payment, − a cash
 * withdrawal. Card spends count when the bill is paid; savings and carries stay in the account.
 * While cash is tracked, cash entries are left out first (cash.mjs bankEntries).
 * @param {Entry} t @returns {-1 | 0 | 1}
 */
export function bankSign(t) {
  // Netted (offset) or paid by someone else: no money moved (v7).
  if (t.payment_method === "offset" || t.payment_method === "guardian_card" || t.paid_by) return 0;
  if (t.type === "income" || t.type === "repayment") return 1;
  if (t.type === "settlement") return -1;
  if (t.type === "card_payment" || t.type === "cash_withdrawal") return -1;
  if (t.type === "expense" && t.payment_method !== "credit_card") return -1;
  return 0;
}

/**
 * The balance from the "as of" figure and every entry dated on or after it. Null until set.
 * @param {BalanceSettings | null | undefined} s @param {Entry[]} entries
 * @param {number} [extra] money moved by other means since then (investments.mjs bankMoves)
 * @returns {number | null}
 */
export function trackedBalance(s, entries, extra = 0) {
  if (s?.balance_amount == null || !s.balance_as_of) return null;
  let b = Number(s.balance_amount) + extra;
  for (const t of entries) if (t.date >= s.balance_as_of) b += bankSign(t) * Number(t.amount);
  return Math.round(b);
}

/**
 * Before a starting balance is added: what the logged entries alone did to the account, from the
 * first one. Not the real balance (money held before logging isn't known). Null with no entries.
 * @param {Entry[]} entries @returns {{ net: number, since: string } | null}
 */
export function netSinceLogging(entries) {
  let net = 0,
    since = "";
  for (const t of entries) {
    const sign = bankSign(t);
    if (!sign) continue;
    net += sign * Number(t.amount);
    if (!since || t.date < since) since = t.date;
  }
  return since ? { net: Math.round(net), since } : null;
}

/**
 * The entries a bank figure from `date` had seen: dated before it, or on it and logged by `at`
 * (when it was entered). Entries logged after a check are new spending, not a gap.
 * @template {Entry} T
 * @param {T[]} entries @param {string} date @param {string | null} [at] ISO timestamp
 * @returns {T[]}
 */
export const seenBy = (entries, date, at) =>
  entries.filter(
    (t) => t.date < date || (t.date === date && !(at && t.created_at && Date.parse(t.created_at) > Date.parse(at))),
  );

/** Entries represented by the bank check, including a re-entered same-day reimbursement.
 * @template {Entry} T @param {BalanceSettings} s @param {T[]} entries @returns {T[]}
 */
export function bankCheckEntries(s, entries) {
  if (!s.bank_date) return entries;
  const checked = seenBy(entries, s.bank_date, s.bank_checked_at);
  if (!s.bank_check_payments?.length) return checked;
  const dateRows = entries.filter((row) => row.date === s.bank_date);
  const seen = new Set(checked.map((row) => row.id));
  const replaced = replacementPaymentIds(s.bank_check_payments, dateRows, seen);
  return [...checked, ...dateRows.filter((row) => replaced.has(row.id))];
}

/**
 * Bank figure − tracked balance at the check; null without both. Negative: more left the account
 * than logged.
 * @param {BalanceSettings | null | undefined} s @param {Entry[]} entries
 * @param {number} [extra] as trackedBalance, from balance_as_of up to bank_date
 */
export function bankGap(s, entries, extra = 0) {
  if (s?.bank_amount == null || !s.bank_date || (s.balance_as_of && s.bank_date < s.balance_as_of)) return null;
  const tracked = trackedBalance(s, bankCheckEntries(s, entries), extra);
  return tracked === null ? null : Number(s.bank_amount) - tracked;
}

/**
 * Entries "Fix old entries" can change: they move the bank balance, are dated in this or last
 * cycle (from `earliest`) and on or after the balance date, up to today. Entries made in another
 * base aren't listed (their amount here is a conversion). Newest first.
 * @template {Entry} T
 * @param {T[]} entries @param {{ asOf: string, earliest: string, today: string }} o
 * @param {(entry: T) => number} [sign]
 * @returns {T[]}
 */
export function fixCandidates(entries, { asOf, earliest, today }, sign = bankSign) {
  const from = asOf > earliest ? asOf : earliest;
  return entries
    .filter((t) => sign(t) !== 0 && !t.recorded_currency && t.date >= from && t.date <= today)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** What changing an entry to `amount` does to the balance. @param {Entry} t @param {number} amount */
export const fixEffect = (t, amount, sign = bankSign) => sign(t) * (amount - Number(t.amount));

/**
 * The amount that covers what's left of the gap on this entry (its own amount if that would go
 * to zero or below).
 * @param {Entry} t @param {number} left gap still to fix
 */
export function suggestFix(t, left, sign = bankSign) {
  const v = Number(t.amount) + sign(t) * left;
  return v > 0 ? v : Number(t.amount);
}

/** "today", "yesterday" or "on 12 Nov", for "Your bank showed ₹X …". @param {string} date @param {string} today */
export function whenSaid(date, today) {
  const l = dayLabel(date, today);
  return l === "Today" || l === "Yesterday" ? l.toLowerCase() : `on ${l}`;
}
