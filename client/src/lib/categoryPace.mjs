// Category alerts (v10): a category running well above its usual pace this cycle. Usual = what it
// had by the same day of the cycle: the usual (forecast.mjs) over up to 6 earlier finished cycles.
// Spending counts as in safe to spend: your share, by category part, trips and goal-reserve
// spending left out. Fixed categories never alert. Used by the hourly notification job (synced to
// server/supabase/functions/_shared/budget) and Settings. Amounts are integer minor units.

import { cycleFor, paySchedule, parseLocalDate } from "./periods.mjs";
import { categoryParts } from "./split.mjs";
import { fullCycles, usualInCategory } from "./forecast.mjs";

export const ALERT_FROM_DAY = 5;
export const ALERT_PCTS = /** @type {const} */ ([25, 40, 60]);
const DAY_MS = 86_400_000;

const periodOf = (/** @type {any} */ settings, /** @type {string} */ date) =>
  cycleFor(parseLocalDate(date), paySchedule(settings));
const daysFrom = (/** @type {string} */ a, /** @type {string} */ b) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY_MS);

/**
 * Spending per category between two dates (inclusive).
 * @param {any[]} transactions @param {string} from @param {string} to
 */
function byCategory(transactions, from, to) {
  /** @type {Map<string, number>} */
  const out = new Map();
  for (const t of transactions) {
    if (t.type !== "expense" || t.trip_id || t.from_reserve || t.date < from || t.date > to) continue;
    for (const p of categoryParts(t)) {
      if (!p.category_id || !p.amount) continue;
      out.set(p.category_id, (out.get(p.category_id) ?? 0) + p.amount);
    }
  }
  return out;
}

/**
 * Categories running at least `thresholdPct` above their usual pace and `minAmount` over it, from
 * day 5 of the cycle. Needs at least one earlier finished cycle that started on or after the first
 * logged expense; a category with no usual spending (new, or never used by this day) doesn't alert.
 * @param {{ transactions: any[], categories: Array<{ id: string, name: string, type: string, is_active?: boolean }>,
 *   settings: any, today: string, thresholdPct?: number, minAmount?: number }} input
 * @returns {{ cycleStart: string, day: number, alerts: Array<{ categoryId: string, name: string, spent: number, usual: number, pct: number }> }}
 */
export function categoryAlerts({ transactions, categories, settings, today, thresholdPct = 40, minAmount = 50000 }) {
  const cycle = periodOf(settings, today);
  const day = daysFrom(cycle.startStr, today) + 1;
  const result = { cycleStart: cycle.startStr, day, alerts: /** @type {any[]} */ ([]) };
  if (day < ALERT_FROM_DAY) return result;
  // Usual by the same day: forecast.mjs, over up to 6 finished cycles, patchy ones left out.
  const { cycles } = fullCycles({ entries: transactions, settings, categories, today });
  if (!cycles.length) return result;
  const now = byCategory(transactions, cycle.startStr, today);
  for (const c of categories) {
    if (c.type === "fixed" || c.is_active === false) continue;
    const spent = now.get(c.id) ?? 0;
    const usual = usualInCategory(cycles, c.id, day) ?? 0;
    if (usual <= 0) continue;
    if (spent * 100 >= usual * (100 + thresholdPct) && spent - usual >= minAmount) {
      result.alerts.push({ categoryId: c.id, name: c.name, spent, usual, pct: Math.round((spent / usual - 1) * 100) });
    }
  }
  result.alerts.sort((a, b) => b.pct - a.pct);
  return result;
}
