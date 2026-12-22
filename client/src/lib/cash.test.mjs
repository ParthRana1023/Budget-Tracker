import assert from "node:assert/strict";
import test from "node:test";

import { bankSign, trackedBalance } from "./accountBalance.mjs";
import { bankEntries, cashInHand, cashSign, cashSpentSince, cashTracked } from "./cash.mjs";

const s = {
  cash_amount: 150000,
  cash_as_of: "2026-11-01",
  cash_from: "2026-11-01",
  cash_seen: ["seen"],
  cash_low: 10000,
};
const entries = [
  { id: "seen", type: "expense", payment_method: "cash", amount: 9999, date: "2026-11-01" }, // already in the count
  { id: "late", type: "expense", payment_method: "cash", amount: 500, date: "2026-11-01" }, // same day, after it
  { id: "old", type: "expense", payment_method: "cash", amount: 7777, date: "2026-10-30" }, // before it
  { id: "w", type: "cash_withdrawal", amount: 200000, date: "2026-11-09" },
  { id: "e", type: "expense", payment_method: "cash", amount: 162000, date: "2026-11-08" },
  { id: "i", type: "income", payment_method: "cash", amount: 30000, date: "2026-11-10" },
  { id: "c", type: "cash_correction", amount: 1000, date: "2026-11-11" },
  { id: "u", type: "expense", payment_method: "upi", amount: 4000, date: "2026-11-11" },
  { id: "b", type: "income", amount: 9000000, date: "2026-11-11" },
];

test("cashSign: withdrawals, cash income and corrections in; cash spending out; the rest 0", () => {
  assert.deepEqual(
    entries.map((t) => cashSign(t)),
    [-1, -1, -1, 1, -1, 1, 1, 0, 0],
  );
});

test("cashInHand: the count plus what moved since, skipping what the count already had", () => {
  assert.equal(cashInHand(s, entries), 150000 - 500 + 200000 - 162000 + 30000 + 1000);
  assert.equal(cashSpentSince(s, entries), 500 + 162000);
  assert.equal(cashInHand({}, entries), null);
  assert.equal(cashInHand(null, entries), null);
  assert.equal(cashTracked({ cash_amount: 0, cash_as_of: "2026-11-01" }), true, "₹0 is tracked");
});

test("a replaced cash reimbursement already in the count does not move the wallet twice", () => {
  const original = {
    id: "old",
    type: "settlement",
    amount: 12345,
    date: s.cash_as_of,
    payment_method: "cash",
    payee: "Riya",
  };
  const counted = { ...s, cash_seen: [original.id], cash_check_payments: [original] };
  const replacement = { ...original, id: "new" };
  assert.equal(cashInHand(counted, [replacement]), s.cash_amount);
  assert.equal(cashInHand(counted, [original, replacement]), s.cash_amount - replacement.amount);
});

test("a backdated reconciliation expense moves only the wallet until included in a snapshot", () => {
  const expense = { ...entries[2], source: "cash_count_expense" };
  assert.equal(cashInHand(s, [expense]), s.cash_amount - expense.amount);
  assert.equal(cashInHand({ ...s, cash_seen: [expense.id] }, [expense]), s.cash_amount);
  assert.equal(cashInHand(s, [{ ...expense, source: "cash_count" }]), s.cash_amount);
  assert.deepEqual(bankEntries([expense], s), []);
});

test("bankEntries: from cash_from on, cash spending and income leave the bank alone; withdrawals hit it", () => {
  const ids = bankEntries(entries, s).map((t) => t.id);
  assert.deepEqual(ids, ["old", "w", "c", "u", "b"]);
  assert.equal(bankEntries(entries, {}), entries, "not tracked: unchanged");
  assert.equal(bankSign({ type: "cash_withdrawal", amount: 1 }), -1);
  assert.equal(bankSign({ type: "cash_correction", amount: 1 }), 0);
  const bal = { balance_amount: 1000000, balance_as_of: "2026-10-01" };
  // old cash expense (before tracking) still counts, the withdrawal comes off, the correction doesn't.
  assert.equal(trackedBalance(bal, bankEntries(entries, s)), 1000000 - 7777 - 200000 - 4000 + 9000000);
});
