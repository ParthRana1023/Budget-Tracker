// What the cycle-rollover job does for one user (pure, so it's tested in node): when a cycle has
// just ended, its leftover and how to place it (plans/v4-handoff-plan.md, Step 5).
import { buildCycleModel } from "../_shared/budget/cycleModel.mjs";
import { cycleFor, paySchedule } from "../_shared/budget/periods.mjs";
import {
  cardDebtCarry,
  cycleBefore,
  lastCycleChange,
  leftoverAt,
  liveGoals,
  resolveRule,
  rolloverParts,
} from "../_shared/budget/rollover.mjs";

const at = (/** @type {string} */ date) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
};

/**
 * The next closed cycle after the last recorded rollover. With no prior record, start
 * with the most recent closed cycle so existing accounts don't replay their entire history.
 * @param {any} settings @param {string} today @param {string | null} lastEnd
 * @param {string | null} onboardedDate local date the account started budgeting
 */
export function endedCycle(settings, today, lastEnd = null, onboardedDate = null) {
  const schedule = paySchedule(settings);
  const now = cycleFor(at(today), schedule);
  const latest = cycleBefore(now, settings);
  if (latest.endStr < (onboardedDate ?? "") || (lastEnd && latest.endStr <= lastEnd)) return null;
  let next = latest;
  while (lastEnd) {
    const earlier = cycleBefore(next, settings);
    if (earlier.endStr <= lastEnd || earlier.endStr < (onboardedDate ?? "")) break;
    next = earlier;
  }
  return next;
}

/**
 * The rollover for a cycle that has ended: its leftover (real safe to spend, with what changed in
 * the cycle before it since that one's payday), the rule and its source, the exact parts, and the
 * review's limit changes (a reused rule brings no limits).
 * @param {{ settings: any, period: any,
 *   categories: any[], transactions: any[], recurringItems: any[],
 *   reviews: Array<{ cycle_end: string, rule: any, limits?: any[], allocation_chosen?: boolean }>,
 *   goals: any[], contributions: any[], earlierAtPayday?: any[] | null, trips?: any[], cards?: any[] }} input
 *   transactions: from the cycle before's first day - 6; earlierAtPayday: that cycle's
 *   cycle_rollovers.entries (null when it had no payday), in today's base; trips: include older
 *   trip entries in `transactions` to account for any hold from an earlier rollover
 */
export function planRollover({
  settings,
  period,
  categories,
  transactions,
  recurringItems,
  reviews,
  goals,
  contributions,
  earlierAtPayday = null,
  trips = [],
  cards = [],
}) {
  const change = lastCycleChange({
    settings,
    categories,
    recurringItems,
    period: cycleBefore(period, settings),
    transactions,
    atPayday: earlierAtPayday,
    trips,
  });
  const model = buildCycleModel({
    settings,
    categories,
    transactions,
    recurringItems,
    period,
    today: period.endStr,
    lastCycleChange: change,
    cardDebtCarry: cardDebtCarry({ cards, transactions, period, settings, atPayday: earlierAtPayday }),
    trips,
  });
  const leftover = leftoverAt(model);
  const own = reviews.find((r) => r.cycle_end === period.endStr);
  if (leftover > 0 && (!own || own.allocation_chosen === false))
    return {
      cycleEnd: period.endStr,
      leftover,
      source: "pending",
      carried: 0,
      saved: 0,
      goals: [],
      limits: own?.limits ?? [],
    };
  const last = reviews
    .filter((r) => r.cycle_end < period.endStr)
    .sort((a, b) => (a.cycle_end < b.cycle_end ? 1 : -1))[0];
  const { rule, source } = resolveRule(own, last);
  const parts = rolloverParts(leftover, rule, liveGoals(goals, contributions));
  return { cycleEnd: period.endStr, leftover, source, ...parts, limits: own?.limits ?? [] };
}
