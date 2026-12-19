/** @typedef {{ id: string, amount: number, type: string, reimbursement_id?: string | null,
 *  pay_group?: string | null, payee?: string | null, via?: string | null, payment_method?: string | null }} Payment */

/** Display projection only: allocations remain individual rows in the money model.
 * @template {Payment} T
 * @param {T[]} entries
 * @returns {Array<T & { paymentRows?: T[] }>}
 */
export function groupLedgerPayments(entries) {
  /** @type {Map<string, T[]>} */
  const groups = new Map();
  for (const row of entries) {
    const key = row.reimbursement_id ?? row.pay_group;
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return entries.flatMap((row) => {
    const key = row.reimbursement_id ?? row.pay_group;
    if (!key) return [row];
    const group = groups.get(key);
    if (!group || group[0] !== row) return [];
    const moved = group.filter((r) => r.payment_method !== "offset");
    const first = moved[0] ?? row;
    return [
      {
        ...first,
        id: row.id,
        payee: first.via ?? first.payee,
        via: null,
        amount: moved.reduce((sum, r) => sum + Number(r.amount), 0),
        paymentRows: group,
      },
    ];
  });
}
