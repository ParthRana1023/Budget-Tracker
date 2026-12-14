// Per-key request counter for API routes (sign-in, bank SMS ingest, browser error reports).
// shortcut: per server instance (in memory); move it to a shared store if abuse shows up.

/**
 * Counts a hit for `key` and says whether it is over `perMinute` in the current 60 s window.
 * @param {Map<string, { n: number, at: number }>} hits one Map per route, kept at module level
 * @param {string} key
 * @param {number} perMinute
 * @param {number} [now]
 */
export function overLimit(hits, key, perMinute, now = Date.now()) {
  const h = hits.get(key);
  if (h && now - h.at < 60_000) return ++h.n > perMinute;
  if (hits.size > 5_000) hits.clear();
  hits.set(key, { n: 1, at: now });
  return false;
}
