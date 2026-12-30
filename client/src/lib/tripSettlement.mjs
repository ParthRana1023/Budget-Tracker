import { othersOwe } from "./split.mjs";

/** @typedef {{ id: string, name: string }} Member */
/** @typedef {{ id: string, kind: "expense" | "payment", from_member: string, to_member: string | null,
 *  shares: Record<string, number> | null, amount: number, date: string,
 *  details?: { refund_due?: number, refund_of?: string } }} GroupEntry */

/** @typedef {{ amount: number | string, recorded_amount?: number, paid_by?: string | null,
 *  from_goal?: string | null, shares?: Record<string, number> | null,
 *  external_id?: string | null, group_entry_id?: string | null }} TripReceipt */

/** @param {TripReceipt} entry */
export const tripReceiptShare = (entry) =>
  Math.max(0, Number(entry.recorded_amount ?? entry.amount) - othersOwe(entry));

/** @param {TripReceipt} entry */
export const isSharedTripReceipt = (entry) => !entry.paid_by && othersOwe(entry) > 0;

/** @param {TripReceipt} entry */
export const canLinkTripReceipt = (entry) =>
  !entry.paid_by &&
  !entry.from_goal &&
  (!entry.shares || isSharedTripReceipt(entry)) &&
  (!entry.external_id || entry.external_id.startsWith("sms:")) &&
  !entry.group_entry_id &&
  tripReceiptShare(entry) > 0;

/**
 * @param {Member[]} members
 * @param {GroupEntry[]} entries
 * @param {string} day
 */
export function groupBalances(members, entries, day) {
  const balances = new Map(members.map(({ id }) => [id, 0]));
  /** @param {string} id @param {number} change */
  const add = (id, change) => balances.set(id, (balances.get(id) ?? 0) + change);
  for (const entry of entries) {
    if (entry.date > day || (entry.kind === "payment" && entry.details?.refund_of)) continue;
    const amount = Number(entry.amount) - (entry.kind === "payment" ? Number(entry.details?.refund_due ?? 0) : 0);
    add(entry.from_member, amount);
    if (entry.kind === "payment" && entry.to_member) add(entry.to_member, -amount);
    for (const [id, share] of Object.entries(entry.shares ?? {})) add(id, -Number(share));
  }
  return members.map((member) => ({ ...member, balance: balances.get(member.id) ?? 0 }));
}

/** @param {GroupEntry[]} entries @param {string} day */
export function outstandingTripRefunds(entries, day) {
  const payments = entries.filter((entry) => entry.kind === "payment" && entry.date <= day);
  /** @type {Map<string, number>} */
  const refunded = new Map();
  for (const { details, amount } of payments) {
    const origin = details?.refund_of;
    if (origin) refunded.set(origin, (refunded.get(origin) ?? 0) + Number(amount));
  }
  return payments
    .map((entry) => ({ entry, amount: Number(entry.details?.refund_due ?? 0) - (refunded.get(entry.id) ?? 0) }))
    .filter(({ amount }) => amount > 0);
}

/** @param {ReturnType<typeof groupBalances>} balances */
export function suggestedPayments(balances) {
  const owing = balances.filter(({ balance }) => balance < 0).map(({ id, balance }) => ({ id, left: -balance }));
  const owed = balances.filter(({ balance }) => balance > 0).map(({ id, balance }) => ({ id, left: balance }));
  const order = (a, b) => b.left - a.left || a.id.localeCompare(b.id);
  const payments = [];
  while (owing.length && owed.length) {
    const [from] = owing.sort(order);
    const [to] = owed.sort(order);
    const amount = Math.min(from.left, to.left);
    payments.push({ from: from.id, to: to.id, amount });
    from.left -= amount;
    to.left -= amount;
    if (!from.left) owing.shift();
    if (!to.left) owed.shift();
  }
  return payments;
}

/**
 * Largest remainder allocation. Sort by member ID to make ties independent of selection order.
 * @param {number} total
 * @param {Array<{ id: string, weight: number }>} participants
 */
export function allocateTripShares(total, participants) {
  const weightTotal = participants.reduce((sum, { weight }) => sum + weight, 0);
  if (
    !Number.isSafeInteger(total) ||
    total <= 0 ||
    !Number.isSafeInteger(weightTotal) ||
    weightTotal <= 0 ||
    participants.some(({ weight }) => !Number.isSafeInteger(weight) || weight <= 0)
  )
    return {};
  const rows = participants.map(({ id, weight }) => {
    const scaled = BigInt(total) * BigInt(weight);
    return { id, share: Number(scaled / BigInt(weightTotal)), remainder: Number(scaled % BigInt(weightTotal)) };
  });
  rows.sort((a, b) => b.remainder - a.remainder || a.id.localeCompare(b.id));
  const left = total - rows.reduce((sum, row) => sum + row.share, 0);
  return Object.fromEntries(rows.map(({ id, share }, i) => [id, share + Number(i < left)]));
}
