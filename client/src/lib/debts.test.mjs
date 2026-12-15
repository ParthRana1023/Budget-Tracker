import test from "node:test";
import assert from "node:assert/strict";
import { dueDate, emiFor, emiOf, missedEmis, outstanding, payoff, payoffPlan, schedule } from "./debts.mjs";

const L = 100; // minor units per rupee
// ₹10 lakh at 9% for 20 years: banks quote an EMI of ₹8,997.26.
const home = { id: "h", name: "Home", principal: 10_00_000 * L, rate: 9, tenure_months: 240, start_date: "2026-01-10" };
const pay = (date, amount, debt_id = "h") => ({ type: "expense", amount, date, debt_id });

test("emiFor matches the bank figure and handles 0%", () => {
  assert.equal(emiFor(home.principal, 9, 240), 899726);
  assert.equal(emiFor(120_000, 0, 12), 10_000);
  assert.equal(emiFor(100_000, 0, 3), 33_334); // rounded up so the loan clears
  assert.equal(emiOf({ ...home, emi: 900000 }), 900000);
});

test("schedule runs the full tenure and ends at 0", () => {
  const rows = schedule(home);
  assert.equal(rows.length, 240);
  assert.equal(rows[0].date, "2026-02-10");
  assert.equal(rows[0].interest, 750000); // 0.75% (9% / 12) of ₹10L
  assert.equal(rows.at(-1).balance, 0);
  assert.ok(rows.at(-1).emi <= 899726);
});

test("outstanding: full before the first EMI, 0 before start and once closed", () => {
  assert.equal(outstanding(home, [], "2026-01-05"), 0);
  assert.equal(outstanding(home, [], "2026-02-01"), home.principal);
  assert.equal(outstanding(home, [], "2026-02-10"), home.principal - (899726 - 750000));
  assert.equal(outstanding({ ...home, closed_on: "2030-01-01" }, [], "2030-06-01"), 0);
});

test("a prepayment shortens the loan and keeps the EMI", () => {
  const today = "2027-03-01";
  const plain = payoff(home, [], today);
  const pre = payoff(home, [pay("2027-01-12", 899726 + 2_00_000 * L)], today);
  assert.equal(pre.emi, plain.emi);
  // Less interest after the prepayment, so the same EMI clears more than ₹2L extra.
  assert.ok(pre.left < plain.left - 2_00_000 * L);
  assert.ok(pre.monthsLeft < plain.monthsLeft - 30);
  assert.ok(pre.interestLeft < plain.interestLeft);
});

test("payments map to the nearest EMI date", () => {
  // Paid two days early for EMI 3 (10 Apr): no extra, nothing missed.
  const e = [pay("2026-02-10", 899726), pay("2026-03-10", 899726), pay("2026-04-08", 899726)];
  assert.deepEqual(missedEmis(home, e, "2026-04-20"), []);
  assert.equal(
    schedule(home, e)
      .slice(0, 3)
      .reduce((s, r) => s + r.extra, 0),
    0,
  );
});

test("missed EMIs are flagged only once payments are logged, after the grace days", () => {
  assert.deepEqual(missedEmis(home, [], "2026-09-01"), []);
  const e = [pay("2026-02-10", 899726), pay("2026-03-10", 899726)];
  assert.deepEqual(missedEmis(home, e, "2026-04-14"), []); // 4 days after 10 Apr
  assert.deepEqual(missedEmis(home, e, "2026-04-16"), ["2026-04-10"]);
  // A short payment counts as missed too.
  assert.deepEqual(missedEmis(home, [...e, pay("2026-04-10", 500000)], "2026-04-16"), ["2026-04-10"]);
});

test("payoff: closed, not started, and an EMI that never clears the interest", () => {
  const closed = payoff({ ...home, closed_on: "2027-01-01" }, [], "2027-02-01");
  assert.equal(closed.left, 0);
  assert.equal(closed.paidPct, 100);
  assert.equal(closed.nextDue, null);

  const later = payoff(home, [], "2025-12-01");
  assert.equal(later.left, home.principal);
  assert.equal(later.paidPct, 0);
  assert.equal(later.nextDue, "2026-02-10");

  const stuck = payoff({ ...home, emi: 700000 }, [], "2026-06-01");
  assert.equal(stuck.monthsLeft, null);
  assert.equal(stuck.endDate, null);
  assert.equal(stuck.interestLeft, null);
  assert.equal(stuck.nextDue, "2026-06-10");
});

test("payoff: paid off on schedule", () => {
  const p = payoff(home, [], dueDate(home, 240));
  assert.equal(p.left, 0);
  assert.equal(p.monthsLeft, 0);
  assert.equal(p.nextDue, null);
});

test("payoffPlan: one loan, no extra = baseline", () => {
  const p = payoffPlan([home], [], "2026-07-01", 0);
  assert.equal(p.monthsSaved, 0);
  assert.equal(p.interestSaved, 0);
  assert.equal(p.months, 235);
});

test("payoffPlan: freed EMIs roll over; extra saves time and interest", () => {
  const car = { id: "c", name: "Car", principal: 5_00_000 * L, rate: 11, tenure_months: 60, start_date: "2026-01-05" };
  const phone = { id: "p", name: "Phone", principal: 60_000 * L, rate: 0, tenure_months: 12, start_date: "2026-06-01" };
  const today = "2026-07-01";
  const loans = [home, car, phone];

  const none = payoffPlan(loans, [], today, 0);
  assert.ok(none.monthsSaved > 0 && none.interestSaved > 0); // the phone and car EMIs go to the home loan

  const ava = payoffPlan(loans, [], today, 10_000 * L, "avalanche");
  assert.ok(ava.monthsSaved > none.monthsSaved);
  const snow = payoffPlan(loans, [], today, 10_000 * L, "snowball");
  assert.ok(ava.monthsSaved > 0 && ava.interestSaved > 0);
  assert.ok(ava.interest <= snow.interest);
  assert.equal(snow.order[0].id, "p"); // smallest balance clears first
  assert.ok(ava.debtFreeDate);
});

test("payoffPlan skips closed and future loans", () => {
  const future = { ...home, id: "f", start_date: "2030-01-01" };
  const closed = { ...home, id: "x", closed_on: "2026-05-01" };
  const p = payoffPlan([future, closed], [], "2026-07-01", 1000);
  assert.equal(p.order.length, 0);
  assert.equal(p.months, 0);
});
