import test from "node:test";
import assert from "node:assert/strict";
import { withCycleLimits } from "./cycleLimits.mjs";
import { buildCycleModel } from "./cycleModel.mjs";
import { demoAccount, R } from "./demoAccount.fixture.mjs";

const cats = [
  { id: "shop", monthly_limit: 6000 },
  { id: "fuel", monthly_limit: "4000" },
];

test("withCycleLimits: only that cycle's override, marked with the usual limit", () => {
  const limits = [
    { category_id: "shop", cycle_start: "2026-12-01", monthly_limit: 9000 },
    { category_id: "fuel", cycle_start: "2027-01-01", monthly_limit: 1 },
  ];
  assert.deepEqual(withCycleLimits(cats, limits, "2026-12-01"), [
    { id: "shop", monthly_limit: 9000, cycle_only: true, base_limit: 6000 },
    { id: "fuel", monthly_limit: "4000" },
  ]);
  assert.equal(withCycleLimits(cats, limits, "2026-11-01"), cats, "no override: the same array");
  assert.equal(withCycleLimits(cats, null, "2026-12-01"), cats);
});

test("the cycle model uses the one-cycle limit for its own cycle only", () => {
  const DEMO = demoAccount();
  const plain = buildCycleModel(DEMO);
  const start = DEMO.period.startStr;
  const dine = (m) => m.flex.find((c) => c.id === "dine");
  const once = buildCycleModel({
    ...DEMO,
    cycleLimits: [{ category_id: "dine", cycle_start: start, monthly_limit: 9000 * R }],
  });
  assert.equal(Number(dine(once).monthly_limit), 9000 * R);
  assert.equal(dine(once).cycle_only, true);
  assert.equal(once.flexBudget - plain.flexBudget, (9000 - 5000) * R);
  const other = buildCycleModel({
    ...DEMO,
    cycleLimits: [{ category_id: "dine", cycle_start: "2027-01-01", monthly_limit: 1 }],
  });
  assert.equal(other.flexBudget, plain.flexBudget);
});
