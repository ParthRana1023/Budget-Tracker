import test from "node:test";
import assert from "node:assert/strict";
import { groupLedgerPayments, replacementPaymentIds } from "./ledgerPayments.mjs";
import { bankEntries, cashSign } from "./cash.mjs";

test("a replacement matches a payment even if its allocation rows were split differently", () => {
  const checked = [
    {
      id: "a1",
      reimbursement_id: "old",
      type: "settlement",
      payee: "Riya",
      amount: 10000,
      payment_method: "upi",
      base_currency: "INR",
    },
    {
      id: "a2",
      reimbursement_id: "old",
      type: "settlement",
      payee: "Arjun",
      via: "Riya",
      amount: 5000,
      payment_method: "upi",
      base_currency: "INR",
    },
  ];
  const replacement = { ...checked[0], id: "b1", reimbursement_id: "new", amount: 200, recorded_amount: 15000 };
  assert.deepEqual(replacementPaymentIds(checked, [replacement], new Set()), new Set(["b1"]));
  assert.deepEqual(replacementPaymentIds(checked, [checked[0], replacement], new Set(["a1"])), new Set());
});

test("one reimbursement row shows the actual payment, excluding offsets", () => {
  const rows = [
    { id: "a", reimbursement_id: "payment", type: "repayment", payee: "Riya", amount: 80000, payment_method: "upi" },
    {
      id: "b",
      reimbursement_id: "payment",
      type: "repayment",
      payee: "Arjun",
      via: "Riya",
      amount: 20000,
      payment_method: "upi",
    },
    { id: "c", reimbursement_id: "payment", type: "settlement", payee: "Riya", amount: 5000, payment_method: "offset" },
    { id: "d", type: "repayment", payee: "Riya", amount: 15000 },
  ];
  const visible = groupLedgerPayments(rows);
  assert.equal(visible.length, 2);
  assert.equal(visible[0].amount, 100000);
  assert.equal(visible[0].payee, "Riya");
  assert.equal(visible[0].paymentRows.length, 3);
  assert.equal(visible[1].id, "d");
});

test("cash settlements move the wallet only when cash tracking is active", () => {
  const payment = { id: "s", date: "2026-12-19", type: "settlement", amount: 40000, payment_method: "cash" };
  assert.equal(cashSign(payment), -1);
  assert.deepEqual(bankEntries([payment], { cash_from: "2026-12-18" }), []);
});

test("allocations from People display as one outgoing payment", () => {
  const rows = [
    { id: "a", pay_group: "people", type: "settlement", payee: "Riya", amount: 15000 },
    { id: "b", pay_group: "people", type: "settlement", payee: "Riya", amount: 20000 },
  ];
  const [payment] = groupLedgerPayments(rows);
  assert.equal(payment.amount, 35000);
  assert.deepEqual(payment.paymentRows, rows);
});

test("a reimbursement uses the earliest saved position of its allocations on that day", () => {
  const payment = { pay_group: "group", type: "repayment", payee: "Riya", amount: 100 };
  const visible = groupLedgerPayments([
    { ...payment, id: "b", date: "2026-12-19", day_pos: 2 },
    { ...payment, id: "a", date: "2026-12-19", day_pos: 3 },
    { ...payment, id: "c", date: "2026-12-20", day_pos: 1 },
  ]);
  assert.deepEqual(
    visible.map(({ id, amount, day_pos }) => ({ id, amount, day_pos })),
    [
      { id: "a", amount: 200, day_pos: 2 },
      { id: "c", amount: 100, day_pos: 1 },
    ],
  );
});
