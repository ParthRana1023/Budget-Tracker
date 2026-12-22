import test from "node:test";
import assert from "node:assert/strict";
import { usualSpend, whatIf } from "./whatIf.mjs";
import { planAheadHistory } from "./reports.mjs";

const settings = { month_start_day: 1, take_home_pay: 100000, savings_pct: 20 };
const today = "2026-11-15";
const period = { startStr: "2026-11-01", endStr: "2026-11-30" };
const eat = (date, amount, extra = {}) => ({ type: "expense", category_id: "eat", amount, date, ...extra });
const entries = [
  eat("2026-08-01", 1000),
  eat("2026-09-05", 968),
  eat("2026-10-05", 800),
  eat("2026-10-20", 200),
  eat("2026-10-21", 5000, { trip_id: "goa" }), // trips don't count
  eat("2026-07-05", 9999), // older than 3 cycles
  eat("2026-11-03", 700), // this cycle: not usual yet
  ...["08", "09", "10"].flatMap((month) =>
    ["01", "06", "11", "16", "21", "26"].map((day) => ({ type: "income", date: `2026-${month}-${day}` })),
  ),
];
const loan = {
  id: "l",
  name: "Car",
  principal: 300000,
  rate: 10,
  tenure_months: 36,
  start_date: "2026-01-10",
  paid_before: 10,
};
const goals = [
  { id: "g1", name: "Bike", remaining: 12000, target: "2027-06-01" },
  { id: "g2", name: "Done", remaining: 0, target: "2027-01-01" },
  { id: "g3", name: "Laptop", remaining: 8000, target: "2027-03-01" },
];
// Pay 1,00,000, save first 20%, fixed bills 30,000: 50,000 planned a cycle. 19,000 a month goes to
// investments, so goals get 1,000.
const input = {
  settings,
  entries,
  today,
  period,
  safe: 30000,
  fixed: 30000,
  investMonthly: 19000,
  debts: [loan],
  payments: [],
  goals,
  netWorthNow: 100000,
};

test("usualSpend: comparable finished cycles normalized to the next cycle, with trips left out", () => {
  const history = planAheadHistory({
    transactions: entries,
    settings,
    categories: [],
    recurringItems: [],
    today,
    next: { startStr: "2026-12-01", totalDays: 31 },
  });
  assert.equal(usualSpend("eat", history), 1000);
  assert.equal(usualSpend("none", history), 0);
});

test("no levers: after equals before; goals fill by target date, tagged against it", () => {
  const r = whatIf(input);
  assert.deepEqual(r.safe.now, { before: 30000, after: 30000 });
  assert.deepEqual(r.safe.next, { before: 50000, after: 50000, month: "2026-12" });
  assert.equal(r.safe.overRoom, false);
  assert.equal(r.netWorth12.before, r.netWorth12.after);
  assert.equal(r.debtFree.before, r.debtFree.after);
  assert.equal(r.debtFree.monthsSooner, 0);
  // Finished goals left out; the Laptop (due first) fills first.
  assert.deepEqual(
    r.goals.map((g) => [g.name, g.before, g.after, g.monthsLate]),
    [
      ["Laptop", "2027-07", "2027-07", 4],
      ["Bike", "2028-07", "2028-07", 13],
    ],
  );
  assert.equal(r.goalsSooner, 0);
});

test("cut toward goals: less safe to spend, goals sooner; spent elsewhere changes nothing", () => {
  const r = whatIf(input, { cut: { categoryId: "eat", pct: 30, toGoals: true } });
  assert.equal(r.cut.freed, 300);
  assert.equal(r.safe.next.after, 49700);
  assert.equal(r.goals[0].after, "2027-06");
  assert.equal(r.goalsSooner, r.goals[1].monthsSooner);
  assert.ok(r.goalsSooner >= 1);
  assert.equal(r.netWorth12.after - r.netWorth12.before, 12 * 300);
  const elsewhere = whatIf(input, { cut: { categoryId: "eat", pct: 30 } });
  assert.equal(elsewhere.safe.next.after, 50000);
  assert.equal(elsewhere.netWorth12.after, elsewhere.netWorth12.before);
});

test("save first: next cycle's safe to spend and goal dates; this cycle stays live", () => {
  const r = whatIf(input, { saveFirst: { pct: 30 } });
  assert.equal(r.safe.now.after, 30000);
  assert.equal(r.safe.next.after, 40000);
  assert.equal(r.goals[0].after, "2026-12"); // 11,000 a month to goals
  assert.equal(r.goals[1].after, "2027-01");
  assert.equal(r.goals[0].monthsLate, -3);
  assert.equal(r.netWorth12.after - r.netWorth12.before, 12 * 10000);
  assert.equal(whatIf(input, { saveFirst: { amount: 15000 } }).safe.next.after, 55000);
});

test("salary: from the chosen month; the later cycle shows it", () => {
  const r = whatIf(input, { salary: { amount: 120000, from: "2027-01" } });
  assert.equal(r.safe.next.after, 50000); // December is before the raise
  assert.deepEqual(r.safe.later, { month: "2027-01", after: 66000 });
  assert.equal(r.netWorth12.after - r.netWorth12.before, 11 * 4000);
});

test("one-off purchase: off this cycle or next, and off net worth; too big is over room", () => {
  const now = whatIf(input, { oneOff: { amount: 5000, when: "this" } });
  assert.equal(now.safe.now.after, 25000);
  assert.equal(now.safe.next.after, 50000);
  assert.equal(now.netWorth12.after - now.netWorth12.before, -5000);
  const next = whatIf(input, { oneOff: { amount: 5000, when: "next" } });
  assert.equal(next.safe.now.after, 30000);
  assert.equal(next.safe.next.after, 45000);
  assert.equal(whatIf(input, { oneOff: { amount: 60000, when: "next" } }).safe.overRoom, true);
});

test("extra loan payment: on top of the saved plan; debt-free sooner, less interest", () => {
  const withPlan = { ...input, settings: { ...settings, payoff_extra: 2000 } };
  const r = whatIf(withPlan, { extraDebt: 5000 });
  assert.ok(r.debtFree.monthsSooner > 0);
  assert.ok(r.debtFree.interestSaved > 0);
  assert.equal(r.safe.next.before, 48000); // the saved plan's extra comes off already
  assert.equal(r.safe.next.after, 43000);
  assert.ok(r.netWorth12.after > r.netWorth12.before);
});

test("net worth unknown stays unknown; no loans: no debt-free card, extra ignored", () => {
  const r = whatIf({ ...input, netWorthNow: null, debts: [] }, { extraDebt: 1000 });
  assert.deepEqual(r.netWorth12, { before: null, after: null });
  assert.equal(r.debtFree, null);
  assert.equal(r.safe.next.after, 50000);
});
