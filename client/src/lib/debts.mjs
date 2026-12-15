// Loans and EMIs (plans/v12-handoff-plan.md D1, D2, D5). Amounts are integer minor units, dates
// 'YYYY-MM-DD', rate is yearly %. The first EMI falls one month after start_date, as with Indian
// bank loans. Scheduled EMIs count as paid (they are a fixed bill the budget already reserves);
// expense entries with debt_id only add prepayments (anything above the EMI in a month, which
// shortens the loan, EMI unchanged) and, once any are logged, flag months with less than the EMI.
// Interest is monthly on the balance, so a bank's daily-interest figure can differ a little.
// No imports but investments.mjs (date helpers), so the push job can use a copy.

import { addMonths, daysBetween, monthsBetween } from "./investments.mjs";

/**
 * @typedef {{ id: string, name: string, kind?: string, principal: number, rate: number,
 *   tenure_months: number, start_date: string, emi?: number | null, recurring_item_id?: string | null,
 *   closed_on?: string | null }} Debt
 * @typedef {{ id?: string, type: string, amount: number, date: string, debt_id?: string | null }} Entry
 * @typedef {{ n: number, date: string, emi: number, interest: number, principal: number, extra: number,
 *   balance: number }} Row
 */

export const KINDS = /** @type {const} */ ([
  "home",
  "car",
  "bike",
  "personal",
  "education",
  "gold",
  "consumer",
  "other",
]);
/** Days after a due date before a short month counts as missed. */
export const GRACE_DAYS = 5;
const MAX_MONTHS = 1200;

const monthlyRate = (/** @type {Debt} */ d) => Number(d.rate) / 1200;

/** The standard EMI (reducing balance). Rate 0: principal split evenly, rounded up. */
export function emiFor(/** @type {number} */ principal, /** @type {number} */ rate, /** @type {number} */ months) {
  const p = Number(principal),
    r = Number(rate) / 1200,
    n = Number(months);
  if (r === 0) return Math.ceil(p / n);
  const f = (1 + r) ** n;
  return Math.round((p * r * f) / (f - 1));
}

/** The EMI in use: the bank's when entered, else the formula. */
export const emiOf = (/** @type {Debt} */ d) => (d.emi ? Number(d.emi) : emiFor(d.principal, d.rate, d.tenure_months));

/** Date of EMI number k (1 = first). */
export const dueDate = (/** @type {Debt} */ d, /** @type {number} */ k) => addMonths(d.start_date, k);

/** The EMI number a payment on `date` belongs to: the nearest due date. */
function emiNumber(/** @type {Debt} */ d, /** @type {string} */ date) {
  const m = date < d.start_date ? 0 : monthsBetween(d.start_date, date);
  if (m < 1) return 1;
  const before = Math.abs(daysBetween(dueDate(d, m), date));
  const after = Math.abs(daysBetween(date, dueDate(d, m + 1)));
  return before <= after ? m : m + 1;
}

/** Logged payments for this loan, summed per EMI number. */
function paidByEmi(/** @type {Debt} */ d, /** @type {Entry[]} */ entries) {
  /** @type {Map<number, number>} */
  const out = new Map();
  for (const t of entries) {
    if (t.debt_id !== d.id || t.type !== "expense") continue;
    const k = emiNumber(d, t.date);
    out.set(k, (out.get(k) ?? 0) + Number(t.amount));
  }
  return out;
}

/**
 * The repayment schedule to the end, with logged prepayments applied on their EMI's date. Stops
 * early (last balance > 0) when the EMI doesn't cover the month's interest.
 * @param {Debt} d @param {Entry[]} [entries] @returns {Row[]}
 */
export function schedule(d, entries = []) {
  const r = monthlyRate(d),
    emi = emiOf(d),
    paid = paidByEmi(d, entries);
  let bal = Number(d.principal);
  /** @type {Row[]} */
  const rows = [];
  for (let k = 1; bal > 0 && k <= MAX_MONTHS; k++) {
    const interest = Math.round(bal * r);
    if (emi <= interest) break;
    const principal = Math.min(emi - interest, bal);
    bal -= principal;
    const extra = Math.min(Math.max(0, (paid.get(k) ?? 0) - emi), bal);
    bal -= extra;
    rows.push({ n: k, date: dueDate(d, k), emi: principal + interest, interest, principal, extra, balance: bal });
  }
  return rows;
}

const isClosed = (/** @type {Debt} */ d, /** @type {string} */ on) => !!d.closed_on && d.closed_on <= on;

/** Still owed on `on`: 0 before the loan starts and once it's closed. */
export function outstanding(/** @type {Debt} */ d, /** @type {Entry[]} */ entries, /** @type {string} */ on) {
  if (on < d.start_date || isClosed(d, on)) return 0;
  const past = schedule(d, entries).filter((r) => r.date <= on);
  return past.length ? past[past.length - 1].balance : Number(d.principal);
}

/**
 * Due dates since the first logged payment where less than the EMI was logged, past the grace
 * days. Empty when nothing is logged against the loan (EMIs are then taken as paid).
 * @param {Debt} d @param {Entry[]} entries @param {string} today
 */
