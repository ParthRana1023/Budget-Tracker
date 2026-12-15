// Loans and EMIs (plans/v12-handoff-plan.md D1, D2, D5; plans/v12-ui-plan.md U1). Amounts are
// integer minor units, dates 'YYYY-MM-DD', rate is yearly %. The first EMI falls one month after
// start_date, as with Indian bank loans (the Add loan form asks for the first EMI and works
// start_date back from it). An EMI counts as paid only once logged: `paid_before` EMIs from before
// tracking, then one debt_payments row each, oldest first (the k-th row pays EMI paid_before + k,
// and its `prepaid` comes off the balance that month, shortening the loan, EMI unchanged). An
// unlogged EMI keeps the balance up, so net worth never counts a payment that wasn't made.
// Interest is monthly on the balance, so a bank's daily-interest figure can differ a little.
// No imports but investments.mjs (date helpers), so the push job can use a copy.

import { addMonths } from "./investments.mjs";

/**
 * @typedef {{ id: string, name: string, kind?: string, lender?: string | null, principal: number, rate: number,
 *   tenure_months: number, start_date: string, emi?: number | null, recurring_item_id?: string | null,
 *   closed_on?: string | null, paid_before?: number | null }} Debt
 * @typedef {{ debt_id: string, date: string, amount: number, prepaid?: number | null, created_at?: string }} Payment
 * @typedef {{ n: number, date: string, emi: number, interest: number, principal: number, extra: number,
 *   balance: number, logged: boolean, paidOn: string | null }} Row
 */

/** What the database accepts. The handoff's form offers home, car, education, personal, gold, other. */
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

/** start_date for a loan whose first EMI is on `firstEmi`. */
export const startFor = (/** @type {string} */ firstEmi) => addMonths(firstEmi, -1);

/** This loan's logged payments, oldest first. */
const paymentsOf = (/** @type {Debt} */ d, /** @type {Payment[]} */ payments) =>
  payments
    .filter((p) => p.debt_id === d.id)
    .sort(
      (a, b) => a.date.localeCompare(b.date) || String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")),
    );

const paidBefore = (/** @type {Debt} */ d) => Math.max(0, Number(d.paid_before ?? 0));

/**
 * The repayment schedule to the end. Rows up to paid_before + payments are logged (paidOn is the
 * payment's date, null for one paid before tracking) and carry that payment's prepayment; the
 * rest are projected at the same EMI. Stops early (last balance > 0) when the EMI doesn't cover
 * the month's interest.
 * @param {Debt} d @param {Payment[]} [payments] @returns {Row[]}
 */
export function schedule(d, payments = []) {
  const r = monthlyRate(d),
    emi = emiOf(d),
    before = paidBefore(d),
    mine = paymentsOf(d, payments);
  let bal = Number(d.principal);
  /** @type {Row[]} */
  const rows = [];
  for (let k = 1; bal > 0 && k <= MAX_MONTHS; k++) {
    const interest = Math.round(bal * r);
    if (emi <= interest) break;
    const principal = Math.min(emi - interest, bal);
    bal -= principal;
    const pay = k > before ? mine[k - before - 1] : undefined;
    const extra = Math.min(Math.max(0, Number(pay?.prepaid ?? 0)), bal);
    bal -= extra;
    rows.push({
      n: k,
      date: dueDate(d, k),
      emi: principal + interest,
      interest,
      principal,
      extra,
      balance: bal,
      logged: k <= before + mine.length,
      paidOn: pay?.date ?? null,
    });
  }
  return rows;
}

const isClosed = (/** @type {Debt} */ d, /** @type {string} */ on) => !!d.closed_on && d.closed_on <= on;

/** EMIs logged by the end of `on`: those paid before tracking that were due by then, plus payments dated by then. */
function loggedBy(/** @type {Debt} */ d, /** @type {Payment[]} */ payments, /** @type {string} */ on) {
  let before = 0;
  while (before < paidBefore(d) && dueDate(d, before + 1) <= on) before++;
  return before + paymentsOf(d, payments).filter((p) => p.date <= on).length;
}

/**
 * Still owed at the end of `on`, after the EMIs logged by then. 0 before the loan starts and once
 * it's closed.
 * @param {Debt} d @param {Payment[]} payments @param {string} on
 */
export function outstanding(d, payments, on) {
  if (on < d.start_date || isClosed(d, on)) return 0;
  const rows = schedule(d, payments);
  const n = Math.min(loggedBy(d, payments, on), rows.length);
  return n ? rows[n - 1].balance : Number(d.principal);
}

