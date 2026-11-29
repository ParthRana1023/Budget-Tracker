import test from "node:test";
import assert from "node:assert/strict";
import { CARRY_ALL, leftoverAt, liveGoals, resolveRule, rolloverParts, suggestLimit } from "./rollover.mjs";
import { addDaysStr } from "./cycle.mjs";
import { buildCycleModel } from "./cycleModel.mjs";
import { demoAccount, R } from "./demoAccount.fixture.mjs";

const DEMO = demoAccount();
const live = new Set(["g1", "g2"]);

test("a leftover at 0 or below moves nothing", () => {
  assert.equal(leftoverAt({ safe: -500 }), 0);
  assert.deepEqual(rolloverParts(0, CARRY_ALL, live), { carried: 0, saved: 0, goals: [] });
  assert.deepEqual(rolloverParts(-10, { carry: 5000, savings: 5000 }, live), { carried: 0, saved: 0, goals: [] });
});

test("the parts always add up to the leftover", () => {
  for (let i = 0; i < 500; i++) {
    const leftover = Math.floor(Math.random() * 10_000_000);
    const a = Math.floor(Math.random() * 10001),
      b = Math.floor(Math.random() * (10001 - a)),
      c = Math.floor(Math.random() * (10001 - a - b));
    const rule = {
      carry: a,
      savings: b,
      goals: [
        { goal_id: "g1", share: c },
        { goal_id: "g2", share: 10000 - a - b - c },
      ].filter((g) => g.share > 0),
    };
    const p = rolloverParts(leftover, rule, live);
    assert.equal(p.carried + p.saved + p.goals.reduce((s, g) => s + g.amount, 0), leftover);
    assert.ok(p.goals.every((g) => g.amount > 0));
  }
});

test("the rounding remainder goes into the carry", () => {
  const p = rolloverParts(100, { carry: 0, savings: 3333, goals: [{ goal_id: "g1", share: 6667 }] }, live);
  assert.deepEqual([p.carried, p.saved, p.goals[0].amount], [1, 33, 66]);
});

test("a goal that can't take money any more gives its share to savings", () => {
  const rule = {
    carry: 5000,
    savings: 0,
    goals: [
      { goal_id: "g1", share: 2000 },
      { goal_id: "old", share: 3000 },
    ],
  };
  assert.deepEqual(rolloverParts(10000, rule, live), {
    carried: 5000,
    saved: 3000,
    goals: [{ goal_id: "g1", amount: 2000 }],
  });
  const goals = [
    { id: "main", target_amount: 1000 },
    { id: "sub", target_amount: 1000, parent_id: "main" },
    { id: "done", target_amount: 1000, saved_before: 600 },
    { id: "open", target_amount: 1000 },
  ];
  assert.deepEqual(
    [...liveGoals(goals, [{ goal_id: "done", amount: 400 }])],
    ["sub", "open"],
    "no main goals, none reached",
  );
});

test("rule order: this cycle's review, then the last one, then carry it all", () => {
  const review = { rule: { carry: 0, savings: 10000 } },
    last = { rule: { carry: 5000, savings: 5000 } };
  assert.deepEqual(resolveRule(review, last), { rule: review.rule, source: "review" });
  assert.deepEqual(resolveRule(null, last), { rule: last.rule, source: "last" });
  assert.deepEqual(resolveRule(null, null), { rule: CARRY_ALL, source: "default" });
});

test("a carry lowers the old cycle's safe to spend and raises the new one's", () => {
  const before = buildCycleModel(DEMO);
  const start = DEMO.period.startStr,
    end = DEMO.period.endStr;
  const carryIn = { id: "c1", type: "carry_over", amount: 2000 * R, date: addDaysStr(start, -1), counts_from: start };
  const carryOut = { id: "c2", type: "carry_over", amount: 500 * R, date: end, counts_from: addDaysStr(end, 1) };
  const m = buildCycleModel({ ...DEMO, transactions: [...DEMO.transactions, carryIn, carryOut] });
  assert.equal(m.carryIn, 2000 * R);
  assert.equal(m.carryOut, 500 * R);
  assert.equal(m.safe - before.safe, 1500 * R);
  // A carry alone (no salary logged yet) is already safe to spend.
  const bare = buildCycleModel({ ...DEMO, categories: [], transactions: [carryIn], settings: null });
  assert.equal(bare.safe, 2000 * R);
});

test("rollover savings are counted outside the savings target", () => {
  const before = buildCycleModel(DEMO);
  const saved = { id: "r1", type: "savings_transfer", amount: 1000 * R, date: DEMO.today, source: "rollover" };
  const m = buildCycleModel({ ...DEMO, transactions: [...DEMO.transactions, saved] });
  assert.equal(before.safe - m.safe, 1000 * R, "not absorbed by max(target, saved)");
});

test("limit suggestions: raise when over, lower only when well under", () => {
  const step = 50000; // ₹500
  const mid = { daysElapsed: 15, totalDays: 30 };
  assert.equal(suggestLimit(1_000_000, 600_000, mid, step), 1_300_000, "1,200,000 projected × 1.05, up to ₹500");
  assert.equal(suggestLimit(1_000_000, 200_000, mid, step), 700_000, "never under 70% of the limit");
  assert.equal(suggestLimit(1_000_000, 0, mid, step), null, "no spend: no change");
  assert.equal(suggestLimit(1_000_000, 100_000, { daysElapsed: 5, totalDays: 30 }, step), null, "too early");
  assert.equal(suggestLimit(1_000_000, 400_000, mid, step), null, "80% projected: fine as it is");
  assert.equal(suggestLimit(0, 400_000, mid, step), null, "no limit");
});
