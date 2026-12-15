// Smart nudges (plans/v12-handoff-plan.md D4, design handoff v12 Push States 3l): what the hourly
// job pushes on top of bill, card, category and recap reminders. Each returns what's due now; the
// job claims each one in notification_log, so a nudge never repeats. Amounts are integer minor
// units, dates 'YYYY-MM-DD'. Synced to server/supabase/functions/_shared/budget (scripts/sync-shared.mjs).

import { addDaysStr } from "./cycle.mjs";
import { payoff, payoffPlan } from "./debts.mjs";

/** Spending pace: flexible spend this far ahead of an even pace through the flexible budget… */
export const PACE_AHEAD_PCT = 15;
/** …and at least this much over (₹1,000). */
export const PACE_MIN = 100000;
/** Not in a cycle's last days: payday is too close to change much. */
const PACE_QUIET_DAYS = 3;
/** A recurring bill logged this much above the last time is a price rise: 5% and ₹50. */
export const PRICE_UP_PCT = 5;
export const PRICE_UP_MIN = 5000;
/** How far back a logged bill or EMI still counts as new. */
const RECENT_DAYS = 7;

/**
 * Flexible spending this cycle against an even pace through the flexible budget, from the cycle
 * model (cycleModel.mjs: paceDiff = even pace by today − flexible spent). Null when not ahead
 * enough, or in the cycle's last 3 days.
 * @param {{ flexSpent: number, paceDiff: number, safe: number }} model
 * @param {{ daysRemaining: number }} period
 * @returns {{ over: number, pct: number, daysLeft: number, safe: number } | null}
 */
export function overallPace(model, period) {
  if (period.daysRemaining <= PACE_QUIET_DAYS) return null;
  const over = -model.paceDiff;
  const expected = model.flexSpent + model.paceDiff;
  if (expected <= 0 || over < PACE_MIN || over * 100 < expected * PACE_AHEAD_PCT) return null;
  return {
    over,
    pct: Math.round((over / expected) * 100),
    daysLeft: period.daysRemaining,
    safe: Math.max(0, model.safe),
  };
}

/**
 * Recurring bills logged in the last week above the time before. A recorded bill carries
 * external_id 'recurring:<item id>:<YYYY-MM>' (recurringStatus.mjs). Loan EMIs are left out: more
 * than the EMI is a prepayment, not a price rise.
 * @param {{ transactions: any[], recurringItems: Array<{ id: string, name: string, type: string }>, today: string }} input
 * @returns {Array<{ itemId: string, name: string, was: number, now: number, date: string }>}
 */
export function priceUps({ transactions, recurringItems, today }) {
  const items = new Map(recurringItems.filter((r) => r.type === "expense").map((r) => [r.id, r]));
  /** @type {Map<string, any[]>} */
  const byItem = new Map();
  for (const t of transactions) {
    if (t.type !== "expense" || t.debt_id || t.date > today) continue;
    const m = /^recurring:([^:]+):/.exec(t.external_id ?? "");
    if (!m || !items.has(m[1])) continue;
    byItem.set(m[1], [...(byItem.get(m[1]) ?? []), t]);
  }
  const from = addDaysStr(today, -RECENT_DAYS);
  const out = [];
  for (const [id, list] of byItem) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    const last = list.at(-1),
      prev = list.at(-2);
    if (!prev || last.date < from) continue;
    const was = Number(prev.amount),
      now = Number(last.amount);
    if (was > 0 && now * 100 >= was * (100 + PRICE_UP_PCT) && now - was >= PRICE_UP_MIN)
      out.push({ itemId: id, name: /** @type {any} */ (items.get(id)).name, was, now, date: last.date });
  }
  return out;
}

/**
 * Loan milestones crossed by an EMI logged in the last week: half paid, 3 EMIs left, paid off (the
 * highest one only). A loan added with its past EMIs doesn't nudge. debtFree is the date with the
 * saved payoff plan.
 * @param {import("./debts.mjs").Debt[]} debts @param {import("./debts.mjs").Payment[]} payments
 * @param {string} today @param {{ extra?: number, method?: "snowball" | "avalanche" }} [plan]
 * @returns {Array<{ debtId: string, name: string, key: "half" | "three" | "done", left: number, emi: number,
 *   endDate: string | null, debtFree: string | null }>}
 */
export function debtMilestones(debts, payments, today, plan = {}) {
  const from = addDaysStr(today, -RECENT_DAYS);
  const older = payments.filter((p) => (p.created_at?.slice(0, 10) ?? p.date) < from);
  const debtFree = payoffPlan(debts, payments, today, plan.extra ?? 0, plan.method ?? "avalanche").debtFreeDate;
  const out = [];
  for (const d of debts) {
    if (today < d.start_date || d.closed_on) continue;
    const now = payoff(d, payments, today),
      then = payoff(d, older, today);
    if (now.logged === then.logged) continue;
    const half = (/** @type {typeof now} */ p) => p.left * 2 <= Number(d.principal);
    const three = (/** @type {typeof now} */ p) => p.monthsLeft != null && p.monthsLeft <= 3;
    /** @type {"half" | "three" | "done" | null} */
    const key =
      now.done && !then.done
        ? "done"
        : !now.done && three(now) && !three(then)
          ? "three"
          : half(now) && !half(then)
            ? "half"
            : null;
    if (key)
      out.push({ debtId: d.id, name: d.name, key, left: now.left, emi: now.emi, endDate: now.endDate, debtFree });
  }
  return out;
}

/** The net worth nudge goes out on the 1st (to 3rd, so a missed run catches up). */
export const netWorthDue = (/** @type {string} */ today) => today.slice(8) <= "03";
