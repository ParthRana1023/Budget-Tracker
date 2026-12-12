// Category alerts (v10): a category running well above its usual pace this cycle. Usual = what it
// had by the same day of the cycle, averaged over up to 3 earlier cycles that were fully logged.
// Spending counts as in safe to spend: your share, by category part, trips and goal-reserve
// spending left out. Fixed categories never alert. Used by the hourly notification job (synced to
// server/supabase/functions/_shared/budget) and Settings. Amounts are integer minor units.

import { addDaysStr } from "./cycle.mjs";
import { cycleFor, paySchedule, parseLocalDate } from "./periods.mjs";
import { categoryParts } from "./split.mjs";

export const ALERT_FROM_DAY = 5;
export const ALERT_PCTS = /** @type {const} */ ([25, 40, 60]);
const HISTORY = 3;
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
 * day 5 of the cycle. Needs at least one earlier cycle that started on or after the first logged
 * expense; a category with no usual spending (new, or never used by this day) doesn't alert.
 * @param {{ transactions: any[], categories: Array<{ id: string, name: string, type: string, is_active?: boolean }>,
 *   settings: any, today: string, thresholdPct?: number, minAmount?: number }} input
 * @returns {{ cycleStart: string, day: number, alerts: Array<{ categoryId: string, name: string, spent: number, usual: number, pct: number }> }}
 */
export function categoryAlerts({ transactions, categories, settings, today, thresholdPct = 40, minAmount = 50000 }) {
  const cycle = periodOf(settings, today);
  const day = daysFrom(cycle.startStr, today) + 1;
  const result = { cycleStart: cycle.startStr, day, alerts: /** @type {any[]} */ ([]) };
  if (day < ALERT_FROM_DAY) return result;

  const first = transactions.reduce((m, t) => (t.type === "expense" && t.date < m ? t.date : m), "9999-12-31");
  /** @type {Map<string, number>[]} */
  const earlier = [];
  for (let p = periodOf(settings, addDaysStr(cycle.startStr, -1)); earlier.length < HISTORY;) {
    if (p.startStr < first) break;
    // The same day of that cycle, or its last day if it was shorter.
    const upTo = addDaysStr(p.startStr, day - 1);
    earlier.push(byCategory(transactions, p.startStr, upTo < p.endStr ? upTo : p.endStr));
    p = periodOf(settings, addDaysStr(p.startStr, -1));
  }
  if (!earlier.length) return result;

  const now = byCategory(transactions, cycle.startStr, today);
  for (const c of categories) {
    if (c.type === "fixed" || c.is_active === false) continue;
    const spent = now.get(c.id) ?? 0;
    const usual = Math.round(earlier.reduce((s, m) => s + (m.get(c.id) ?? 0), 0) / earlier.length);
    if (usual <= 0) continue;
    if (spent * 100 >= usual * (100 + thresholdPct) && spent - usual >= minAmount) {
      result.alerts.push({ categoryId: c.id, name: c.name, spent, usual, pct: Math.round((spent / usual - 1) * 100) });
    }
  }
  result.alerts.sort((a, b) => b.pct - a.pct);
  return result;
}
