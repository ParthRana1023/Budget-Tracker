// Ledger search (handoff v4 §5): note, payee, category (each part of a split), "income" and
// "card bill paid". A query with 2 or more digits also matches amounts ("450" finds ₹450 and ₹1,450).
import { toMajor } from "./money.mjs";
import { REIMBURSEMENT_FILTER } from "./paymentMethods.mjs";

/**
 * @param {{ type: string, amount: number | string, note?: string | null, payee?: string | null,
 *   category_id?: string | null, split?: Array<{ category_id: string }> | null }} t
 * @param {string} query
 * @param {(categoryId: string | null | undefined) => string | undefined} catName
 */
export function ledgerMatch(t, query, catName) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    t.note,
    t.payee,
    t.paid_by,
    t.via,
    catName(t.category_id),
    t.type === "income" && "income",
    t.type === "card_payment" && "card bill paid",
    t.type === "cash_withdrawal" && "cash withdrawal",
    t.type === "cash_correction" && "cash correction",
    (t.type === "repayment" || t.type === "settlement") && `${REIMBURSEMENT_FILTER[1]} paid back`,
    t.source === "trip_leftover" && "trip leftover",
    ...(t.split ?? []).map((p) => catName(p.category_id)),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (hay.includes(q)) return true;
  const digits = q.replace(/[^0-9.]/g, "");
  return digits.replace(".", "").length >= 2 && String(toMajor(Number(t.amount))).includes(digits);
}
