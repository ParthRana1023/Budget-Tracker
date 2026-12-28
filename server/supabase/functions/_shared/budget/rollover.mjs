// End-of-cycle rollover (handoff v4 §8, as agreed in plans/v4-handoff-plan.md): the cycle's
// leftover is placed in full, carry + savings + goals = leftover. The review saves the split as
// basis points; at payday the cycle-rollover job applies it to the real leftover. Shared with that
// job (client/scripts/sync-shared.mjs). Amounts are whole minor units.

import { buildCycleModel } from "./cycleModel.mjs";
import { cycleFor, paySchedule } from "./periods.mjs";
import { addDaysStr } from "./cycle.mjs";
import { cardsSummary } from "./cards.mjs";

/** @typedef {{ carry?: number, savings?: number, goals?: Array<{ goal_id: string, share: number }> }} Rule */
export const CARRY_ALL = /** @type {Rule} */ ({ carry: 10000, savings: 0, goals: [] });
export const REVIEW_DAYS = 1;

/** What's left of a finished cycle to place: its safe to spend, when above 0. @param {{ safe: number }} model */
export const leftoverAt = (model) => Math.max(0, Math.round(model.safe));

/**
 * The split for a cycle: its own review, else the last review's, else carry it all.
 * @param {{ rule: Rule } | null | undefined} review @param {{ rule: Rule } | null | undefined} last
 * @returns {{ rule: Rule, source: "review" | "last" | "default" }}
 */
export const resolveRule = (review, last) =>
  review
    ? { rule: review.rule, source: "review" }
    : last
      ? { rule: last.rule, source: "last" }
      : { rule: CARRY_ALL, source: "default" };

/**
 * Goals that can still take money: no sub-goals, not reached.
 * @param {Array<{ id: string, target_amount: number | string, saved_before?: number | string | null, parent_id?: string | null }>} goals
 * @param {Array<{ goal_id: string, amount: number | string }>} contributions
 */
export function liveGoals(goals, contributions) {
  const held = new Map();
  // Money put in: a reached goal whose money was then used (negative rows) stays reached.
  for (const c of contributions)
    if (Number(c.amount) > 0) held.set(c.goal_id, (held.get(c.goal_id) ?? 0) + Number(c.amount));
  return new Set(
    goals
      .filter((g) => !goals.some((x) => x.parent_id === g.id))
      .filter((g) => Number(g.saved_before ?? 0) + (held.get(g.id) ?? 0) < Number(g.target_amount))
      .map((g) => g.id),
  );
}

/**
 * The leftover in exact parts. A goal that can't take money any more (deleted, split or reached
 * since the review) gives its share to savings, so nothing drops out.
 * @param {number} leftover @param {Rule} rule @param {Set<string>} live goal ids
 * @returns {{ carried: number, saved: number, goals: Array<{ goal_id: string, amount: number }> }}
 */
export function rolloverParts(leftover, rule, live) {
  const goals = (rule.goals ?? []).filter((g) => live.has(g.goal_id) && g.share > 0);
  const dropped = (rule.goals ?? []).reduce((s, g) => s + (goals.includes(g) ? 0 : Number(g.share) || 0), 0);
  // Savings and goals round down; the carry takes the rest, so every paisa is placed (v4.1 C).
  const total = Math.max(0, leftover);
  const weights = [(Number(rule.savings) || 0) + dropped, ...goals.map((g) => Number(g.share))];
  const all = (Number(rule.carry) || 0) + weights.reduce((s, w) => s + w, 0);
  const [saved, ...parts] = weights.map((w) => (all ? Number((BigInt(total) * BigInt(w)) / BigInt(all)) : 0));
  const carried = total - saved - parts.reduce((s, x) => s + x, 0);
  return {
    carried,
    saved,
    goals: goals.map((g, i) => ({ goal_id: g.goal_id, amount: parts[i] })).filter((g) => g.amount > 0),
  };
}

/**
 * What changed in a cycle after its payday (v5 Phase 0b, approach A): its entries now against the
 * entries as they were at payday (cycle_rollovers.entries), built with the same categories, plan
 * and recurring items, so only entry changes count. Negative = more was spent; this comes off the
 * next cycle's safe to spend. No payday yet: 0 (the change simply goes into its leftover).
 * Both entry lists must already be in today's base (baseSwitch.mjs inTodaysBase).
 * @param {{ settings: any, categories: any[], recurringItems: any[],
 *   period: { startStr: string, endStr: string, totalDays: number, daysElapsed: number, daysRemaining: number },
 *   transactions: any[], atPayday: any[] | null | undefined, trips?: any[] }} input period: the earlier
 *   cycle; trips: as in buildCycleModel (holds from earlier rollovers)
 */
