import test from "node:test";
import assert from "node:assert/strict";
import { planFor, saveFirstAmount } from "./plan.mjs";

const rows = [
  { field: "salary", to_value: 7800000, applies: "start", effective_from: "2026-09-10" },
  { field: "save_pct", to_value: 15, applies: "start", effective_from: "2026-09-10" },
  // 1 Nov cycle: save-first raised for that cycle ("now").
  { field: "save_pct", to_value: 20, applies: "now", effective_from: "2026-11-01", created_at: "2026-11-05T09:00:00Z" },
  // Salary rise from the next cycle; first chose 90,000, then changed it to 85,000.
  {
    field: "salary",
    to_value: 9000000,
    applies: "next",
    effective_from: "2026-12-01",
    superseded_at: "2026-11-20T00:00:00Z",
  },
  {
    field: "salary",
    to_value: 8500000,
    applies: "next",
    effective_from: "2026-12-01",
    created_at: "2026-11-20T00:00:00Z",
  },
];
const settings = { take_home_pay: 8500000, savings_pct: 20, plan_changes: rows };

test("each cycle uses the plan in force at its start", () => {
  assert.deepEqual(
    planFor(settings, "2026-10-01"),
    { take_home_pay: 7800000, savings_pct: 15, savings_amount: null },
    "before any change",
  );
  assert.deepEqual(
    planFor(settings, "2026-11-01"),
    { take_home_pay: 7800000, savings_pct: 20, savings_amount: null },
    "'now' applies to its own cycle",
  );
  assert.deepEqual(
    planFor(settings, "2026-12-01"),
    { take_home_pay: 8500000, savings_pct: 20, savings_amount: null },
    "superseded change ignored",
  );
});

test("no plan history: the settings columns", () => {
  assert.deepEqual(planFor({ take_home_pay: 100, savings_pct: 30, savings_amount: null }, "2026-11-01"), {
    take_home_pay: 100,
    savings_pct: 30,
    savings_amount: null,
  });
  assert.deepEqual(planFor(null, "2026-11-01"), { take_home_pay: null, savings_pct: null, savings_amount: null });
});

test("save first as a fixed amount: from its cycle on, and back to % of salary", () => {
  const rows = [
    { field: "salary", to_value: 10000000, applies: "start", effective_from: "2026-09-01" },
    { field: "save_pct", to_value: 20, applies: "start", effective_from: "2026-09-01" },
    { field: "save_amt", to_value: null, applies: "start", effective_from: "2026-09-01" },
    // Fixed ₹15,000 from the 1 Nov cycle, then back to % of salary from 1 Dec.
    {
      field: "save_amt",
      from_value: null,
      to_value: 1500000,
      applies: "next",
      effective_from: "2026-11-01",
      created_at: "2026-10-20T00:00:00Z",
    },
    {
      field: "save_amt",
      from_value: 1500000,
      to_value: null,
      applies: "next",
      effective_from: "2026-12-01",
      created_at: "2026-11-20T00:00:00Z",
    },
  ];
  const s = { take_home_pay: 10000000, savings_pct: 20, savings_amount: null, plan_changes: rows };
  assert.equal(planFor(s, "2026-10-01").savings_amount, null, "chosen for next cycle: not this one");
  assert.equal(saveFirstAmount(planFor(s, "2026-10-01")), 2000000, "20% of ₹1,00,000");
  assert.equal(planFor(s, "2026-11-01").savings_amount, 1500000);
  assert.equal(saveFirstAmount(planFor(s, "2026-11-01")), 1500000, "same whatever the pay");
  assert.equal(planFor(s, "2026-12-01").savings_amount, null, "back to % of salary");
  // No history: the settings column.
  assert.equal(saveFirstAmount({ take_home_pay: 10000000, savings_pct: 20, savings_amount: 700000 }), 700000);
});
