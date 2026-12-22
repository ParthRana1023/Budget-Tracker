// "What if" (plans/v12-handoff-plan.md D7, plans/v12-ui-plan.md discrepancies 8–13): try a change
// and see before → after, as the design handoff's money-plan model works it out. Nothing is
// stored. Amounts are integer minor units, dates 'YYYY-MM-DD', months 'YYYY-MM'; a pay cycle
// counts as a month (cycle m starts m months after this one).
// Levers:
//   cut       spend `pct`% less in a category than its usual (last 3 cycles); toGoals sends the
//             money to goals (less safe to spend), else it's spent elsewhere (no change)
//   oneOff    a purchase this cycle or next: off that cycle's safe to spend and off net worth
//   saveFirst a new save-first % or amount
//   extraDebt paid on loans each cycle on top of the saved payoff plan's extra
//   salary    a new take-home pay from the cycle starting in month `from`
// Safe to spend this cycle is the live figure; later cycles are planned: pay − save first − fixed
// bills (linked loan EMI bills included) − the plan's extra − levers. Goals fill one at a time in
// order of their target dates from save first less monthly investments.

import { usual } from "./forecast.mjs";
import { planAheadHistory } from "./reports.mjs";
import { addDaysStr } from "./cycle.mjs";
import { cycleFor, parseLocalDate, paySchedule } from "./periods.mjs";
import { payoffPlan } from "./debts.mjs";
import { addMonths } from "./investments.mjs";
import { planFor, saveFirstAmount } from "./plan.mjs";

/**
 * @typedef {{ cut?: { categoryId: string, pct: number, toGoals?: boolean } | null,
 *   oneOff?: { amount: number, when: "this" | "next" } | null,
 *   saveFirst?: { pct?: number | null, amount?: number | null } | null, extraDebt?: number,
 *   salary?: { amount: number, from: string } | null }} Levers
 * @typedef {{ settings: any, entries: any[], today: string, period: { startStr: string, endStr: string },
 *   safe: number, fixed: number, investMonthly?: number, debts?: import("./debts.mjs").Debt[],
 *   categoryHistory?: ReturnType<typeof planAheadHistory>,
 *   commitmentsFor?: (period: ReturnType<typeof cycleFor>, month: number) => number,
 *   investmentsFor?: (period: ReturnType<typeof cycleFor>) => number,
 *   payments?: import("./debts.mjs").Payment[],
 *   goals?: Array<{ id: string, name: string, remaining: number, target?: string | null }>,
 *   netWorthNow?: number | null }} Input
 */

const GOAL_MONTHS = 240;

/**
 * An everyday spending baseline for a proposed category cut, after separating recurring commitments.
 * @param {string} categoryId @param {ReturnType<typeof planAheadHistory>} history
 */
export const usualSpend = (categoryId, history) =>
  history.observed.has(categoryId) ? (usual(history.cycles.map((cycle) => cycle.byCat.get(categoryId) ?? 0)) ?? 0) : 0;

