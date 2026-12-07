// Split expenses (handoff v4 §7): one expense spread over 2-5 categories. transactions.split holds
// [{ category_id, amount }] in base minor units; category_id keeps the first part. Every spend
// total sums each part into its own category through categoryParts. Shared with the push job.

/**
 * @typedef {{ amount: number | string, category_id?: string | null,
 *   split?: Array<{ category_id: string, amount: number | string }> | null,
 *   shares?: Record<string, number> | null, from_goal?: string | null, goal_cover?: number | string | null,
 *   paid_by?: string | null, my_share?: number | string | null }} Spend
 */

/**
 * The part of an expense that isn't yours: what others owe you (v6 D7: shares { name: amount }), or,
 * when someone else paid (v7 paid_by), everything but my_share.
 */
export const othersOwe = (/** @type {Spend} */ t) =>
  t.paid_by
    ? Number(t.amount) - Number(t.my_share ?? 0)
    : Object.values(t.shares ?? {}).reduce((s, v) => s + Number(v), 0);

/**
 * What of an expense is your spending from this cycle: your share (v6 D7), less what a goal paid
 * (all of it for use-a-goal, goal_cover for a trip, v6 D8).
 * @param {Spend} t
 */
export const counted = (t) =>
  Math.max(0, Number(t.amount) - othersOwe(t) - (t.from_goal ? Number(t.goal_cover ?? t.amount) : 0));

/**
 * The category parts of an entry that count: its split (or the whole amount in its one category),
 * scaled down to what counts (counted).
 * @param {Spend} t
 * @returns {Array<{ category_id: string | null, amount: number }>}
 */
export function categoryParts(t) {
  const parts =
    Array.isArray(t.split) && t.split.length
      ? t.split.map((p) => ({ category_id: p.category_id, amount: Number(p.amount) }))
      : [{ category_id: t.category_id ?? null, amount: Number(t.amount) }];
  const c = counted(t);
  return c === Number(t.amount) ? parts : rescaleSplit(parts, c);
}

/**
 * A split at a new total, as the database does it: each part in proportion (rounded down), and
 * the last part absorbs the rounding. BigInt, so large amounts can't lose precision.
 * @template {{ amount: number | string }} P
 * @param {P[]} split @param {number} amount
 * @returns {P[]}
 */
export function rescaleSplit(split, amount) {
  const old = split.reduce((s, p) => s + BigInt(p.amount), 0n),
    to = BigInt(amount);
  let used = 0n;
  return split.map((p, i) => {
    const a = i === split.length - 1 ? to - used : old ? (BigInt(p.amount) * to) / old : 0n;
    used += a;
    return { ...p, amount: Number(a) };
  });
}

/**
 * What's wrong with a split of `total`, or null. Rows the user typed: category id ("" = none) and amount.
 * @param {Array<{ category_id: string, amount: number }>} parts @param {number} total
 * @param {(minor: number) => string} money
 */
export function splitProblem(parts, total, money) {
  if (parts.some((p) => !p.category_id || !(p.amount > 0))) return "Give each part a category and an amount.";
  const left = total - parts.reduce((s, p) => s + p.amount, 0);
  if (left > 0) return `Assign the last ${money(left)} to a category.`;
  if (left < 0) return `The parts add up to ${money(-left)} more than the total.`;
  return null;
}
