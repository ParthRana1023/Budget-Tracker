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

test("endedCycle: only just after payday", () => {
  assert.equal(endedCycle(settings, "2026-12-01")?.endStr, "2026-11-30");
  assert.equal(endedCycle(settings, "2026-12-04")?.endStr, "2026-11-30", "a missed run catches up");
  assert.equal(endedCycle(settings, "2026-12-05"), null, "older cycles are left alone");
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

  // No review this cycle: last time's split, without its limits.
  const old = { ...review, cycle_end: "2026-10-31" };
  const q = planRollover({ ...base, period, transactions, reviews: [old] });
  assert.equal(q.source, "last");
  assert.deepEqual(q.limits, []);
  // Never chosen: carried in full.
  assert.deepEqual(planRollover({ ...base, period, transactions, reviews: [] }).carried, 1000000);
  // Overspent: nothing to place.
  const over = [...transactions, { id: "tv", type: "expense", amount: 2000000, date: "2026-11-20" }];
  assert.equal(planRollover({ ...base, period, transactions: over, reviews: [] }).leftover, 0);
});
