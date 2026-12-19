/** @typedef {{ id: string, amount: number, type: string, date?: string, day_pos?: number | null, reimbursement_id?: string | null,
 *  pay_group?: string | null, payee?: string | null, via?: string | null, payment_method?: string | null }} Payment */

/** @typedef {Payment & { trip_id?: string | null, base_currency?: string | null, recorded_amount?: number }} CheckedPayment */

/** Find an unambiguous replacement for a missing payment from the same balance-check day.
 * @param {CheckedPayment[]} snapshot @param {CheckedPayment[]} today @param {Set<string>} seen
 */
export function replacementPaymentIds(snapshot, today, seen) {
  /** @param {CheckedPayment[]} rows */
  const payments = (rows) => {
    /** @type {Map<string, { ids: string[], signature: string, amount: number }>} */
    const result = new Map();
    for (const row of rows) {
      if ((row.type !== "repayment" && row.type !== "settlement") || row.payment_method === "offset") continue;
      const signature = JSON.stringify([
        row.type,
        row.payment_method ?? null,
        (row.via ?? row.payee ?? "").trim().toLowerCase(),
        row.trip_id ?? null,
        row.base_currency ?? null,
      ]);
      const key = JSON.stringify([row.reimbursement_id ?? row.pay_group ?? row.id, signature]);
      const payment = result.get(key) ?? { ids: [], signature, amount: 0 };
      payment.ids.push(row.id);
      payment.amount += Number(row.recorded_amount ?? row.amount);
      result.set(key, payment);
    }
    return [...result.values()];
  };
  const active = new Set(today.map((row) => row.id));
  const missing = payments(snapshot).filter((payment) => payment.ids.every((id) => !active.has(id)));
  const later = payments(today).filter((payment) => payment.ids.every((id) => !seen.has(id)));
  /** @type {Set<string>} */
  const matched = new Set();
  for (const payment of missing) {
    const same = (/** @type {typeof payment} */ p) => p.signature === payment.signature && p.amount === payment.amount;
    if (missing.filter(same).length !== 1) continue;
    const candidates = later.filter(same);
    if (candidates.length === 1) for (const id of candidates[0].ids) matched.add(id);
  }
  return matched;
}

/** One visible payment per day. Allocations keep their own rows and positions in storage.
 * @template {Payment} T
 * @param {T[]} entries
 * @returns {Array<T & { paymentRows?: T[] }>}
 */
export function groupLedgerPayments(entries) {
  const keyOf = (/** @type {Payment} */ row) => {
    const group = row.reimbursement_id ?? row.pay_group;
    return group ? JSON.stringify([group, row.date ?? null]) : null;
  };
  /** @type {Map<string, T[]>} */
  const groups = new Map();
  for (const row of entries) {
    const key = keyOf(row);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return entries.flatMap((row) => {
    const key = keyOf(row);
    if (!key) return [row];
    const group = groups.get(key);
    if (!group || group[0] !== row) return [];
    const moved = group.filter((r) => r.payment_method !== "offset");
    const first = moved[0] ?? row;
    const anchor = group.reduce((id, part) => (part.id < id ? part.id : id), row.id);
    const position = group.reduce((min, part) => Math.min(min, part.day_pos ?? Infinity), Infinity);
    return [
      {
        ...first,
        id: anchor,
        day_pos: Number.isFinite(position) ? position : null,
        payee: first.via ?? first.payee,
        via: null,
        amount: moved.reduce((sum, r) => sum + Number(r.amount), 0),
        paymentRows: group,
      },
    ];
  });
}
