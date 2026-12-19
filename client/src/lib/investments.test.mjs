import test from "node:test";
import assert from "node:assert/strict";
import {
  addMonths,
  bankMoves,
  dueBetween,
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
  closeTo,
  interestTo,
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

test("a bank check excludes investment starts and closes logged later that day", () => {
  const date = "2026-12-01";
  const loggedAt = `${date}T11:00:00Z`;
  const laterStart = { ...fd, start_date: date, created_at: loggedAt };
  const laterClose = {
    ...fd,
    closed_on: date,
    closed_amount: fd.amount + 1000,
    closed_gain: 1000,
    closed_logged_at: loggedAt,
  };
  assert.equal(bankMoves([laterStart], date, date, `${date}T10:00:00Z`), 0);
  assert.equal(bankMoves([laterClose], date, date, `${date}T10:00:00Z`), 0);
  assert.equal(bankMoves([laterStart], date, date), -fd.amount);
  assert.equal(bankMoves([laterClose], date, date), fd.amount);
});

test("dueBetween: instalments and lump sums due in a period, open investments only", () => {
  assert.deepEqual(
    dueBetween([sip, fd], "2026-12-01", "2026-12-31").map((x) => [x.inv, x.amount]),
    [[sip, 300000]],
    "one SIP instalment on 5 Dec; the FD started in February",
  );
  assert.deepEqual(
    dueBetween([fd], "2026-02-01", "2026-02-28").map((x) => x.amount),
    [20000000],
  );
  assert.deepEqual(dueBetween([{ ...sip, closed_on: "2026-11-20" }], "2026-12-01", "2026-12-31"), []);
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

test("interest placed with Money Split: kept part and where the rest goes", () => {
  assert.deepEqual(interestTo({ keep: 300, savings: 200, "g:a": 500 }), {
    kept: 300,
    spend: 0,
    savings: 200,
    goals: [{ goal_id: "a", amount: 500 }],
  });
  assert.deepEqual(interestTo({ spend: 1000 }), { kept: 0, spend: 1000, savings: 0, goals: [] });
});

test("closing placed with Money Split: the gain fills safe to spend, then goals, then savings", () => {
  // ₹1,000 back with ₹100 gain: 300 to spend, 200 to a goal, 500 to savings.
  assert.deepEqual(closeTo({ spend: 300, "g:a": 200, savings: 500 }, 100), {
    to: { spend: 100, savings: 0, goals: [] },
    moves: { spend: 200, goals: [{ goal_id: "a", amount: 200 }] },
  });
  // A gain bigger than the spend part spills into the goal, then savings.
  assert.deepEqual(closeTo({ spend: 50, "g:a": 30, savings: 920 }, 100), {
    to: { spend: 50, savings: 20, goals: [{ goal_id: "a", amount: 30 }] },
    moves: { spend: 0, goals: [] },
  });
  // All to savings: nothing to move; the gain is saved.
  assert.deepEqual(closeTo({ savings: 1000 }, 0), {
    to: { spend: 0, savings: 0, goals: [] },
    moves: { spend: 0, goals: [] },
  });
});
