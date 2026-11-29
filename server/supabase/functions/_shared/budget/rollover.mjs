// End-of-cycle rollover (handoff v4 §8, as agreed in plans/v4-handoff-plan.md): the cycle's
// leftover is placed in full, carry + savings + goals = leftover. The review saves the split as
// basis points; at payday the cycle-rollover job applies it to the real leftover. Shared with that
// job (client/scripts/sync-shared.mjs). Amounts are whole minor units.

/** @typedef {{ carry?: number, savings?: number, goals?: Array<{ goal_id: string, share: number }> }} Rule */
export const CARRY_ALL = /** @type {Rule} */ ({ carry: 10000, savings: 0, goals: [] });
export const REVIEW_DAYS = 5;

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
  for (const c of contributions) held.set(c.goal_id, (held.get(c.goal_id) ?? 0) + Number(c.amount));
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
 * Spend by payday at this cycle's pace so far. @param {number} spent
 * @param {{ daysElapsed: number, totalDays: number }} period
 */
export const projectedSpend = (spent, period) =>
  Math.round((spent / Math.max(1, period.daysElapsed)) * period.totalDays);

/**
 * A limit suggestion for next cycle (handoff v4 §8), or null. Raise when the projection is over:
 * projected × 1.05. Lower only with some spend, 10+ days in and the projection under 60% of the
 * limit: max(projected × 1.15, limit × 0.7). Rounded up to `step` (₹500 in minor units).
 * @param {number} limit @param {number} spent @param {{ daysElapsed: number, totalDays: number }} period
 * @param {number} step
 */
export function suggestLimit(limit, spent, period, step) {
  if (!(limit > 0)) return null;
  const p = projectedSpend(spent, period);
  const up = (/** @type {number} */ x) => Math.ceil(x / step) * step;
  let to = null;
  if (p > limit) to = up(p * 1.05);
  else if (spent > 0 && period.daysElapsed >= 10 && p < limit * 0.6) to = up(Math.max(p * 1.15, limit * 0.7));
  return to !== null && to !== limit ? to : null;
}
