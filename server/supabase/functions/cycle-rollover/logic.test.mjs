import test from "node:test";
import assert from "node:assert/strict";
import { endedCycle, planRollover } from "./logic.mjs";

const settings = { month_start_day: 1, take_home_pay: 10000000, savings_pct: 20 };
const base = {
  settings,
  categories: [],
  recurringItems: [],
  goals: [{ id: "trip", target_amount: 5000000 }],
  contributions: [],
};

test("endedCycle: a missed rollover stays eligible beyond payday", () => {
  assert.equal(endedCycle(settings, "2026-12-01")?.endStr, "2026-11-30");
  assert.equal(endedCycle(settings, "2026-12-21")?.endStr, "2026-11-30");
  assert.equal(endedCycle(settings, "2026-12-21", "2026-11-30"), null);
  assert.equal(endedCycle(settings, "2026-12-21", null, "2026-12-03"), null);
});

test("endedCycle: a longer outage catches up in order from the last recorded rollover", () => {
  const today = "2027-02-21";
  const first = endedCycle(settings, today, "2026-11-30");
  assert.equal(first?.endStr, "2026-12-31");
  assert.equal(endedCycle(settings, today, first.endStr)?.endStr, "2027-01-31");
});

test("the payday job keeps money set aside for carried card debt out of the leftover", () => {
  const period = endedCycle(settings, "2026-12-01");
  const cards = [{ id: "visa", name: "Visa", opening_balance: 0, statement_day: 20, due_day: 5 }];
  const transactions = [
    { id: "pay", type: "income", amount: 10000000, date: "2026-11-01" },
    { id: "old", type: "expense", amount: 100000, date: "2026-10-30", payment_method: "credit_card", card_id: "visa" },
    { id: "bill", type: "card_payment", amount: 100000, date: "2026-11-02", card_id: "visa" },
  ];
  const { leftover } = planRollover({ ...base, period, cards, transactions, reviews: [] });
  assert.equal(leftover, 7900000);
});

test("planRollover: the leftover placed by this cycle's review, with its limits", () => {
  const period = endedCycle(settings, "2026-12-01");
  const transactions = [
    { id: "pay", type: "income", amount: 10000000, date: "2026-11-01" },
    { id: "food", type: "expense", amount: 7000000, date: "2026-11-10" },
  ];
  // 1,00,000 − 20% − 70,000 = 10,000 left.
  const review = {
    cycle_end: "2026-11-30",
    rule: { carry: 5000, savings: 2000, goals: [{ goal_id: "trip", share: 3000 }] },
    limits: [{ category_id: "c", monthly_limit: 5 }],
  };
  const p = planRollover({ ...base, period, transactions, reviews: [review] });
  assert.equal(p.leftover, 1000000);
  assert.deepEqual([p.carried, p.saved, p.goals], [500000, 200000, [{ goal_id: "trip", amount: 300000 }]]);
  assert.equal(p.source, "review");
  assert.deepEqual(p.limits, review.limits);

  // Only a choice for this cycle places money at payday.
  const old = { ...review, cycle_end: "2026-10-31" };
  const q = planRollover({ ...base, period, transactions, reviews: [old] });
  assert.equal(q.source, "pending");
  assert.deepEqual(q.limits, []);
  assert.deepEqual([q.carried, q.saved, q.goals], [0, 0, []]);
  assert.equal(planRollover({ ...base, period, transactions, reviews: [] }).source, "pending");
  const limitsOnly = { ...review, allocation_chosen: false };
  const waiting = planRollover({ ...base, period, transactions, reviews: [limitsOnly] });
  assert.equal(waiting.source, "pending");
  assert.deepEqual(waiting.limits, review.limits);
  // Overspent: nothing to place.
  const over = [...transactions, { id: "tv", type: "expense", amount: 2000000, date: "2026-11-20" }];
  const empty = planRollover({ ...base, period, transactions: over, reviews: [] });
  assert.equal(empty.leftover, 0);
  assert.equal(empty.source, "default");
});

test("planRollover: a change to the cycle before, after its payday, moves this leftover (v5 0b)", () => {
  const period = endedCycle(settings, "2026-12-01");
  const october = [{ id: "oct-pay", type: "income", amount: 10000000, date: "2026-10-01" }];
  const transactions = [
    ...october,
    { id: "pay", type: "income", amount: 10000000, date: "2026-11-01" },
    { id: "food", type: "expense", amount: 7000000, date: "2026-11-10" },
  ];
  const lateOct = { id: "late", type: "expense", amount: 400000, date: "2026-10-20" };
  // Same as at October's payday: 10,000 left, as before.
  assert.equal(
    planRollover({ ...base, period, transactions, reviews: [], earlierAtPayday: october }).leftover,
    1000000,
  );
  // 4,000 spent in October after its payday comes out of November's leftover.
  const p = planRollover({
    ...base,
    period,
    transactions: [...transactions, lateOct],
    reviews: [],
    earlierAtPayday: october,
  });
  assert.equal(p.leftover, 600000);
  // October never had a payday: nothing moves.
  assert.equal(
    planRollover({ ...base, period, transactions: [...transactions, lateOct], reviews: [] }).leftover,
    1000000,
  );
});
