import test from "node:test";
import assert from "node:assert/strict";
import { dueCount, dueDate, emiFor, emiOf, outstanding, payoff, payoffPlan, schedule, startFor } from "./debts.mjs";
import { buildCycleModel } from "./cycleModel.mjs";
import { debtBreakdown } from "./debtBreakdown.mjs";
import { getPeriodRange } from "./periods.mjs";

const L = 100; // minor units per rupee
// ₹10 lakh at 9% for 20 years: banks quote an EMI of ₹8,997.26.
const home = { id: "h", name: "Home", principal: 10_00_000 * L, rate: 9, tenure_months: 240, start_date: "2026-01-10" };
const pay = (date, prepaid = 0, debt_id = "h") => ({ debt_id, date, amount: 899726, prepaid });

test("the cycle breakdown groups card debt, unpaid EMIs and logged loan payments without counting them twice", () => {
  const period = getPeriodRange(new Date(2026, 10, 20));
  const today = "2026-11-20";
  const categories = [{ id: "fixed", name: "Bills and EMIs", type: "fixed", monthly_limit: 300 }];
  const recurringItems = [
    { id: "emi", type: "expense", category_id: "fixed", day_of_month: 25, amount: 150, active: true },
  ];
  const expense = (id, amount, extra = {}) => ({ id, amount, type: "expense", date: today, ...extra });
  const transactions = [
    expense("bills", 80, { category_id: "fixed" }),
    expense("fixed-loan", 30, { category_id: "fixed", debt_id: "paid" }),
    expense("extra-loan", 20, { debt_id: "paid" }),
    expense("groceries", 50),
  ];
  const model = buildCycleModel({
    settings: null,
    categories,
    recurringItems,
    transactions,
    period,
    today,
    cardDebtCarry: 50,
  });
  const debts = [{ ...home, recurring_item_id: "emi" }];
  const breakdown = debtBreakdown({ model, debts, recurringItems, period, today });
  assert.deepEqual(breakdown, { bills: 120, unpaidBills: 40, debt: 250, spent: 50, unpaidSpent: 0 });
  assert.equal(breakdown.bills + breakdown.debt + breakdown.spent, model.bar.bills + model.bar.spent);
});

test("the dashboard shades only unpaid card charges included in this cycle's Spent total", () => {
  const today = "2026-11-20";
  const period = getPeriodRange(new Date(2026, 10, 20));
  const categories = [{ id: "rent", name: "Rent", type: "fixed", monthly_limit: 300 }];
  const card = { id: "card", name: "Main card", statement_day: 1, due_day: 25, opening_balance: 500 };
  const otherCard = { ...card, id: "another", opening_balance: 2000 };
  const expense = (id, amount, date, extra = {}) => ({ id, amount, date, type: "expense", ...extra });
  const onCard = { payment_method: "credit_card", card_id: "card" };
  const charges = [
    expense("old", 100, "2026-10-25", onCard),
    expense("groceries", 150, "2026-11-05", { ...onCard, shares: { Alex: 50 } }),
    expense("rent", 300, "2026-11-08", { ...onCard, category_id: "rent" }),
    expense("cash", 200, "2026-11-10"),
  ];
  const breakdown = (paid) => {
    const transactions = [
      ...charges,
      { id: "payment", date: today, amount: paid, type: "card_payment", card_id: "card" },
    ];
    const model = buildCycleModel({ settings: null, categories, recurringItems: [], transactions, period, today });
    return debtBreakdown({
      model,
      debts: [],
      recurringItems: [],
      period,
      today,
      transactions,
      cards: [card, otherCard],
    });
  };
  assert.equal(breakdown(600).unpaidSpent, 100, "older balances and fixed bills do not enter Spent");
  const partial = breakdown(675);
  assert.equal(partial.spent, 300);
  assert.equal(partial.unpaidSpent, 50, "a partial payment reduces the unpaid share of the split purchase");
  const paid = breakdown(1050);
  assert.equal(paid.spent, 300);
  assert.equal(paid.unpaidSpent, 0, "the other card's old debt does not replace the paid spending");
});

test("emiFor matches the bank figure and handles 0%", () => {
  assert.equal(emiFor(home.principal, 9, 240), 899726);
  assert.equal(emiFor(120_000, 0, 12), 10_000);
  assert.equal(emiFor(100_000, 0, 3), 33_334); // rounded up so the loan clears
  assert.equal(emiOf({ ...home, emi: 900000 }), 900000);
});

test("schedule runs the full tenure and ends at 0; startFor and dueCount", () => {
  const rows = schedule(home);
  assert.equal(rows.length, 240);
  assert.equal(rows[0].date, "2026-02-10");
  assert.equal(rows[0].interest, 750000); // 0.75% (9% / 12) of ₹10L
  assert.equal(rows.at(-1).balance, 0);
  assert.ok(rows.at(-1).emi <= 899726);
  assert.ok(rows.every((r) => !r.logged));
  assert.equal(startFor("2026-02-10"), "2026-01-10");
  assert.equal(dueCount(home, "2026-02-09"), 0);
  assert.equal(dueCount(home, "2026-12-10"), 11);
});

