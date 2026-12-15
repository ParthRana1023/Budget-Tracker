// "What if" (plans/v12-handoff-plan.md D7): try a change and see before → after. Nothing is
// stored. Amounts are integer minor units, dates 'YYYY-MM-DD'; a pay cycle counts as a month.
// Levers:
//   cut       spend `pct`% less in a category than its usual (last 3 cycles), the money saved
//   oneOff    a purchase on `date`: off this cycle's safe to spend if in it, off net worth either way
//   saveFirst a new save-first % or amount, from this cycle
//   extraDebt paid on loans each cycle, out of spending money (debts.mjs payoffPlan)
//   salary    a new take-home pay, from the next cycle
// Money not spent raises net worth; money spent doesn't (so a raise only adds what it saves).

import { addDaysStr } from "./cycle.mjs";
import { outstanding, payoffPlan } from "./debts.mjs";
import { simulateGoalCompletion } from "./goalAnalytics.mjs";
import { addMonths, monthsBetween } from "./investments.mjs";
import { cycleFor, parseLocalDate, paySchedule } from "./periods.mjs";
import { planFor, saveFirstAmount } from "./plan.mjs";
import { categoryParts } from "./split.mjs";

/**
 * @typedef {{ cut?: Array<{ categoryId: string, pct: number }>, oneOff?: { amount: number, date: string } | null,
 *   saveFirst?: { pct?: number | null, amount?: number | null } | null, extraDebt?: number,
 *   salary?: number | null, method?: "snowball" | "avalanche" }} Levers
 * @typedef {{ settings: any, entries: any[], today: string, period: { startStr: string, endStr: string },
 *   safe: number, debts?: import("./debts.mjs").Debt[],
 *   goals?: Array<{ id: string, name: string, remaining: number, monthlyPace: number }>,
 *   netWorthNow?: number | null }} Input
 */

const HISTORY = 3;

/**
 * Average spend in a category over the last `n` finished cycles (what counts, as in safe to
 * spend: your share, by split part; trips and the reserve left out). 0 with no history.
 * @param {string} categoryId @param {any[]} entries @param {any} settings @param {string} today
 */
export function usualSpend(categoryId, entries, settings, today, n = HISTORY) {
  const schedule = paySchedule(settings);
  let p = cycleFor(parseLocalDate(today), schedule);
  let total = 0;
  for (let k = 0; k < n; k++) {
    p = cycleFor(parseLocalDate(addDaysStr(p.startStr, -1)), schedule);
    for (const t of entries) {
      if (t.type !== "expense" || t.trip_id || t.from_reserve || t.date < p.startStr || t.date > p.endStr) continue;
      for (const part of categoryParts(t)) if (part.category_id === categoryId) total += part.amount;
    }
  }
  return Math.round(total / n);
}

const pair = (/** @type {any} */ before, /** @type {any} */ after) => ({ before, after });

/**
 * Before and after for safe to spend (this cycle, and per cycle from the next), goal dates, the
 * debt-free date and net worth in 12 months.
 * @param {Input} input @param {Levers} [levers]
 */
export function whatIf(input, levers = {}) {
  const { settings, entries, today, period, safe, debts = [], goals = [] } = input;
  const plan = planFor(settings, period.startStr);
  const saveBefore = saveFirstAmount(plan);
  const salaryBefore = Number(plan.take_home_pay ?? 0);
  const salaryAfter = levers.salary != null ? Math.max(0, Number(levers.salary)) : salaryBefore;
  const sf = levers.saveFirst;
  const planAfter = {
    ...plan,
    take_home_pay: salaryAfter,
    ...(sf?.amount != null ? { savings_amount: Math.max(0, Number(sf.amount)) } : {}),
    ...(sf?.amount == null && sf?.pct != null
      ? { savings_amount: null, savings_pct: Math.max(0, Number(sf.pct)) }
      : {}),
  };
  // This cycle's save first: the new rule on this cycle's pay (a raise counts from the next).
  const saveNowAfter = saveFirstAmount({ ...planAfter, take_home_pay: salaryBefore });
  const saveAfter = saveFirstAmount(planAfter);

  const cuts = (levers.cut ?? []).map((c) => {
    const usual = usualSpend(c.categoryId, entries, settings, today);
    const pct = Math.min(100, Math.max(0, Number(c.pct)));
    return { categoryId: c.categoryId, usual, pct, freed: Math.round((usual * pct) / 100) };
  });
  const freed = cuts.reduce((s, c) => s + c.freed, 0);
  const extra = Math.max(0, Number(levers.extraDebt ?? 0));
  const oneOff = levers.oneOff && Number(levers.oneOff.amount) > 0 ? levers.oneOff : null;
  const oneOffNow =
    oneOff && oneOff.date >= period.startStr && oneOff.date <= period.endStr ? Number(oneOff.amount) : 0;
  const yearOn = addMonths(today, 12);
  const oneOffYear = oneOff && oneOff.date >= today && oneOff.date <= yearOn ? Number(oneOff.amount) : 0;

  // Goals: the change in what's saved each cycle is shared by unfinished goals in proportion to
  // their pace (evenly when none has one).
  const savedDelta = saveAfter + freed - saveBefore;
  const open = goals.filter((g) => g.remaining > 0);
  const paceSum = open.reduce((s, g) => s + Math.max(0, g.monthlyPace), 0);
  const ref = parseLocalDate(today);
  const goalDates = open.map((g) => {
    const pace = Math.max(0, g.monthlyPace);
    const share = paceSum > 0 ? (savedDelta * pace) / paceSum : savedDelta / open.length;
    const b = simulateGoalCompletion(g.remaining, pace, ref);
    const a = simulateGoalCompletion(g.remaining, Math.max(0, Math.round(pace + share)), ref);
    return {
      id: g.id,
      name: g.name,
      before: b?.completionMonthKey ?? null,
      after: a?.completionMonthKey ?? null,
      monthsSooner: b && a ? b.monthsToGo - a.monthsToGo : null,
    };
  });

  const method = levers.method ?? "avalanche";
  const debtBase = payoffPlan(debts, entries, today, 0, method);
  const debtPlan = payoffPlan(debts, entries, today, extra, method);

  // Net worth in 12 months: grows by what's saved first and the loan principal the EMIs repay.
  const repaid = debts.reduce((s, d) => s + outstanding(d, entries, today) - outstanding(d, entries, yearOn), 0);
  const nw = input.netWorthNow ?? null;
  const nwBefore = nw == null ? null : nw + 12 * saveBefore + repaid;
  // Extra loan payments cut the loans; the saving in interest is left out (small within a year).
  const nwAfter = nwBefore == null ? null : nwBefore + 12 * (savedDelta + extra) - oneOffYear;

  return {
    cuts,
    freed,
    safeThisCycle: pair(safe, safe - oneOffNow - extra - (saveNowAfter - saveBefore)),
    perCycle: {
      saved: pair(saveBefore, saveAfter + freed),
      // What's left of pay for bills and spending.
      spend: pair(salaryBefore - saveBefore, salaryAfter - saveAfter - freed - extra),
    },
    goals: goalDates,
    debtFree: {
      ...pair(debtBase.debtFreeDate, debtPlan.debtFreeDate),
      monthsSooner:
        debtBase.debtFreeDate && debtPlan.debtFreeDate
          ? monthsBetween(debtPlan.debtFreeDate, debtBase.debtFreeDate)
          : null,
      interestSaved: debtBase.interest - debtPlan.interest,
    },
    netWorth12: pair(nwBefore, nwAfter),
  };
}
