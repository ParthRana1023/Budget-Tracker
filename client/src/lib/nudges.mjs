// Smart nudges (plans/v12-handoff-plan.md D4): what the hourly job pushes on top of bill,
// card, category and recap reminders. Each returns what's due now; the job claims each one once in
// notification_log, so a nudge never repeats. Amounts are integer minor units, dates 'YYYY-MM-DD'.
// Synced to server/supabase/functions/_shared/budget (scripts/sync-shared.mjs).

import { paceHistory } from "./categoryPace.mjs";
import { addDaysStr } from "./cycle.mjs";
import { outstanding, payoff } from "./debts.mjs";

/** Overall pace steps: a nudge at 25% above usual, another at 50%. */
export const PACE_STEPS = /** @type {const} */ ([25, 50]);
/** A recurring bill logged this much above its amount is a price rise: 5% and 10.00. */
export const PRICE_UP_PCT = 5;
export const PRICE_UP_MIN = 1000;
/** How far back a logged bill still counts as new for the price nudge. */
const PRICE_DAYS = 7;
/** Loan milestones, % paid. */
export const DEBT_STEPS = /** @type {const} */ ([25, 50, 75]);
/** A milestone only nudges if it was reached within this many days (not for a loan added late). */
const DEBT_WINDOW = 31;

/**
 * Everyday (flexible) spending this cycle against its usual by the same day, as category alerts
 * work it out (categoryPace.mjs paceHistory). Fixed categories are left out; uncategorised
 * spending isn't in paceHistory either. Null below 25% above usual or under `minAmount` over it.
 * @param {{ transactions: any[], categories: Array<{ id: string, type: string }>, settings: any, today: string, minAmount?: number }} input
 * @returns {{ cycleStart: string, day: number, spent: number, usual: number, pct: number, step: number } | null}
 */
export function overallPace({ transactions, categories, settings, today, minAmount = 50000 }) {
  const h = paceHistory(transactions, settings, today);
  if (!h) return null;
  const fixed = new Set(categories.filter((c) => c.type === "fixed").map((c) => c.id));
  const flex = (/** @type {Map<string, number>} */ m) => [...m].reduce((s, [id, v]) => s + (fixed.has(id) ? 0 : v), 0);
  const spent = flex(h.now);
  const usual = Math.round(h.earlier.reduce((s, m) => s + flex(m), 0) / h.earlier.length);
  if (usual <= 0 || spent - usual < minAmount) return null;
  const pct = Math.round((spent / usual - 1) * 100);
  const step = [...PACE_STEPS].reverse().find((p) => pct >= p);
  return step ? { cycleStart: h.cycleStart, day: h.day, spent, usual, pct, step } : null;
}

/**
 * Recurring bills logged in the last week above the bill's amount. A recorded bill carries
 * external_id 'recurring:<item id>:<YYYY-MM>' (recurringStatus.mjs). Loan payments are left out:
 * more than the EMI is a prepayment, not a price rise.
 * @param {{ transactions: any[], recurringItems: Array<{ id: string, name: string, type: string, amount: number }>, today: string }} input
 * @returns {Array<{ itemId: string, name: string, was: number, now: number, pct: number }>}
 */
export function priceUps({ transactions, recurringItems, today }) {
  const items = new Map(recurringItems.filter((r) => r.type === "expense").map((r) => [r.id, r]));
  const from = addDaysStr(today, -PRICE_DAYS);
  /** @type {Map<string, { itemId: string, name: string, was: number, now: number, pct: number }>} */
  const out = new Map();
  for (const t of transactions) {
    if (t.type !== "expense" || t.debt_id || t.date < from || t.date > today) continue;
    const m = /^recurring:([^:]+):/.exec(t.external_id ?? "");
    const r = m && items.get(m[1]);
    if (!r) continue;
    const was = Number(r.amount),
      now = Number(t.amount);
    if (was > 0 && now * 100 >= was * (100 + PRICE_UP_PCT) && now - was >= PRICE_UP_MIN)
      out.set(r.id, { itemId: r.id, name: r.name, was, now, pct: Math.round((now / was - 1) * 100) });
  }
  return [...out.values()];
}

/** The highest milestone a loan had reached on `date`, 0 for none. */
function stepOn(/** @type {import("./debts.mjs").Debt} */ d, /** @type {any[]} */ entries, /** @type {string} */ date) {
  if (date < d.start_date) return 0;
  const pct = (1 - outstanding(d, entries, date) / Number(d.principal)) * 100;
  return [...DEBT_STEPS].reverse().find((s) => pct >= s) ?? 0;
}

/**
 * Loan milestones reached lately: paid off (in the last month), one EMI left, or 25/50/75% paid
 * (crossed in the last month, so adding an old loan doesn't nudge). Key: 'done', 'last' or 'p50'.
 * @param {import("./debts.mjs").Debt[]} debts @param {any[]} entries @param {string} today
 * @returns {Array<{ debtId: string, name: string, key: string, paidPct: number, left: number, endDate: string | null, nextDue: string | null }>}
 */
export function debtMilestones(debts, entries, today) {
  const since = addDaysStr(today, -DEBT_WINDOW);
  const out = [];
  for (const d of debts) {
    if (today < d.start_date) continue;
    const p = payoff(d, entries, today);
    const base = {
      debtId: d.id,
      name: d.name,
      paidPct: p.paidPct,
      left: p.left,
      endDate: p.endDate,
      nextDue: p.nextDue,
    };
    if (p.left === 0) {
      if (p.endDate && p.endDate >= since) out.push({ ...base, key: "done" });
    } else if (p.monthsLeft === 1) out.push({ ...base, key: "last" });
    else {
      const now = stepOn(d, entries, today);
      if (now > stepOn(d, entries, since)) out.push({ ...base, key: `p${now}` });
    }
  }
  return out;
}

/** The net worth nudge goes out on the 1st to 3rd of the month (a missed run catches up). */
export const netWorthDue = (/** @type {string} */ today) => today.slice(8) <= "03";