/** How many EMIs fall due by `on` (the Add loan form's "EMIs paid so far" default). */
export function dueCount(/** @type {Debt} */ d, /** @type {string} */ on) {
  if (on < d.start_date) return 0;
  let k = 0;
  while (k < Number(d.tenure_months) && dueDate(d, k + 1) <= on) k++;
  return k;
}

/**
 * Where a loan stands today. `late` is true when the next unlogged EMI's date has come.
 * monthsLeft, endDate and interestLeft are null when the EMI never clears the interest.
 * @param {Debt} d @param {Payment[]} payments @param {string} today
 */
export function payoff(d, payments, today) {
  const rows = schedule(d, payments);
  const emi = emiOf(d);
  const logged = Math.min(paidBefore(d) + paymentsOf(d, payments).length, rows.length);
  const interestPaid = rows.slice(0, logged).reduce((s, r) => s + r.interest, 0);
  if (isClosed(d, today))
    return {
      emi,
      left: 0,
      paidPct: 100,
      logged,
      total: rows.length,
      monthsLeft: 0,
      endDate: d.closed_on ?? null,
      nextDue: null,
      late: false,
      done: true,
      interestPaid,
      interestLeft: 0,
    };
  const left = logged ? rows[logged - 1].balance : Number(d.principal);
  const endless = !rows.length || rows[rows.length - 1].balance > 0;
  // Past the schedule's end (an EMI that never clears the interest) the dates still run on.
  const nextDue = left > 0 ? (rows[logged]?.date ?? dueDate(d, logged + 1)) : null;
  return {
    emi,
    left,
    paidPct: Math.min(100, Math.max(0, Math.round((1 - left / Number(d.principal)) * 100))),
    logged,
    total: rows.length,
    monthsLeft: endless ? null : rows.length - logged,
    endDate: endless ? null : rows[rows.length - 1].date,
    nextDue,
    late: !!nextDue && nextDue <= today,
    done: left <= 0,
    interestPaid,
    interestLeft: endless ? null : rows.slice(logged).reduce((s, r) => s + r.interest, 0),
  };
}

/**
 * Payoff planner (D2: loans only, card dues stay out). From next month, every loan pays its EMI
 * on what's left after its logged EMIs; `extra` a month, plus the EMI of each loan once it's
 * cleared (the rollover), goes to one loan at a time: snowball = smallest balance first,
 * avalanche = highest rate first. The baseline is EMIs only, with no rollover. Month m is m months
 * after today, so dates are to the month. repaid12 = principal paid in the next 12 months.
 * @param {Debt[]} debts @param {Payment[]} payments @param {string} today @param {number} extra
 * @param {"snowball" | "avalanche"} method
 */
export function payoffPlan(debts, payments, today, extra = 0, method = "avalanche") {
  const live = debts
    .filter((d) => !isClosed(d, today) && today >= d.start_date)
    .map((d) => ({ d, bal: payoff(d, payments, today).left, emi: emiOf(d), r: monthlyRate(d) }))
    .filter((x) => x.bal > 0);
  const order = (/** @type {typeof live} */ xs) =>
    [...xs].sort(method === "snowball" ? (a, b) => a.bal - b.bal || b.r - a.r : (a, b) => b.r - a.r || a.bal - b.bal);

  const run = (/** @type {number} */ extraPool, /** @type {boolean} */ rollover) => {
    const xs = live.map((x) => ({ ...x, end: /** @type {number | null} */ (null) }));
    let interest = 0,
      repaid12 = 0,
      m = 0;
    while (xs.some((x) => x.bal > 0) && m < MAX_MONTHS) {
      m++;
      let pool = extraPool;
      const start = xs.reduce((s, x) => s + x.bal, 0);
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
      if (m <= 12) repaid12 += start - xs.reduce((s, x) => s + x.bal, 0);
    }
    const done = xs.every((x) => x.bal === 0);
    return {
      months: done ? m : null,
      interest,
      repaid12,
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
  const wasEnd = new Map(base.loans.map((l) => [l.id, l.endDate]));
  return {
    method,
    extra: Math.max(0, Number(extra)),
    // Payoff order; the first still open gets the extra now. `was` is its end with EMIs only.
    order: [...plan.loans]
      .sort((a, b) => (a.months ?? Infinity) - (b.months ?? Infinity))
      .map((l) => ({ ...l, was: wasEnd.get(l.id) ?? null })),
    months: plan.months,
    debtFreeDate: plan.months == null ? null : addMonths(today, plan.months),
    interest: plan.interest,
    repaid12: plan.repaid12,
    baseline: {
      months: base.months,
      debtFreeDate: base.months == null ? null : addMonths(today, base.months),
      interest: base.interest,
      repaid12: base.repaid12,
    },
    monthsSaved: plan.months != null && base.months != null ? base.months - plan.months : null,
    interestSaved: base.interest - plan.interest,
  };
}
