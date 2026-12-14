// Every row of a Supabase query, page by page. The API returns at most 1000 rows a request
// (max_rows in server/supabase/config.toml) and drops the rest without an error. Shared with the
// hourly jobs (client/scripts/sync-shared.mjs).

export const PAGE = 1000;

/**
 * `query` builds a fresh query each call, ordered on a unique column (or ending in one) so pages
 * don't overlap. Same shape as a Supabase result: the first error stops it, with no rows.
 * @param {() => any} query
 * @returns {Promise<{ data: any[], error: any }>}
 */
export async function fetchAll(query) {
  const all = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query().range(from, from + PAGE - 1);
    if (error) return { data: [], error };
    all.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return { data: all, error: null };
  }
}
