import test from "node:test";
import assert from "node:assert/strict";
import {
  bankGap,
  bankCheckEntries,
  bankSign,
  netSinceLogging,
  fixCandidates,
  fixEffect,
  suggestFix,
  trackedBalance,
  whenSaid,
} from "./accountBalance.mjs";

const entries = [
  { id: "a", type: "income", amount: 10000000, date: "2026-11-01" },
  { id: "b", type: "expense", amount: 50000, date: "2026-11-05", payment_method: "upi" },
  { id: "c", type: "expense", amount: 30000, date: "2026-11-06", payment_method: "credit_card" },
  { id: "d", type: "card_payment", amount: 20000, date: "2026-11-20" },
  { id: "e", type: "savings_transfer", amount: 2000000, date: "2026-11-01" },
  { id: "f", type: "expense", amount: 99999, date: "2026-10-30" },
  { id: "g", type: "expense", amount: 4000, date: "2026-11-21", recorded_currency: "USD" },
];

test("what moves the bank: income in, non-card spend and card bills out", () => {
  assert.deepEqual(entries.map(bankSign), [1, -1, 0, -1, 0, -1, -1]);
});

test("a purchase paid with a guardian’s card does not reduce the teen's bank balance", () => {
  assert.equal(
    bankSign({
      id: "guardian-purchase",
      type: "expense",
      payment_method: "guardian_card",
      amount: 12500,
      date: "2026-11-22",
    }),
    0,
  );
});

test("tracked balance: the as-of figure plus everything on or after it", () => {
  assert.equal(trackedBalance({}, entries), null, "not set yet");
  const s = { balance_amount: 500000, balance_as_of: "2026-11-01" };
  assert.equal(trackedBalance(s, entries), 500000 + 10000000 - 50000 - 20000 - 4000);
  assert.equal(bankGap(s, entries), null, "no bank figure yet");
  assert.equal(bankGap({ ...s, bank_amount: 10400000, bank_date: "2026-11-25" }, entries), 10400000 - 10426000);
});

test("entries logged after a bank check move the balance, not the gap", () => {
  const s = {
    balance_amount: 500000,
    balance_as_of: "2026-11-01",
    bank_amount: 10426000,
    bank_date: "2026-11-25",
    bank_checked_at: "2026-11-25T10:00:00Z",
  };
  const later = [
    ...entries,
    { id: "h", type: "expense", amount: 7000, date: "2026-11-25", created_at: "2026-11-25T12:00:00Z" },
    { id: "i", type: "income", amount: 9000, date: "2026-11-26" },
  ];
  assert.equal(bankGap(s, later), 0, "matches: the check didn't see them");
  assert.equal(trackedBalance(s, later), 10426000 - 7000 + 9000);
  // A missed entry from before the check, logged now, still counts toward the gap.
  const missed = { id: "j", type: "expense", amount: 500, date: "2026-11-24", created_at: "2026-11-25T12:00:00Z" };
  assert.equal(bankGap(s, [...later, missed]), 500);
});

test("a same-day replacement of a checked reimbursement keeps its place in the bank check", () => {
  const date = "2026-11-25";
  const payment = { id: "old", type: "repayment", amount: 170300, date, payment_method: "upi", payee: "Riya" };
  const later = { ...payment, id: "replacement", created_at: `${date}T11:00:00Z` };
  const s = {
    balance_amount: 460552,
    balance_as_of: date,
    bank_amount: 630852,
    bank_date: date,
    bank_checked_at: `${date}T10:00:00Z`,
    bank_check_payments: [payment],
  };
  assert.equal(bankGap(s, []), 170300, "a missing payment is still missing");
  assert.equal(bankGap(s, [later]), 0);
  assert.deepEqual(bankCheckEntries(s, [later]), [later]);
  assert.equal(
    bankGap(s, [payment, later]),
    0,
    "a second payment stays outside the check while the original is present",
  );
  assert.equal(bankGap(s, [later, { ...later, id: "ambiguous" }]), 170300, "ambiguous replacements are not inferred");
  assert.equal(bankGap({ ...s, balance_as_of: "2026-11-26" }, [later]), null);
});

test("fix candidates: bank-moving entries since the later of as-of and last cycle, newest first", () => {
  const ids = fixCandidates(entries, { asOf: "2026-11-02", earliest: "2026-10-25", today: "2026-11-30" }).map(
    (t) => t.id,
  );
  assert.deepEqual(ids, ["d", "b"]);
  const ids2 = fixCandidates(entries, { asOf: "2026-10-01", earliest: "2026-11-01", today: "2026-11-30" }).map(
    (t) => t.id,
  );
  assert.deepEqual(ids2, ["d", "b", "a"]);
});

test("fix effect and the prefilled amount close the gap", () => {
  const spend = entries[1],
    pay = entries[0];
  // ₹2,000 more left the bank than logged: the spend was ₹2,500, not ₹500.
  assert.equal(suggestFix(spend, -200000), 250000);
  assert.equal(fixEffect(spend, 250000), -200000);
  // ₹600 more came in: the income was higher.
  assert.equal(suggestFix(pay, 60000), 10060000);
  assert.equal(fixEffect(pay, 10060000), 60000);
  // A fix that would go to zero keeps the amount.
  assert.equal(suggestFix(spend, 900000), 50000);
});

test("net since logging: what entries alone did, from the first one", () => {
  assert.equal(netSinceLogging([]), null);
  assert.deepEqual(netSinceLogging(entries), {
    net: 10000000 - 50000 - 20000 - 99999 - 4000,
    since: "2026-10-30",
  });
});

test("when the bank figure was taken", () => {
  assert.equal(whenSaid("2026-11-30", "2026-11-30"), "today");
  assert.equal(whenSaid("2026-11-29", "2026-11-30"), "yesterday");
  assert.equal(whenSaid("2026-11-12", "2026-11-30"), "on 12 Nov");
});
