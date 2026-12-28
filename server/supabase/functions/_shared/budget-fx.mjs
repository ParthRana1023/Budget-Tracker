/**
 * Use the same cycle-date rates as the dashboard, with saved prices and cached rates as fallbacks.
 * @param {any} db @param {string} base @param {string} date
 * @param {Array<{ field: string, superseded_at?: string | null, to_text?: string | null, effective_from: string }>} planChanges
 * @param {typeof fetch} fetchRate
 * @returns {(entries: Array<{ base_currency?: string | null }>, priced: Array<{ original_currency?: string | null, fx_rate?: number | null, fx_date?: string | null }>) => Promise<Map<string, number>>}
 */
export function cycleRates(db, base, date, planChanges = [], fetchRate = fetch) {
  const lastSwitch = planChanges.reduce(
    (last, change) =>
      change.field === "currency" &&
      !change.superseded_at &&
      change.to_text === base &&
      change.effective_from <= date &&
      change.effective_from > last
        ? change.effective_from
        : last,
    "",
  );
  /** @type {Map<string, ReturnType<typeof lookupRate>>} */
  const lookups = new Map();
  return async (entries, priced) => {
    const quotes = new Set(
      entries.flatMap((entry) => {
        const quote = entry.base_currency;
        return quote && quote !== base ? [quote] : [];
      }),
    );
    return new Map(
      await Promise.all(
        [...quotes].map(async (quote) => {
          const row = priced
            .filter(
              (row) =>
                row.original_currency === quote &&
                Number(row.fx_rate) > 0 &&
                row.fx_date &&
                row.fx_date >= lastSwitch &&
                row.fx_date <= date,
            )
            .sort((a, b) => (b.fx_date ?? "").localeCompare(a.fx_date ?? ""))[0];
          if (row?.fx_date === date) return [quote, Number(row.fx_rate)];
          if (!lookups.has(quote)) lookups.set(quote, lookupRate(db, quote, base, date, fetchRate));
          const cached = await lookups.get(quote);
          if (row?.fx_date && (!cached || row.fx_date > cached.date)) return [quote, Number(row.fx_rate)];
          if (cached) return [quote, cached.rate];
          throw new Error(`No exchange rate for ${quote} to ${base} on ${date}`);
        }),
      ),
    );
  };
}

/** @param {any} db @param {string} quote @param {string} base @param {string} date @param {typeof fetch} fetchRate */
async function lookupRate(db, quote, base, date, fetchRate) {
  const { data, error } = await db
    .from("fx_rates")
    .select("rate, rate_date")
    .eq("quote", quote)
    .eq("base", base)
    .lte("rate_date", date)
    .order("rate_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (data?.rate_date === date) return { rate: Number(data.rate), date };

  const url = `https://api.frankfurter.dev/v1/${date}?base=${encodeURIComponent(quote)}&symbols=${encodeURIComponent(base)}`;
  const fresh = await (async () => {
    try {
      const response = await fetchRate(url, { signal: AbortSignal.timeout(5000) });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  })();
  const rate = Number(fresh?.rates?.[base]);
  if (Number.isFinite(rate) && rate > 0) {
    const { error: saveError } = await db
      .from("fx_rates")
      .upsert(
        { quote, base, rate_date: date, rate, ecb_date: fresh.date },
        { onConflict: "quote,base,rate_date", ignoreDuplicates: true },
      );
    if (saveError) console.warn(`Could not cache exchange rate for ${quote} to ${base}`);
    return { rate, date };
  }
  return data ? { rate: Number(data.rate), date: data.rate_date } : null;
}
