import test from "node:test";
import assert from "node:assert/strict";
import {
  filterKeyOf,
  isTripExpense,
  matchesLedgerFilter,
  methodLabel,
  methodShort,
  parseMethod,
  parseMethodFilter,
  spendByMethod,
} from "./paymentMethods.mjs";

test("labels and CSV parsing", () => {
  assert.equal(methodLabel("credit_card"), "Credit card");
  assert.equal(methodLabel(null), "");
  assert.equal(methodLabel("cheque"), "");
  assert.equal(parseMethod("UPI"), "upi");
  assert.equal(parseMethod(" debit card "), "debit_card");
  assert.equal(parseMethod("credit_card"), "credit_card");
  assert.equal(parseMethod(""), null, "blank = not recorded");
  assert.equal(parseMethod("cheque"), undefined, "unknown");
});

test("spend by method: expenses only, missing methods are grouped with Other", () => {
  const rows = spendByMethod([
    { type: "expense", amount: 50000, payment_method: "upi" },
    { type: "expense", amount: "20000", payment_method: "upi" },
    { type: "expense", amount: 90000, payment_method: null },
    { type: "expense", amount: 10000, payment_method: "other" },
    { type: "expense", amount: 10000, payment_method: "cash" },
    { type: "income", amount: 999999, payment_method: "upi" },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.label, r.amount, r.count]),
    [
      ["Other", 100000, 2],
      ["UPI", 70000, 2],
      ["Cash", 10000, 1],
    ],
  );
  assert.equal(rows[0].key, "other");
});

test("short names and the ledger filter in the URL", () => {
  assert.equal(methodShort("debit_card"), "Debit");
  assert.equal(methodShort(null), "");
  assert.deepEqual(parseMethodFilter("none,cash"), ["cash", "other"], "legacy links use Other");
  assert.deepEqual(parseMethodFilter("cash,cheque,,"), ["cash"], "unknown keys dropped");
  assert.deepEqual(parseMethodFilter(null), []);
  assert.deepEqual(parseMethodFilter("card_payment,credit_card"), ["credit_card"], "old card payments key dropped");
  assert.deepEqual(parseMethodFilter("in:other,upi,in:salary"), ["upi", "in:salary", "in:other"], "income last");
  assert.deepEqual(parseMethodFilter("reimbursement,upi"), ["upi", "reimbursement"]);
  assert.deepEqual(parseMethodFilter("cash,trip"), ["trip", "cash"]);
  assert.deepEqual(parseMethodFilter("hide_trip,trip"), ["trip"]);
});

test("trip expense tags apply to linked expenses", () => {
  assert.equal(isTripExpense({ type: "expense", trip_id: "pune" }), true);
  assert.equal(isTripExpense({ type: "expense", trip_id: null }), false);
  assert.equal(isTripExpense({ type: "repayment", trip_id: "pune" }), false);
});

test("the reimbursement filter includes both directions and keeps cash repayments searchable by Cash", () => {
  const incoming = { type: "repayment", payment_method: "cash" };
  assert.equal(matchesLedgerFilter(incoming, "reimbursement"), true);
  assert.equal(matchesLedgerFilter({ type: "settlement" }, "reimbursement"), true);
  assert.equal(matchesLedgerFilter({ type: "income" }, "reimbursement"), false);
  assert.equal(matchesLedgerFilter(incoming, "in:other"), false);
  assert.equal(matchesLedgerFilter(incoming, "cash"), true);
});

test("the filter key an entry matches", () => {
  assert.equal(filterKeyOf({ type: "expense", payment_method: "cash" }), "cash");
  assert.equal(filterKeyOf({ type: "expense" }), "other");
  assert.equal(filterKeyOf({ type: "cash_withdrawal" }), "cash");
  assert.equal(filterKeyOf({ type: "cash_correction" }), null);
  assert.equal(filterKeyOf({ type: "income", income: [{ type: "salary" }] }), "in:salary");
  assert.equal(filterKeyOf({ type: "income", income: [{ type: "variable" }] }), "in:other");
  assert.equal(filterKeyOf({ type: "income", income: [] }), "in:other", "no income row = other");
  assert.equal(filterKeyOf({ type: "card_payment" }), null);
});