test("outstanding counts only logged EMIs: 0 before start, full until one is logged", () => {
  assert.equal(outstanding(home, [], "2026-01-05"), 0);
  assert.equal(outstanding(home, [], "2026-02-01"), home.principal);
  // Due on 10 Feb but not logged: still the full amount.
  assert.equal(outstanding(home, [], "2026-03-01"), home.principal);
  assert.equal(outstanding(home, [pay("2026-02-11")], "2026-03-01"), home.principal - (899726 - 750000));
  assert.equal(outstanding(home, [pay("2026-02-11")], "2026-02-10"), home.principal); // paid the day after
  // EMIs paid before tracking count from their due dates.
  const old = { ...home, paid_before: 2 };
  assert.equal(outstanding(old, [], "2026-02-15"), schedule(old)[0].balance);
  assert.equal(outstanding(old, [], "2026-06-01"), schedule(old)[1].balance);
  assert.equal(outstanding({ ...home, closed_on: "2030-01-01" }, [], "2030-06-01"), 0);
});

test("a prepayment shortens the loan and keeps the EMI", () => {
  const today = "2027-03-01";
  const base = { ...home, paid_before: 11 };
  const plain = payoff(base, [pay("2027-01-12")], today);
  const pre = payoff(base, [pay("2027-01-12", 2_00_000 * L)], today);
  assert.equal(pre.emi, plain.emi);
  assert.equal(pre.logged, 12);
  // Less interest after the prepayment, so the same EMI clears more than ₹2L extra.
  assert.ok(pre.left <= plain.left - 2_00_000 * L);
  assert.ok(pre.monthsLeft < plain.monthsLeft - 30);
  assert.ok(pre.interestLeft < plain.interestLeft);
  assert.equal(schedule(base, [pay("2027-01-12", 2_00_000 * L)])[11].paidOn, "2027-01-12");
});

test("late: the next unlogged EMI's date has come", () => {
  const e = [pay("2026-02-10"), pay("2026-03-10")];
  const p = payoff(home, e, "2026-04-09");
  assert.equal(p.nextDue, "2026-04-10");
  assert.equal(p.late, false);
  assert.equal(payoff(home, e, "2026-04-10").late, true);
  // Logging catches up in order, even when paid late.
  assert.equal(payoff(home, [...e, pay("2026-04-20")], "2026-04-20").late, false);
});

test("payoff: closed, not started, and an EMI that never clears the interest", () => {
  const closed = payoff({ ...home, closed_on: "2027-01-01" }, [], "2027-02-01");
  assert.equal(closed.left, 0);
  assert.equal(closed.paidPct, 100);
  assert.equal(closed.nextDue, null);
  assert.equal(closed.done, true);

  const later = payoff(home, [], "2025-12-01");
  assert.equal(later.left, home.principal);
  assert.equal(later.paidPct, 0);
  assert.equal(later.nextDue, "2026-02-10");
  assert.equal(later.late, false);

  const stuck = payoff({ ...home, emi: 700000 }, [], "2026-06-01");
  assert.equal(stuck.monthsLeft, null);
  assert.equal(stuck.endDate, null);
  assert.equal(stuck.interestLeft, null);
  assert.equal(stuck.nextDue, "2026-02-10");
});

test("payoff: paid off once every EMI is logged", () => {
  const p = payoff({ ...home, paid_before: 240 }, [], dueDate(home, 240));
  assert.equal(p.left, 0);
  assert.equal(p.monthsLeft, 0);
  assert.equal(p.nextDue, null);
  assert.equal(p.done, true);
});

test("payoffPlan: one loan, no extra = baseline, from what's left after logged EMIs", () => {
  const p = payoffPlan([{ ...home, paid_before: 5 }], [], "2026-07-01", 0);
  assert.equal(p.monthsSaved, 0);
  assert.equal(p.interestSaved, 0);
  assert.equal(p.months, 235);
  assert.ok(p.repaid12 > 0 && p.repaid12 === p.baseline.repaid12);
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
  assert.ok(snow.order[0].was >= snow.order[0].endDate);
  assert.ok(ava.debtFreeDate < ava.baseline.debtFreeDate);
  assert.ok(ava.repaid12 > none.repaid12);
});

test("payoffPlan skips closed and future loans", () => {
  const future = { ...home, id: "f", start_date: "2030-01-01" };
  const closed = { ...home, id: "x", closed_on: "2026-05-01" };
  const p = payoffPlan([future, closed], [], "2026-07-01", 1000);
  assert.equal(p.order.length, 0);
  assert.equal(p.months, 0);
});
