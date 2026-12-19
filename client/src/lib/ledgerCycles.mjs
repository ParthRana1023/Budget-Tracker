// The ledger's whole history in pay-day cycles (v5, plans/v5-handoff-plan.md): every entry ever
// logged, newest cycle first, each with its own totals and whether it can still be changed.
// An entry belongs to the cycle it counts in (effectiveDate: early pay and last cycle's carry
// count from the next cycle's first day), the same as the Dashboard's money model.
import { addDaysStr, effectiveDate, shortDate } from "./cycle.mjs";
import { cycleFor } from "./periods.mjs";

/**
 * Whether an entry can no longer be added, changed or deleted: it counts on or before
 * `lockedThrough` (locked_through(), the day before last cycle). Mirrors guard_locked_entries.
 * @param {{ date: string, counts_from?: string | null }} t @param {string | null | undefined} lockedThrough
 */
export const isLocked = (t, lockedThrough) => !!lockedThrough && effectiveDate(t) <= lockedThrough;

/**
 * "1 Nov – 30 Nov", with the year when it isn't `year`.
 * @param {{ startStr: string, endStr: string }} c @param {string} year 'YYYY'
 */
export function cycleRange(c, year) {
  const y = c.endStr.slice(0, 4);
  return `${shortDate(c.startStr)} – ${shortDate(c.endStr)}${y === year ? "" : ` ${y}`}`;
}

/**
 * @template {{ id: string, type: string, amount: number | string, date: string, counts_from?: string | null }} T
 * @param {{ transactions: T[], schedule: import("./periods.mjs").PayDayEntry[], today: string,
 *   lockedThrough?: string | null }} input transactions: in today's base (inTodaysBase)
 * @returns {Array<{ key: string, startStr: string, endStr: string, label: string,
 *   when: "current" | "last" | "older", locked: boolean, entries: T[],
 *   count: number, spent: number, income: number }>} newest first; entries newest first;
 *   cycles with no entries are left out
 */
export function ledgerCycles({ transactions, schedule, today, lockedThrough = null }) {
  const at = (/** @type {string} */ d) => {
    const [y, m, day] = d.split("-").map(Number);
    return cycleFor(new Date(y, m - 1, day, 12), schedule);
  };
  const current = at(today);
  const last = at(addDaysStr(current.startStr, -1)).startStr;
  // One cycleFor per distinct day, not per entry.
  const byDay = new Map();
  const groups = new Map();
  for (const t of transactions) {
    const d = effectiveDate(t);
    if (!byDay.has(d)) byDay.set(d, at(d));
    const c = byDay.get(d);
    if (!groups.has(c.startStr)) groups.set(c.startStr, { c, entries: /** @type {T[]} */ ([]) });
    groups.get(c.startStr).entries.push(t);
  }
  const year = today.slice(0, 4);
  return [...groups.values()]
    .sort((a, b) => (a.c.startStr < b.c.startStr ? 1 : -1))
    .map(({ c, entries }) => {
      entries.sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1));
      const sum = (/** @type {string} */ type) =>
        entries.filter((t) => t.type === type).reduce((s, t) => s + Number(t.paid_by ? t.my_share : t.amount), 0);
      const when = c.startStr === current.startStr ? "current" : c.startStr === last ? "last" : "older";
      return {
        key: c.startStr,
        startStr: c.startStr,
        endStr: c.endStr,
        label: cycleRange(c, year),
        when: /** @type {"current" | "last" | "older"} */ (when),
        locked: !!lockedThrough && c.endStr <= lockedThrough,
        entries,
        count: entries.length,
        spent: sum("expense"),
        income: sum("income"),
      };
    });
}
