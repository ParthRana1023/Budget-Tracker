// One-cycle limits (v13 UI, Reports › Suggestions › "Dec only"): a category can have a different
// limit for one pay cycle (category_cycle_limits). Applied where a cycle's model is built
// (cycleModel.mjs), so Budgets, safe to spend and the push job all see it. Synced to
// server/supabase/functions/_shared/budget. Amounts are integer minor units.

/**
 * Categories with the limit they have in the cycle starting on `cycleStart`: an override replaces
 * monthly_limit, and marks the category with `cycle_only` and its usual `base_limit`.
 * @template {{ id: string, monthly_limit: number | string }} C
 * @param {C[]} categories
 * @param {Array<{ category_id: string, cycle_start: string, monthly_limit: number | string }> | null | undefined} cycleLimits
 * @param {string} cycleStart
 * @returns {Array<C & { cycle_only?: boolean, base_limit?: number }>}
 */
export function withCycleLimits(categories, cycleLimits, cycleStart) {
  const here = new Map(
    (cycleLimits ?? [])
      .filter((l) => l.cycle_start === cycleStart)
      .map((l) => [l.category_id, Number(l.monthly_limit)]),
  );
  if (!here.size) return categories;
  return categories.map((c) =>
    here.has(c.id)
      ? {
          ...c,
          monthly_limit: /** @type {number} */ (here.get(c.id)),
          cycle_only: true,
          base_limit: Number(c.monthly_limit),
        }
      : c,
  );
}