/** Months from `a` to `b` ('YYYY-MM'). */
const monthDiff = (/** @type {string} */ a, /** @type {string} */ b) =>
  (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

const pair = (/** @type {any} */ before, /** @type {any} */ after) => ({ before, after });

/**
 * Before and after for safe to spend (this cycle, next cycle, and a later cycle for the note),
 * goal dates, the debt-free date and net worth in 12 months.
 * @param {Input} input @param {Levers} [levers]
 */
export function whatIf(input, levers = {}) {
  const { settings, entries, today, period, safe, debts = [], payments = [], goals = [] } = input;
  const fixed = Number(input.fixed ?? 0);
  const invest = Number(input.investMonthly ?? 0);
  const planExtra = Math.max(0, Number(settings?.payoff_extra ?? 0));
  const method = settings?.payoff_method === "snowball" ? "snowball" : "avalanche";

  const schedule = paySchedule(settings);
  const periods = [cycleFor(parseLocalDate(period.startStr), schedule)];
  const cycleOf = (/** @type {number} */ m) => {
    while (periods.length <= m) {
      periods.push(cycleFor(parseLocalDate(addDaysStr(periods.at(-1).endStr, 1)), schedule));
    }
    return periods[m];
  };
  const startOf = (/** @type {number} */ m) => cycleOf(m).startStr;
  const salary = levers.salary && Number(levers.salary.amount) > 0 ? levers.salary : null;
  const sf = levers.saveFirst;
  /** Pay and save first for cycle m, before or after the levers. */
  const planOf = (/** @type {number} */ m, /** @type {boolean} */ after) => {
    const plan = planFor(settings, startOf(m));
    const pay =
      after && salary && startOf(m).slice(0, 7) >= salary.from
        ? Number(salary.amount)
        : Number(plan.take_home_pay ?? 0);
    const p = { ...plan, take_home_pay: pay };
    if (after && sf?.amount != null) p.savings_amount = Math.max(0, Number(sf.amount));
    else if (after && sf?.pct != null)
      Object.assign(p, { savings_amount: null, savings_pct: Math.max(0, Number(sf.pct)) });
    return { pay, save: saveFirstAmount(p) };
  };

  const cut = levers.cut
    ? (() => {
        const c = /** @type {NonNullable<Levers["cut"]>} */ (levers.cut);
        const history =
          input.categoryHistory ??
          planAheadHistory({
            transactions: entries,
            settings,
            categories: [],
            recurringItems: [],
            today,
            next: cycleOf(1),
          });
        const usual = usualSpend(c.categoryId, history);
        const pct = Math.min(100, Math.max(0, Number(c.pct)));
        return { categoryId: c.categoryId, usual, pct, freed: Math.round((usual * pct) / 100), toGoals: !!c.toGoals };
      })()
    : null;
  const toGoals = cut?.toGoals ? cut.freed : 0;
  const extra = debts.length ? Math.max(0, Number(levers.extraDebt ?? 0)) : 0;
  const buy = levers.oneOff && Number(levers.oneOff.amount) > 0 ? levers.oneOff : null;
  const buyNow = buy?.when === "this" ? Number(buy.amount) : 0;
  const buyNext = buy?.when === "next" ? Number(buy.amount) : 0;

  /** Planned safe to spend in cycle m (m ≥ 1). */
  const safeOf = (/** @type {number} */ m, /** @type {boolean} */ after) => {
    const { pay, save } = planOf(m, after);
    const committed = input.commitmentsFor?.(cycleOf(m), m) ?? fixed;
    return pay - save - committed - planExtra - (after ? extra + toGoals : 0);
  };
  // The note's later cycle: the salary month when that's after next, else the one after next.
  const laterM = salary ? Math.max(2, monthDiff(period.startStr.slice(0, 7), salary.from)) : 2;
  const next = pair(safeOf(1, false), safeOf(1, true) - buyNext);
  const now = pair(safe, safe - buyNow);

  // Goals: each month's pot goes to the goal due first until it's done, then the next.
  const ordered = goals
    .filter((g) => g.remaining > 0)
    .sort((a, b) => (a.target ?? "9999").localeCompare(b.target ?? "9999"));
  const fill = (/** @type {boolean} */ after) => {
    const left = ordered.map((g) => g.remaining);
    /** @type {Array<string | null>} */
    const done = ordered.map(() => null);
    for (let m = 1; m <= GOAL_MONTHS && done.some((d) => !d); m++) {
      const due = input.investmentsFor?.(cycleOf(m)) ?? invest;
      let pot = Math.max(0, planOf(m, after).save - due + (after ? toGoals : 0));
      for (let i = 0; i < left.length && pot > 0; i++) {
        if (done[i]) continue;
        const p = Math.min(pot, left[i]);
        left[i] -= p;
        pot -= p;
        if (left[i] <= 0) done[i] = startOf(m).slice(0, 7);
      }
    }
    return done;
  };
  const g0 = fill(false),
    g1 = fill(true);
  const goalRows = ordered.map((g, i) => {
    const target = g.target ? g.target.slice(0, 7) : null;
    const late = g1[i] && target ? monthDiff(target, /** @type {string} */ (g1[i])) : null;
    return {
      id: g.id,
      name: g.name,
      remaining: g.remaining,
      target,
      before: g0[i],
      after: g1[i],
      monthsSooner: g0[i] && g1[i] ? monthDiff(/** @type {string} */ (g1[i]), /** @type {string} */ (g0[i])) : null,
      // Against the goal's own date: negative = early. Null without a date; after null = not within 20 years.
      monthsLate: late,
    };
  });
  const moves = goalRows.map((g) => g.monthsSooner ?? 0);
  const goalsSooner = moves.some((x) => x > 0) ? Math.max(...moves) : Math.min(0, ...moves);

  const open = debts.length > 0;
  const d0 = open ? payoffPlan(debts, payments, today, planExtra, method) : null;
  const d1 = open ? payoffPlan(debts, payments, today, planExtra + extra, method) : null;

  // Net worth in 12 months: grows by what's saved first (and a cut sent to goals) and the loan
  // principal paid; a one-off purchase comes off.
  const nw = input.netWorthNow ?? null;
  let add0 = 0,
    add1 = 0;
  for (let m = 1; m <= 12; m++) {
    add0 += planOf(m, false).save;
    add1 += planOf(m, true).save + toGoals;
  }
  const nwBefore = nw == null ? null : nw + add0 + (d0?.repaid12 ?? 0);
  const nwAfter = nw == null ? null : nw + add1 + (d1?.repaid12 ?? 0) - (buy ? Number(buy.amount) : 0);

  return {
    cut,
    safe: {
      now,
      next: { ...next, month: startOf(1).slice(0, 7) },
      later: { month: startOf(laterM).slice(0, 7), after: safeOf(laterM, true) },
      // "That's more than <month> has room for."
      overRoom: next.after < 0 || now.after < 0,
    },
    goals: goalRows,
    goalsSooner,
    debtFree:
      d0 && d1
        ? {
            ...pair(d0.debtFreeDate, d1.debtFreeDate),
            monthsSooner: d0.months != null && d1.months != null ? d0.months - d1.months : null,
            interestSaved: d0.interest - d1.interest,
          }
        : null,
    netWorth12: pair(nwBefore, nwAfter),
  };
}
