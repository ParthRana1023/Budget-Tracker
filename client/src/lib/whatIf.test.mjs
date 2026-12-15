import test from "node:test";
import assert from "node:assert/strict";
import { usualSpend, whatIf } from "./whatIf.mjs";

const settings = { month_start_day: 1, take_home_pay: 100000, savings_pct: 20 };
const today = "2026-11-15";
const period = { startStr: "2026-11-01", endStr: "2026-11-30" };
const eat = (date, amount, extra = {}) => ({ type: "expense", category_id: "eat", amount, date, ...extra });
const entries = [
  eat("2026-08-05", 1000),
  eat("2026-09-05", 1000),
  eat("2026-10-05", 800),
  eat("2026-10-20", 200),
  eat("2026-10-21", 5000, { trip_id: "goa" }), // trips don't count
  eat("2026-07-05", 9999), // older than 3 cycles
  eat("2026-11-03", 700), // this cycle: not usual yet
];
const loan = { id: "l", name: "Car", principal: 300000, rate: 10, tenure_months: 36, start_date: "2026-01-10" };
const goals = [
  { id: "g1", name: "Bike", remaining: 12000, monthlyPace: 1000 },
  { id: "g2", name: "Done", remaining: 0, monthlyPace: 500 },
];
const input = { settings, entries, today, period, safe: 30000, debts: [loan], goals, netWorthNow: 100000 };

test("usualSpend: average of the last 3 finished cycles, trips left out", () => {
  assert.equal(usualSpend("eat", entries, settings, today), 1000);
  assert.equal(usualSpend("none", entries, settings, today), 0);
});

test("no levers: after equals before everywhere", () => {
  const r = whatIf(input);
  for (const k of ["safeThisCycle", "netWorth12"]) assert.equal(r[k].before, r[k].after, k);
  assert.deepEqual(r.perCycle.saved.before, r.perCycle.saved.after);
  assert.deepEqual(r.perCycle.spend.before, r.perCycle.spend.after);
  assert.equal(r.debtFree.before, r.debtFree.after);
  assert.equal(r.debtFree.monthsSooner, 0);
  assert.equal(r.goals.length, 1); // finished goals left out
  assert.equal(r.goals[0].before, r.goals[0].after);
});

test("cutting a category saves its share of the usual and brings goals forward", () => {
  const r = whatIf(input, { cut: [{ categoryId: "eat", pct: 30 }] });
  assert.equal(r.freed, 300);
  assert.deepEqual(r.perCycle.saved, { before: 20000, after: 20300 });
  assert.equal(r.safeThisCycle.after, 30000);
  assert.equal(r.netWorth12.after - r.netWorth12.before, 12 * 300);
  assert.ok(r.goals[0].monthsSooner > 0);
});

test("save first: applies this cycle; goals get the extra", () => {
  const r = whatIf(input, { saveFirst: { pct: 30 } });
  assert.equal(r.safeThisCycle.after, 20000);
  assert.deepEqual(r.perCycle.saved, { before: 20000, after: 30000 });
  assert.equal(r.goals[0].before, "2027-11"); // 12 months at 1,000
  assert.equal(r.goals[0].after, "2027-01"); // 12,000 at 11,000 a month: 2 months
  const amt = whatIf(input, { saveFirst: { amount: 15000 } });
  assert.equal(amt.safeThisCycle.after, 35000);
});

test("salary: from the next cycle; only the saved part adds to net worth", () => {
  const r = whatIf(input, { salary: 120000 });
  assert.equal(r.safeThisCycle.after, 30000);
  assert.deepEqual(r.perCycle.saved, { before: 20000, after: 24000 });
  assert.deepEqual(r.perCycle.spend, { before: 80000, after: 96000 });
  assert.equal(r.netWorth12.after - r.netWorth12.before, 12 * 4000);
});

test("one-off purchase: off this cycle only when in it; off net worth within a year", () => {
  const now = whatIf(input, { oneOff: { amount: 5000, date: "2026-11-20" } });
  assert.equal(now.safeThisCycle.after, 25000);
  assert.equal(now.netWorth12.after - now.netWorth12.before, -5000);
  const later = whatIf(input, { oneOff: { amount: 5000, date: "2027-03-01" } });
  assert.equal(later.safeThisCycle.after, 30000);
  assert.equal(later.netWorth12.after - later.netWorth12.before, -5000);
  const far = whatIf(input, { oneOff: { amount: 5000, date: "2028-01-01" } });
  assert.equal(far.netWorth12.after, far.netWorth12.before);
});

test("extra loan payment: debt-free sooner, less interest, out of spending money", () => {
  const r = whatIf(input, { extraDebt: 5000 });
  assert.ok(r.debtFree.monthsSooner > 0);
  assert.ok(r.debtFree.interestSaved > 0);
  assert.equal(r.safeThisCycle.after, 25000);
  assert.equal(r.perCycle.spend.after, 75000);
  assert.equal(r.netWorth12.after - r.netWorth12.before, 12 * 5000);
});

test("net worth unknown stays unknown; no loans: debt-free today, nothing saved", () => {
  const r = whatIf({ ...input, netWorthNow: null, debts: [] }, { extraDebt: 1000 });
  assert.deepEqual(r.netWorth12, { before: null, after: null });
  assert.deepEqual([r.debtFree.before, r.debtFree.after], [today, today]);
  assert.equal(r.debtFree.interestSaved, 0);
});
