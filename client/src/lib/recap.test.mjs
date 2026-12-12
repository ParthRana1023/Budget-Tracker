import test from "node:test";
import assert from "node:assert/strict";
import { recap, recapList, recapPeriod } from "./recap.mjs";

// Payday on the 1st: cycles are calendar months. Weeks start on Monday. Today is 12 Dec 2026.
const SETTINGS = { month_start_day: 1, plan_changes: [], week_start: 1 };
const CATS = [
  { id: "food", name: "Food", type: "flexible" },
  { id: "fun", name: "Fun", type: "flexible" },
  { id: "rent", name: "Rent", type: "fixed" },
];
const TODAY = "2026-12-12";
let n = 0;
const tx = (type, date, amount, over = {}) => ({ id: `t${++n}`, type, date, amount, ...over });
const ex = (date, amount, category_id = "food", over = {}) => tx("expense", date, amount, { category_id, ...over });
const run = (key, transactions, over = {}) =>
  recap({
    period: /** @type {any} */ (recapPeriod(key, SETTINGS)),
    transactions,
    categories: CATS,
    settings: SETTINGS,
    today: TODAY,
    ...over,
  });

test("recapPeriod reads cycle and year keys, and refuses anything else", () => {
  assert.deepEqual(recapPeriod("cycle-2026-11-01", SETTINGS), {
    key: "cycle-2026-11-01",
    kind: "cycle",
    start: "2026-11-01",
    end: "2026-11-30",
    label: "November 2026",
    previous: { start: "2026-10-01", end: "2026-10-31" },
  });
  assert.equal(recapPeriod("year-2025", SETTINGS)?.end, "2025-12-31");
  assert.equal(recapPeriod("year-2025", SETTINGS)?.previous.start, "2024-01-01");
  assert.equal(recapPeriod("cycle-2026-11-05", SETTINGS), null, "not a cycle's first day");
  assert.equal(recapPeriod("cycle-2026-13-01", SETTINGS), null);
  assert.equal(recapPeriod("../etc", SETTINGS), null);
});

test("saved, savings rate and the change from the cycle before", () => {
  const r = run("cycle-2026-11-01", [
    tx("income", "2026-10-01", 1000000),
    tx("savings_transfer", "2026-10-01", 100000),
    tx("income", "2026-11-01", 1000000),
    tx("savings_transfer", "2026-11-01", 200000),
    tx("savings_transfer", "2026-11-02", 50000, { source: "held_savings" }),
    ex("2026-11-03", 30000),
  ]);
  assert.equal(r.saved, 200000, "earlier savings moved to a goal isn't new saving");
  assert.equal(r.savingsRate, 20);
  assert.equal(r.vsPrevious, 100000);
  assert.equal(r.spent, 30000);
  assert.equal(r.partial, false);
});

test("no income gives no rate; no earlier cycle gives no comparison", () => {
  const r = run("cycle-2026-11-01", [ex("2026-11-03", 30000)]);
  assert.equal(r.savingsRate, null);
  assert.equal(r.vsPrevious, null);
});

test("best week, biggest day and top payee use flexible spending", () => {
  const r = run("cycle-2026-11-01", [
    ex("2026-11-02", 10000, "food", { payee: "Swiggy" }), // week of Mon 2 Nov
    ex("2026-11-10", 5000, "food", { payee: "swiggy" }), // week of 9 Nov
    ex("2026-11-17", 40000, "fun", { payee: "PVR" }), // week of 16 Nov
    ex("2026-11-18", 900000, "rent", { payee: "Landlord" }), // fixed: not flexible
    ex("2026-11-24", 20000, "food", { trip_id: "trip1" }), // trips aren't everyday spending
  ]);
  assert.deepEqual(r.bestWeek, { start: "2026-11-23", spent: 0 });
  assert.deepEqual(r.biggestDay, { date: "2026-11-17", spent: 40000 });
  assert.equal(r.topPayee?.name, "Landlord", "where the most went, bills included");
});

test("the category that moved most against the cycle before", () => {
  const r = run("cycle-2026-11-01", [
    ex("2026-10-05", 10000, "food"),
    ex("2026-10-05", 20000, "fun"),
    ex("2026-11-05", 15000, "food"),
    ex("2026-11-05", 5000, "fun"),
  ]);
  assert.deepEqual(r.topCategoryChange, {
    categoryId: "fun",
    name: "Fun",
    amount: 5000,
    previous: 20000,
    deltaPct: -75,
  });
});

test("no-spend days and the best streak inside the cycle", () => {
  // Spending every day of November except 10–13 and 20.
  const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const skip = new Set(["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-20"]);
  const r = run(
    "cycle-2026-11-01",
    days.filter((d) => !skip.has(d)).map((d) => ex(d, 1000)),
  );
  assert.equal(r.noSpendDays, 5);
  assert.equal(r.bestStreak, 4);
});

test("closest goal skips finished goals and main goals with sub-goals", () => {
  const goals = [
    { id: "g1", name: "Laptop", target_amount: 100000, saved_before: 0 },
    { id: "g2", name: "Phone", target_amount: 50000, saved_before: 60000 },
    { id: "g3", name: "House", target_amount: 999 },
    { id: "g4", name: "Deposit", target_amount: 100000, parent_id: "g3" },
  ];
  const contributions = [
    { goal_id: "g1", amount: 70000, date: "2026-11-10" },
    { goal_id: "g1", amount: 20000, date: "2026-12-05" }, // after the cycle
    { goal_id: "g4", amount: 10000, date: "2026-11-10" },
  ];
  const r = run("cycle-2026-11-01", [ex("2026-11-03", 1000)], { goals, contributions });
  assert.deepEqual(r.closestGoal, { name: "Laptop", pct: 70 });
});

test("trips that started in the period", () => {
  const trips = [{ start_date: "2026-11-20" }, { start_date: "2026-10-30" }, { start_date: "2026-12-01" }];
  assert.equal(run("cycle-2026-11-01", [ex("2026-11-03", 1000)], { trips }).tripsTaken, 1);
});

test("a year recap covers January to December", () => {
  const r = run("year-2025", [
    tx("income", "2025-01-01", 500000),
    tx("savings_transfer", "2025-06-01", 100000),
    tx("savings_transfer", "2026-01-01", 900000),
  ]);
  assert.equal(r.saved, 100000);
  assert.equal(r.savingsRate, 20);
  assert.equal(r.label, "2025");
});

test("recapList: finished cycles with entries, newest first, then years", () => {
  const list = recapList({
    transactions: [ex("2025-12-20", 1000), ex("2026-10-03", 1000), ex("2026-11-03", 1000), ex("2026-12-03", 1000)],
    settings: SETTINGS,
    today: TODAY,
  });
  assert.deepEqual(
    list.map((p) => p.key),
    ["cycle-2026-11-01", "cycle-2026-10-01", "cycle-2025-12-01", "year-2025"],
  );
  assert.deepEqual(recapList({ transactions: [], settings: SETTINGS, today: TODAY }), []);
});
