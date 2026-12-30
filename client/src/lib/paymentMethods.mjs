// How an expense was paid: a tag for tracking and reports. Safe-to-spend never reads it.
// Keys match the database check on transactions.payment_method and recurring_items.payment_method.

/** @typedef {"upi" | "debit_card" | "credit_card" | "cash" | "other"} PaymentMethod */

/** @type {ReadonlyArray<readonly [PaymentMethod, string]>} */
export const PAYMENT_METHODS = [
  ["upi", "UPI"],
  ["debit_card", "Debit card"],
  ["credit_card", "Credit card"],
  ["cash", "Cash"],
  ["other", "Other"],
];
const LABELS = new Map(PAYMENT_METHODS);
/** Short names for the picker and ledger chips (design handoff v3, Payment). */
const SHORT = new Map([
  ["upi", "UPI"],
  ["debit_card", "Debit"],
  ["credit_card", "Credit"],
  ["cash", "Cash"],
  ["other", "Other"],
]);
/** Catch-all for expenses without a more specific payment method. */
export const DEFAULT_PAYMENT_METHOD = "other";

/** "Debit" for "debit_card"; "" when there is none. @param {string | null | undefined} key */
export const methodShort = (key) => (key && SHORT.get(key)) || "";

/** Ledger filter keys for income (handoff v6 §3), after the payment methods. */
export const INCOME_FILTERS = /** @type {const} */ ([
  ["in:salary", "Salary"],
  ["in:other", "Other income"],
]);
export const REIMBURSEMENT_FILTER = /** @type {const} */ (["reimbursement", "Reimbursement"]);
export const TRIP_FILTERS = /** @type {const} */ ([
  ["trip", "Trip expenses"],
  ["hide_trip", "Hide trip expenses"],
]);

/**
 * A ledger filter from the URL (?method=cash,in:salary): known keys in chip order. Old keys
 * (card_payment) are dropped.
 * @param {string | null | undefined} param @returns {string[]}
 */
export const parseMethodFilter = (param) => {
  const want = new Set((param ?? "").split(",").map((s) => s.trim()));
  if (want.has("none")) want.add(DEFAULT_PAYMENT_METHOD);
  if (want.has("trip")) want.delete("hide_trip");
  return [...TRIP_FILTERS, ...PAYMENT_METHODS, ...INCOME_FILTERS, REIMBURSEMENT_FILTER]
    .map(([key]) => key)
    .filter((key) => want.has(key));
};

/** @param {{ type: string, trip_id?: string | null }} entry */
export const isTripExpense = (entry) => entry.type === "expense" && Boolean(entry.trip_id);

/**
 * The ledger filter key an entry matches: its payment method (Other when unset) for an expense,
 * in:salary / in:other for income (from its income_sources row; none = other), cash for a cash
 * withdrawal (v6 §3). Null otherwise.
 * @param {{ type: string, payment_method?: string | null, income?: Array<{ type: string }> | null }} t
 * @returns {string | null}
 */
export const filterKeyOf = (t) =>
  t.type === "expense"
    ? (t.payment_method ?? DEFAULT_PAYMENT_METHOD)
    : t.type === "income"
      ? t.income?.[0]?.type === "salary"
        ? "in:salary"
        : "in:other"
      : t.type === "cash_withdrawal" || (t.type === "repayment" && t.payment_method === "cash")
        ? "cash"
        : null;

/** A reimbursement can also match an existing payment-method chip.
 * @param {Parameters<typeof filterKeyOf>[0]} entry @param {string} key
 */
export const matchesLedgerFilter = (entry, key) =>
  key === REIMBURSEMENT_FILTER[0]
    ? entry.type === "repayment" || entry.type === "settlement"
    : filterKeyOf(entry) === key;

/** "Debit card" for "debit_card"; "" when there is none. @param {string | null | undefined} key */
export const methodLabel = (key) => (key && LABELS.get(/** @type {PaymentMethod} */ (key))) || "";

/**
 * A CSV cell as a method key: the label ("Credit card") or the key ("credit_card"), any case.
 * Blank -> null (not recorded); anything else -> undefined (unknown).
 * @param {string} text
 * @returns {PaymentMethod | null | undefined}
 */
export function parseMethod(text) {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const hit = PAYMENT_METHODS.find(([k, label]) => k === t || label.toLowerCase() === t);
  return hit ? hit[0] : undefined;
}

/**
 * Expense totals per method, biggest first. Entries without a method belong to Other.
 * @template {{ type: string, amount: number | string, payment_method?: string | null }} T
 * @param {T[]} entries
 */
export function spendByMethod(entries) {
  /** @type {Map<string, { key: string, label: string, amount: number, count: number, entries: T[] }>} */
  const g = new Map();
  for (const t of entries) {
    if (t.type !== "expense") continue;
    const key = t.payment_method ?? DEFAULT_PAYMENT_METHOD;
    const row = g.get(key) ?? { key, label: methodLabel(key), amount: 0, count: 0, entries: [] };
    row.amount += Number(t.amount);
    row.count++;
    row.entries.push(t);
    g.set(key, row);
  }
  return [...g.values()].sort((a, b) => b.amount - a.amount);
}