export function missedEmis(d, entries, today) {
  if (isClosed(d, today)) return [];
  const paid = paidByEmi(d, entries);
  if (!paid.size) return [];
  const first = Math.min(...paid.keys());
  return schedule(d, entries)
    .filter((r) => r.n >= first && daysBetween(r.date, today) > GRACE_DAYS && (paid.get(r.n) ?? 0) < r.emi)
    .map((r) => r.date);
}

/**
 * Where a loan stands today. monthsLeft, endDate and interestLeft are null when the EMI never
 * clears the interest.
 * @param {Debt} d @param {Entry[]} entries @param {string} today
 */
export function payoff(d, entries, today) {
  const rows = schedule(d, entries);
  const emi = emiOf(d);
  const interestPaid = rows.filter((r) => r.date <= today).reduce((s, r) => s + r.interest, 0);
  if (isClosed(d, today))
    return {
      emi,
      left: 0,
      paidPct: 100,
      monthsLeft: 0,
      endDate: d.closed_on ?? null,
      nextDue: null,
      interestPaid,
      interestLeft: 0,
      missed: [],
    };
  // A loan starting later shows its full amount here; net worth (outstanding) counts it from the start.
  const left = today < d.start_date ? Number(d.principal) : outstanding(d, entries, today);
  const endless = !rows.length || rows[rows.length - 1].balance > 0;
  const future = rows.filter((r) => r.date > today);
  return {
    emi,
    left,
    paidPct: Math.min(100, Math.max(0, Math.round((1 - left / Number(d.principal)) * 100))),
    monthsLeft: endless ? null : future.length,
    endDate: endless ? null : rows[rows.length - 1].date,
    nextDue:
      left <= 0
        ? null
        : (future[0]?.date ?? dueDate(d, today < d.start_date ? 1 : monthsBetween(d.start_date, today) + 1)),
    interestPaid,
    interestLeft: endless ? null : future.reduce((s, r) => s + r.interest, 0),
    missed: missedEmis(d, entries, today),
  };
}

/**
 * Payoff planner (D2: loans only, card dues stay out). From today, every loan pays its EMI each
 * month; `extra` a month, plus the EMI of each loan once it's cleared, goes to one loan at a time:
 * snowball = smallest balance first, avalanche = highest rate first. The baseline is EMIs only.
 * Months count from today, so dates are approximate to the month.
 * @param {Debt[]} debts @param {Entry[]} entries @param {string} today @param {number} extra
 * @param {"snowball" | "avalanche"} method
 */
export function payoffPlan(debts, entries, today, extra = 0, method = "avalanche") {
  const live = debts
    .filter((d) => !isClosed(d, today) && today >= d.start_date)
    .map((d) => ({ d, bal: outstanding(d, entries, today), emi: emiOf(d), r: monthlyRate(d) }))
    .filter((x) => x.bal > 0);
  const order = (/** @type {typeof live} */ xs) =>
    [...xs].sort(method === "snowball" ? (a, b) => a.bal - b.bal || b.r - a.r : (a, b) => b.r - a.r || a.bal - b.bal);

  const run = (/** @type {number} */ extraPool, /** @type {boolean} */ rollover) => {
    const xs = live.map((x) => ({ ...x, end: /** @type {number | null} */ (null) }));
    let interest = 0,
      m = 0;
    while (xs.some((x) => x.bal > 0) && m < MAX_MONTHS) {
      m++;
      let pool = extraPool;
      for (const x of xs) {
        if (x.bal <= 0) {
          if (rollover) pool += x.emi;
          continue;
        }
        const i = Math.round(x.bal * x.r);
        interest += i;
        const pay = Math.min(x.emi, x.bal + i);
        x.bal += i - pay;
        if (x.bal <= 0) {
          x.bal = 0;
          x.end = m;
          if (rollover) pool += x.emi - pay;
        }
      }
      for (const x of order(xs.filter((y) => y.bal > 0))) {
        if (pool <= 0) break;
        const p = Math.min(pool, x.bal);
        x.bal -= p;
        pool -= p;
        if (x.bal === 0) x.end = m;
      }
    }
    const done = xs.every((x) => x.bal === 0);
    return {
      months: done ? m : null,
      interest,
      loans: xs.map((x) => ({
        id: x.d.id,
        name: x.d.name,
        months: x.end,
        endDate: x.end ? addMonths(today, x.end) : null,
      })),
    };
  };

  const plan = run(Math.max(0, Number(extra)), true);
  const base = run(0, false);
  return {
    method,
    extra: Math.max(0, Number(extra)),
    order: [...plan.loans].sort((a, b) => (a.months ?? Infinity) - (b.months ?? Infinity)),
    months: plan.months,
    debtFreeDate: plan.months == null ? null : addMonths(today, plan.months),
    interest: plan.interest,
    baseline: { months: base.months, interest: base.interest },
    monthsSaved: plan.months != null && base.months != null ? base.months - plan.months : null,
    interestSaved: base.interest - plan.interest,
  };
}
