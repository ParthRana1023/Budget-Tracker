// Category alerts (v10): a category running well above its usual pace this cycle. Usual = what it
// had by the same day of the cycle: the usual (forecast.mjs) over up to 6 earlier finished cycles.
// Spending counts as in safe to spend: your share, by category part, trips and goal-reserve
// spending left out. Fixed categories never alert. Used by the hourly notification job (synced to
// server/supabase/functions/_shared/budget) and Settings. Amounts are integer minor units.

import { cycleFor, paySchedule, parseLocalDate } from "./periods.mjs";
import { effectiveDate } from "./cycle.mjs";
import { categoryParts } from "./split.mjs";
import { fullCycles, MIN_CYCLES, quantile, usual } from "./forecast.mjs";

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
    const date = effectiveDate(t);
    if (t.type !== "expense" || t.trip_id || t.from_reserve || date < from || date > to || t.date > to) continue;
    for (const p of categoryParts(t)) {
      if (!p.category_id || !p.amount) continue;
      out.set(p.category_id, (out.get(p.category_id) ?? 0) + p.amount);
    }
  }
  return out;
}

/**
 * Categories running at least `thresholdPct` above their usual pace and `minAmount` over it, from
 * day 5 of the cycle. Needs at least three regularly logged cycles and spending in the category
 * by this point in at least half of them. Ordinary variation in timing should not trigger an alert.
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
  const { cycles: history } = fullCycles({ entries: transactions, settings, categories, today });
  const cycles = history.filter((sample) => !sample.patchy);
  if (cycles.length < MIN_CYCLES) return result;
  const now = byCategory(transactions, cycle.startStr, today);
  for (const c of categories) {
    if (c.type === "fixed" || c.is_active === false) continue;
    const spent = now.get(c.id) ?? 0;
    const samples = cycles.map((sample) =>
      sample.catDaily.slice(0, day).reduce((sum, totals) => sum + (totals.get(c.id) ?? 0), 0),
    );
    if (samples.filter((amount) => amount > 0).length < Math.ceil(cycles.length / 2)) continue;
    const baseline = usual(samples) ?? 0;
    if (
      baseline > 0 &&
      spent > quantile(samples, 0.8) &&
      spent * 100 >= baseline * (100 + thresholdPct) &&
      spent - baseline >= minAmount
    ) {
      result.alerts.push({
        categoryId: c.id,
        name: c.name,
        spent,
        usual: baseline,
        pct: Math.round((spent / baseline - 1) * 100),
      });
    }
  }
  result.alerts.sort((a, b) => b.pct - a.pct);
  return result;
}
