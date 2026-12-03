// The ledger's order within one day (handoff v6 §3, plans/v6-handoff-plan.md Phase 4). An entry's
// place is transactions.day_pos (reorder_day). Entries never placed sit on top, newest first; the
// placed ones follow by position.

/**
 * One day's entries in ledger order. Doesn't change `rows`.
 * @template {{ id: string, day_pos?: number | null, created_at?: string | null }} T
 * @param {T[]} rows
 * @returns {T[]}
 */
export function sortDay(rows) {
  return rows
    .map((t, i) => ({ t, i }))
    .sort((a, b) => {
      const pa = a.t.day_pos ?? null;
      const pb = b.t.day_pos ?? null;
      if (pa === null && pb === null) {
        const ca = a.t.created_at ?? "";
        const cb = b.t.created_at ?? "";
        return ca === cb ? a.i - b.i : ca < cb ? 1 : -1;
      }
      if (pa === null) return -1;
      if (pb === null) return 1;
      return pa - pb || a.i - b.i;
    })
    .map((x) => x.t);
}

/**
 * `ids` with `id` moved to index `to` (clamped). The same array when nothing moves.
 * @param {string[]} ids @param {string} id @param {number} to
 * @returns {string[]}
 */
export function moveTo(ids, id, to) {
  const at = ids.indexOf(id);
  const end = Math.max(0, Math.min(ids.length - 1, to));
  if (at < 0 || at === end) return ids;
  const out = ids.filter((x) => x !== id);
  out.splice(end, 0, id);
  return out;
}

/**
 * `rows` in the order `ids` gives; rows not in it go first, in their own order (a new entry on
 * top while the day's saved order lands).
 * @template {{ id: string }} T
 * @param {T[]} rows @param {string[] | undefined} ids
 * @returns {T[]}
 */
export function inOrder(rows, ids) {
  if (!ids) return rows;
  const at = new Map(ids.map((id, i) => [id, i]));
  const placed = rows.filter((t) => at.has(t.id)).sort((a, b) => (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0));
  return [...rows.filter((t) => !at.has(t.id)), ...placed];
}
