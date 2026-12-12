// No-spend days and streaks (v10). A no-spend day has no flexible spending: the same rule as the
// week chart (flexAmount: your share, flexible parts, no trips, goal spending or card bill
// payments), and recurring bills never break one. Days count from the first logged expense
// (before that nothing was being tracked), and today only once it's over.
// Dates are 'YYYY-MM-DD' (local).

import { addDaysStr } from "./cycle.mjs";
import { parseLocalDate } from "./periods.mjs";
import { flexAmount } from "./weekSpend.mjs";

/** The first day of the week holding `date`: week_start 1 = Monday, 0 = Sunday. */
export const weekStartOf = (/** @type {string} */ date, /** @type {0 | 1} */ weekStart = 1) =>
  addDaysStr(date, -((parseLocalDate(date).getDay() - weekStart + 7) % 7));

const isRecurring = (/** @type {{ external_id?: string | null }} */ t) => !!t.external_id?.startsWith("recurring:");

/**
 * @param {{ transactions: Array<any>, categories: Array<{ id: string, type: string }>, today: string,
 *   cycleStart: string, weekStart: string }} input weekStart: the first day of this week (Settings' week start)
 * @returns {{ current: number, best: number, bestThisCycle: number, thisCycle: number, thisWeek: number, days: string[] }}
 *   best: the longest run ever; bestThisCycle: the longest run counting this cycle's days only;
 *   days: every no-spend day from the first logged expense up to yesterday, oldest first
 */
export function noSpendStreaks({ transactions, categories, today, cycleStart, weekStart }) {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const spent = new Set();
  let first = null;
  for (const t of transactions) {
    if (t.type !== "expense") continue;
    if (!first || t.date < first) first = t.date;
    if (!isRecurring(t) && flexAmount(t, byId) > 0) spent.add(t.date);
  }
  const out = {
    current: 0,
    best: 0,
    bestThisCycle: 0,
    thisCycle: 0,
    thisWeek: 0,
    days: /** @type {string[]} */ ([]),
  };
  if (!first) return out;

  let run = 0;
  for (let d = first; d < today; d = addDaysStr(d, 1)) {
    if (spent.has(d)) {
      run = 0;
      continue;
    }
    out.days.push(d);
    run++;
    if (run > out.best) out.best = run;
    if (d >= cycleStart) out.thisCycle++;
    if (d >= weekStart) out.thisWeek++;
  }
  out.current = run;
  out.bestThisCycle = streakIn(out.days, cycleStart, addDaysStr(today, -1)).best;
  return out;
}

/**
 * No-spend days between two dates (inclusive): how many, the longest run inside them (with its first
 * and last day; the earliest if two tie), and the run that reaches `end` (0 when `end` wasn't one).
 * @param {string[]} days sorted, as noSpendStreaks().days @param {string} start @param {string} end
 */
export function streakIn(days, start, end) {
  const inside = days.filter((d) => d >= start && d <= end);
  let best = 0,
    run = 0,
    /** @type {string | null} */ bestFrom = null,
    /** @type {string | null} */ bestTo = null;
  for (let i = 0; i < inside.length; i++) {
    run = i > 0 && addDaysStr(inside[i - 1], 1) === inside[i] ? run + 1 : 1;
    if (run > best) {
      best = run;
      bestFrom = inside[i - run + 1];
      bestTo = inside[i];
    }
  }
  const last = inside[inside.length - 1];
  return { count: inside.length, best, current: last === end ? run : 0, bestFrom, bestTo };
}
