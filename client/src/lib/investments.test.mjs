import test from "node:test";
import assert from "node:assert/strict";
import { rolloverParts } from "./rollover.mjs";
import {
  addMonths,
  bankMoves,
  expectedInterest,
  fyStart,
  hasMaturity,
  instalments,
  interestByMonth,
  interestDue,
  isMarket,
  isMonthly,
  KINDS,
  maturityNotice,
  paidIn,
  payoutDates,
  placeMoney,
  projectedReturn,
  valueOf,
} from "./investments.mjs";

const fd = {
  id: "fd",
  kind: "fd",
  name: "SBI FD",
  amount: 20000000,
  rate: 7.1,
  payout: "maturity",
  start_date: "2026-02-10",
  maturity_date: "2026-12-10",
};
const rd = {
  id: "rd",
  kind: "rd",
  name: "HDFC RD",
  amount: 500000,
  rate: 6.5,
  payout: "maturity",
  start_date: "2026-04-05",
  maturity_date: "2027-04-05",
};
const sav = {
  id: "sav",
  kind: "savings",
  name: "Kotak",
  amount: 6000000,
  rate: 3.5,
  payout: "quarterly",
  start_date: "2026-03-01",
};
const sip = { id: "sip", kind: "sip", name: "PPFAS SIP", amount: 300000, start_date: "2025-12-05" };

test("17 types in three groups; monthly, market-linked and no-maturity rules", () => {
  assert.equal(KINDS.length, 17);
  assert.deepEqual(
    KINDS.filter((k) => isMonthly(k.k)).map((k) => k.k),
    ["rd", "porc", "sfbrd", "flexrd", "sip"],
  );
  assert.equal(isMarket("sip"), true);
  assert.equal(isMarket("fd"), false);
  assert.equal(hasMaturity("savings"), false);
  assert.equal(hasMaturity("stock"), false);
  assert.equal(hasMaturity("ppf"), true);
});

test("monthly value: the instalment × whole months since the start + 1", () => {
  assert.equal(instalments(sip, "2026-12-04"), 12, "5 Dec 2025 → 4 Dec 2026: 12 paid");
  assert.equal(instalments(sip, "2026-12-05"), 13);
  assert.equal(paidIn(sip, "2026-11-16"), 3600000, "₹36,000 by 16 Nov (handoff demo)");
  assert.equal(instalments(rd, "2028-01-01"), 13, "stops at maturity");
  assert.equal(paidIn(fd, "2026-11-16"), 20000000);
  const interest = [{ id: "i", investment_id: "sav", amount: 49800, date: "2026-06-01", kept: true }];
  assert.equal(valueOf(sav, interest, "2026-11-16"), 6049800, "kept interest grows it");
});

test("bank moves: lump sums on their day, each instalment, a close brings back all but the gain", () => {
  assert.equal(bankMoves([fd], "2026-02-01", "2026-02-28"), -20000000);
  assert.equal(bankMoves([fd], "2026-03-01", "2026-11-30"), 0);
  assert.equal(bankMoves([sip], "2026-11-01", "2026-12-31"), -600000, "5 Nov and 5 Dec");
  const closed = { ...fd, closed_on: "2026-12-10", closed_amount: 21000000, closed_gain: 1000000 };
  assert.equal(bankMoves([closed], "2026-12-01", "2026-12-31"), 20000000);
});

test("maturity notice: within 45 days, soonest first, matured ones too", () => {
  assert.deepEqual(maturityNotice([fd, rd], "2026-11-16"), { inv: fd, days: 24 });
  assert.equal(maturityNotice([fd], "2026-10-01"), null);
  assert.equal(maturityNotice([fd], "2026-12-12")?.days, -2);
  assert.equal(maturityNotice([{ ...fd, closed_on: "2026-12-10", closed_amount: 1 }], "2026-12-01"), null);
});

test("interest maths: simple per period, compound at maturity, monthly instalments", () => {
  assert.deepEqual(payoutDates(sav, "2026-11-16"), ["2026-06-01", "2026-09-01"]);
  assert.equal(expectedInterest(sav, "2026-06-01"), Math.round((6000000 * 0.035 * 3) / 12));
  assert.equal(expectedInterest(fd, "2026-12-10"), Math.round((20000000 * 0.071 * 10) / 12), "10 months, simple");
  const c = { ...fd, compound: true };
  assert.equal(expectedInterest(c, "2026-12-10"), Math.round(20000000 * (Math.pow(1 + 0.071 / 4, 10 / 3) - 1)));
  // RD: each of 13 instalments earns for the months it's in (12, 11, … 0).
  const months = Array.from({ length: 13 }, (_, k) => 12 - k).reduce((s, m) => s + m, 0);
  assert.equal(expectedInterest(rd, "2027-04-05"), Math.round((500000 * 0.065 * months) / 12));
  assert.equal(expectedInterest(sip, "2026-11-01"), 0, "market-linked: no rate");
  assert.deepEqual(projectedReturn(sav), { each: true, amount: expectedInterest(sav, "2026-06-01") });
  assert.equal(projectedReturn(sip), null);
});

test("interest due: the latest payout day with nothing recorded since", () => {
  const due = interestDue([sav, fd], [], "2026-09-10");
  assert.deepEqual(
    due.map((d) => [d.inv.id, d.date]),
    [["sav", "2026-09-01"]],
    "FD at maturity isn't listed here",
  );
  const done = [{ id: "x", investment_id: "sav", amount: 1, date: "2026-09-02", kept: false }];
  assert.deepEqual(interestDue([sav], done, "2026-09-10"), []);
  assert.deepEqual(interestDue([sav], [], "2026-11-30"), [], "older than 45 days drops off");
});

test("financial year and interest by month", () => {
  assert.equal(fyStart("2026-11-16"), "2026-04-01");
  assert.equal(fyStart("2027-02-01"), "2026-04-01");
  const rows = [
    { id: "a", investment_id: "sav", amount: 49800, date: "2026-06-01", kept: false },
    { id: "b", investment_id: "sav", amount: 51200, date: "2026-09-01", kept: true },
  ];
  assert.deepEqual(
    interestByMonth(rows, "2026-11-16").map((m) => [m.key, m.amount]),
    [
      ["2026-06", 49800],
      ["2026-07", 0],
      ["2026-08", 0],
      ["2026-09", 51200],
      ["2026-10", 0],
      ["2026-11", 0],
    ],
  );
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
});

test("where interest goes: leftover split, all to goals, all to safe to spend", () => {
  const rule = { carry: 50, savings: 30, goals: [{ goal_id: "g1", share: 20 }] };
  const live = new Set(["g1", "g2"]);
  const left = placeMoney(1000, "leftover", rule, live, rolloverParts);
  assert.equal(left.spend + left.savings + left.goals.reduce((s, g) => s + g.amount, 0), 1000, "every unit placed");
  assert.deepEqual(left.goals, [{ goal_id: "g1", amount: 200 }]);
  assert.deepEqual(placeMoney(1000, "goals", rule, live, rolloverParts).goals, [{ goal_id: "g1", amount: 1000 }]);
  const none = placeMoney(1000, "goals", { carry: 1 }, live, rolloverParts);
  assert.deepEqual(
    none.goals.map((g) => g.amount),
    [500, 500],
    "no goals in the rule: every live goal, equally",
  );
  assert.deepEqual(placeMoney(1000, "spend", rule, live, rolloverParts), { spend: 1000, savings: 0, goals: [] });
});
