import { addDaysStr, EARLY_INCOME_DAYS } from "./cycle.mjs";
import { planFor } from "./plan.mjs";

/**
 * No reminder for an account without planned salary or an active salary schedule.
 * @param {Parameters<typeof planFor>[0]} settings
 * @param {string} cycleStart
 * @param {{ type: string, income_type?: string | null, active: boolean, starts_on?: string | null }[]} recurringItems
 */
export function expectsSalary(settings, cycleStart, recurringItems) {
  return (
    Number(planFor(settings, cycleStart).take_home_pay) > 0 ||
    recurringItems.some(
      (item) =>
        item.active &&
        item.type === "income" &&
        item.income_type === "salary" &&
        (!item.starts_on || item.starts_on <= cycleStart),
    )
  );
}

/**
 * Find an actual salary from payday or the preceding early-pay window. An explicit
 * counts_from date takes precedence when the user assigned the entry to a cycle.
 * @param {{ type: string, date: string, counts_from?: string | null,
 *   income?: { type: string } | { type: string }[] | null }[]} entries
 * @param {string} cycleStart
 */
export function salaryAlreadyRecorded(entries, cycleStart) {
  const earliest = addDaysStr(cycleStart, -EARLY_INCOME_DAYS);
  return entries.some((entry) => {
    if (entry.type !== "income" || entry.date > cycleStart) return false;
    const income = Array.isArray(entry.income) ? entry.income[0] : entry.income;
    if (income?.type !== "salary") return false;
    return entry.counts_from ? entry.counts_from === cycleStart : entry.date >= earliest;
  });
}

/**
 * A check is due after a week. Its snooze ends on the selected calendar day.
 * @param {string | null | undefined} lastCheck
 * @param {string} today
 * @param {string | null} [snoozedUntil]
 */
export function weeklyCheckDue(lastCheck, today, snoozedUntil = null) {
  return !!lastCheck && lastCheck <= addDaysStr(today, -7) && (!snoozedUntil || snoozedUntil <= today);
}

// Budget warnings for the dashboard Notices card (design handoff): one per flexible
// category at 80% or more of its limit, or over it. Each can be dismissed on its own;
// the key includes the level, so crossing from 80% to over shows the warning again.

/**
 * @param {{
 *   flex: Array<{ id: string, name: string, monthly_limit: number }>,
 *   spentByCat: Map<string, number>,
 *   dismissed?: Iterable<string>  keys from earlier dismissals
 * }} input
 * @returns {Array<{ key: string, categoryId: string, name: string, level: "80" | "over", pct: number, spent: number, limit: number }>}
 */
export function budgetWarnings({ flex, spentByCat, dismissed = [] }) {
  const off = new Set(dismissed);
  const out = [];
  for (const c of flex) {
    const limit = Number(c.monthly_limit);
    if (!(limit > 0)) continue;
    const spent = spentByCat.get(c.id) ?? 0,
      ratio = spent / limit;
    const level = ratio >= 1 ? "over" : ratio >= 0.8 ? "80" : null;
    const key = `${c.id}:${level}`;
    if (!level || off.has(key)) continue;
    out.push({ key, categoryId: c.id, name: c.name, level, pct: Math.round(ratio * 100), spent, limit });
  }
  return out;
}
