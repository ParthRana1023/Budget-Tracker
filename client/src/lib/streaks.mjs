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
 * @returns {{ current: number, best: number, thisCycle: number, thisWeek: number, days: string[] }}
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
  const out = { current: 0, best: 0, thisCycle: 0, thisWeek: 0, days: /** @type {string[]} */ ([]) };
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
  return out;
}