export function lastCycleChange({ settings, categories, recurringItems, period, transactions, atPayday, trips = [] }) {
  if (!atPayday) return 0;
  const then = withEarlierTripEntries(atPayday, transactions, period);
  const net = (/** @type {any[]} */ txs) =>
    buildCycleModel({ settings, categories, recurringItems, period, transactions: txs, today: period.endStr, trips })
      .net;
  return net(transactions) - net(then);
}

/**
 * The payday snapshot holds only its cycle's entries; a trip's hold also needs the trip's bookings
 * from before that cycle, which can't have changed since, so they're added from today's entries.
 * @param {any[]} atPayday @param {any[]} transactions @param {{ startStr: string }} period
 */
function withEarlierTripEntries(atPayday, transactions, period) {
  const has = new Set(atPayday.map((t) => t.id));
  return [
    ...atPayday,
    ...transactions.filter((t) => t.trip_id && !has.has(t.id) && (t.counts_from ?? t.date) < period.startStr),
  ];
}

/**
 * The cycle before `period`, on the user's pay-day schedule.
 * @param {{ startStr: string }} period @param {any} settings
 */
export function cycleBefore(period, settings) {
  const [y, m, d] = addDaysStr(period.startStr, -1).split("-").map(Number);
  return cycleFor(new Date(y, m - 1, d, 12), paySchedule(settings));
}

/**
 * Card debt this cycle sets aside. A finalized payday freezes the prior cycle's rows;
 * subsequent edits to them are handled separately by lastCycleChange.
 * @param {{ cards: import("./cards.mjs").Card[], transactions: import("./cards.mjs").Entry[],
 *   period: { startStr: string }, settings: any,
 *   atPayday?: import("./cards.mjs").Entry[] | null }} input
 */
export function cardDebtCarry({ cards, transactions, period, settings, atPayday }) {
  if (!cards.length) return 0;
  const cutoff = atPayday ? cycleBefore(period, settings).startStr : period.startStr;
  const earlier = transactions.filter((t) => t.date < cutoff);
  const history = atPayday ? [...earlier, ...atPayday.filter((t) => t.date < period.startStr)] : earlier;
  return cardsSummary(cards, history, period.startStr).total;
}

/** Fields whose change can move a cycle's money. */
const MONEY_FIELDS = ["type", "amount", "date", "counts_from", "category_id", "split", "from_reserve", "from_goal"];

/**
 * Each change to a cycle after its payday (handoff v5 §3: "Added / Edited / Deleted"), oldest
 * first, with what it did to that cycle's money. The deltas add up to lastCycleChange: each is the
 * change in the cycle's net when that one change is applied on top of the ones before it. Payday's
 * own rows (source 'rollover') can't change, so they never appear. Changes that move no money
 * (a note or payment method) aren't listed.
 * @param {Parameters<typeof lastCycleChange>[0]} input
 * @returns {Array<{ id: string, what: "Added" | "Edited" | "Deleted", before: any | null, after: any | null, delta: number }>}
 */
export function lastCycleChanges({ settings, categories, recurringItems, period, transactions, atPayday, trips = [] }) {
  if (!atPayday) return [];
  atPayday = withEarlierTripEntries(atPayday, transactions, period);
  const net = (/** @type {any[]} */ txs) =>
    buildCycleModel({ settings, categories, recurringItems, period, transactions: txs, today: period.endStr, trips })
      .net;
  const inCycle = (/** @type {any} */ t) => {
    const d = t.counts_from ?? t.date;
    return d >= period.startStr && d <= period.endStr;
  };
  const old = new Map(atPayday.map((t) => [t.id, t]));
  const now = new Map(transactions.map((t) => [t.id, t]));
  const same = (/** @type {any} */ a, /** @type {any} */ b) =>
    MONEY_FIELDS.every((k) => JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null)) &&
    Number(a.amount) === Number(b.amount);
  /** @type {Array<{ id: string, what: "Added" | "Edited" | "Deleted", before: any, after: any, at: string }>} */
  const steps = [];
  for (const [id, b] of old) {
    const a = now.get(id);
    if (!a) {
      if (inCycle(b)) steps.push({ id, what: "Deleted", before: b, after: null, at: "" });
    } else if (!same(a, b) && (inCycle(a) || inCycle(b)))
      steps.push({ id, what: "Edited", before: b, after: a, at: String(a.updated_at ?? a.created_at ?? "") });
  }
  for (const [id, a] of now)
    if (!old.has(id) && inCycle(a))
      steps.push({ id, what: "Added", before: null, after: a, at: String(a.created_at ?? "") });
  steps.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));

  const state = new Map(old);
  let prev = net([...state.values()]);
  return steps
    .map((s) => {
      if (s.after) state.set(s.id, s.after);
      else state.delete(s.id);
      const cur = net([...state.values()]);
      const delta = cur - prev;
      prev = cur;
      return { id: s.id, what: s.what, before: s.before, after: s.after, delta };
    })
    .filter((c) => c.delta !== 0);
}
