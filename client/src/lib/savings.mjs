// Savings you have, built from the entries (v5 D1): what each cycle set aside since logging began,
// less what was moved into goals and what is in investments. Only the free part can be invested.
// Amounts are paise; dates 'YYYY-MM-DD'.

import { cycleFor } from "./periods.mjs";
import { addDaysStr, effectiveDate } from "./cycle.mjs";
import { buildCycleModel } from "./cycleModel.mjs";
import { bankMoves } from "./investments.mjs";

/**
 * @param {{
 *   settings: any,
 *   transactions: import("./cycleModel.mjs").Tx[],
 *   contributions: Array<{ amount: number, transaction_id?: string | null }>,
 *   investments: import("./investments.mjs").Investment[],
 *   schedule: import("./periods.mjs").PayDayEntry[],
 *   today: string,
 *   investedFrom?: string,
 * }} input investedFrom: investments started before it (and before logging began) were already
 *   invested and take nothing from these savings (v5 Phase 4: before last cycle).
 * @returns {{ since: string, from: string, saved: number, toGoals: number, invested: number, moved: number, free: number }}
 *   since: the first day counted (the first logged cycle's start, or this cycle's); from: the
 *   day investment money starts counting.
 */
export function savingsPool({ settings, transactions, contributions, investments, schedule, today, investedFrom }) {
  const at = (/** @type {string} */ s) => {
    const [y, m, d] = s.split("-").map(Number);
    return cycleFor(new Date(y, m - 1, d, 12), schedule);
  };
  const first = transactions.reduce((min, t) => (effectiveDate(t) < min ? effectiveDate(t) : min), today);
  let saved = 0,
    since = today;
  for (let ref = today; ref >= first;) {
    const period = at(ref);
    const m = buildCycleModel({ settings, categories: [], transactions, recurringItems: [], period, today });
    // A cycle can only set aside what came in.
    saved += Math.max(0, Math.min(m.savedTotal, m.income + m.carryIn));
    since = period.startStr;
    ref = addDaysStr(period.startStr, -1);
  }
  // Money put into goals came out of savings (earlier savings or this cycle's); money used from a
  // goal left the goal, not the free part, so only positive rows count. A trip's goal emptied at
  // its end (v6 D17) gave its leftover back: those rows count too, so goal → goal nets to 0.
  const ends = new Set(transactions.filter((t) => t.source === "trip_leftover").map((t) => t.id));
  const toGoals = contributions.reduce(
    (s, c) => s + (Number(c.amount) > 0 || ends.has(c.transaction_id ?? "") ? Number(c.amount) : 0),
    0,
  );
  const from = investedFrom && investedFrom > since ? investedFrom : since;
  const invested = 0 - bankMoves(investments, from, today);
  // Savings moved into a cycle's safe to spend (money_move) left the pool too.
  const moved = transactions.reduce((s, t) => s + (t.type === "money_move" && !t.dest ? Number(t.amount) : 0), 0);
  return { since, from, saved, toGoals, invested, moved, free: saved - toGoals - invested - moved };
}

/**
 * What adding (or changing) an investment takes from savings today. Started before `from`: none.
 * @param {import("./investments.mjs").Investment} draft
 * @param {import("./investments.mjs").Investment | null} before the saved version, when editing
 * @param {string} from @param {string} today
 */
export const investNeeds = (draft, before, from, today) =>
  0 - bankMoves([draft], from, today) + (before ? bankMoves([before], from, today) : 0);
