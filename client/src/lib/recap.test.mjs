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
    previous: { start: "2026-10-01", end: "2026-10-31", label: "October 2026" },
  });
  assert.equal(recapPeriod("year-2025", SETTINGS)?.end, "2025-12-31");
  assert.deepEqual(recapPeriod("year-2025", SETTINGS)?.previous, {
    start: "2024-01-01",
    end: "2024-12-31",
    label: "2024",
  });
  assert.equal(recapPeriod("cycle-2026-11-05", SETTINGS), null, "not a cycle's first day");
  assert.equal(recapPeriod("cycle-2026-13-01", SETTINGS), null);
  assert.equal(recapPeriod("../etc", SETTINGS), null);
});

test("saved, rate, expenses, and a cycle compares what was spent", () => {
  const r = run("cycle-2026-11-01", [
    tx("income", "2026-10-01", 1000000),
    ex("2026-10-03", 50000),
    tx("income", "2026-11-01", 1000000),
    tx("savings_transfer", "2026-11-01", 200000),
    tx("savings_transfer", "2026-11-02", 50000, { source: "held_savings" }),
    ex("2026-11-03", 30000),
    ex("2026-11-04", 10000, "rent"),
  ]);
  assert.equal(r.saved, 200000, "earlier savings moved to a goal isn't new saving");
  assert.equal(r.savingsRate, 20);
  assert.equal(r.spent, 40000);
  assert.equal(r.count, 2);
  assert.deepEqual(r.vsPrevious, { field: "spent", diff: -10000, label: "October 2026", samePoint: false });
  assert.equal(r.partial, false);
  assert.equal(r.daysLeft, 0);
});

test("no income gives no rate; no earlier cycle gives no comparison", () => {
  const r = run("cycle-2026-11-01", [ex("2026-11-03", 30000)]);
  assert.equal(r.savingsRate, null);
  assert.equal(r.vsPrevious, null);
  assert.equal(r.topCategoryChange, null);
});

test("a running cycle counts to yesterday and compares with the same point last cycle", () => {
  const r = run("cycle-2026-12-01", [
    ex("2026-11-05", 10000),
    ex("2026-11-20", 99999), // after day 11 of November: not counted
    ex("2026-12-05", 30000),
    ex("2026-12-12", 50000), // today: not yet
  ]);
  assert.equal(r.partial, true);
  assert.equal(r.daysLeft, 20);
  assert.equal(r.spent, 30000);
  assert.deepEqual(r.vsPrevious, { field: "spent", diff: 20000, label: "November 2026", samePoint: true });
});

test("a year compares what was saved", () => {
  const r = run("year-2025", [
    tx("income", "2025-01-01", 500000),
    tx("savings_transfer", "2025-06-01", 100000),
    tx("savings_transfer", "2024-06-01", 40000),
    tx("savings_transfer", "2026-01-01", 900000),
  ]);
  assert.equal(r.saved, 100000);
  assert.equal(r.savingsRate, 20);
  assert.equal(r.label, "2025");
  assert.deepEqual(r.vsPrevious, { field: "saved", diff: 60000, label: "2024", samePoint: false });
});

test("best week (with its dates), biggest day and what it went on, and top payee", () => {
  const r = run("cycle-2026-11-01", [
    ex("2026-11-02", 10000, "food", { payee: "Swiggy" }), // week of Mon 2 Nov
    ex("2026-11-10", 5000, "food", { payee: "swiggy" }), // week of 9 Nov
    ex("2026-11-17", 40000, "fun", { payee: "PVR" }), // week of 16 Nov
    ex("2026-11-18", 900000, "rent", { payee: "Landlord" }), // fixed: not flexible
    ex("2026-11-24", 20000, "food", { trip_id: "trip1" }), // trips aren't everyday spending
  ]);
  assert.deepEqual(r.bestWeek, { start: "2026-11-23", end: "2026-11-29", spent: 0 });
  assert.deepEqual(r.biggestDay, { date: "2026-11-17", spent: 40000, what: "PVR" });
  assert.equal(r.topPayee?.name, "Landlord", "where the most went, bills included");
});

test("a biggest day of several entries is 'mostly' its top categories", () => {
  const r = run("cycle-2026-11-01", [
    ex("2026-11-08", 30000, "food"),
    ex("2026-11-08", 20000, "fun"),
    ex("2026-11-08", 1000, "food"),
  ]);
  assert.deepEqual(r.biggestDay, { date: "2026-11-08", spent: 51000, what: "mostly food and fun" });
});

test("biggest category change is against the usual of up to 3 earlier cycles", () => {
  const r = run("cycle-2026-11-01", [
    // Fun usual (Aug–Oct): (20000 + 20000 + 20000) / 3 = 20000; Food usual 10000.
    ...["2026-08-05", "2026-09-05", "2026-10-05"].flatMap((d) => [ex(d, 10000, "food"), ex(d, 20000, "fun")]),
    ex("2026-11-05", 15000, "food"),
    ex("2026-11-05", 5000, "fun"),
  ]);
  assert.deepEqual(r.topCategoryChange, {
    categoryId: "fun",
    name: "Fun",
    amount: 5000,
    usual: 20000,
    diff: -15000,
    deltaPct: -75,
  });
});

test("cycles before the first expense don't count towards the usual", () => {
  // Only October has history: usual = October alone.
  const r = run("cycle-2026-11-01", [ex("2026-10-01", 10000, "food"), ex("2026-11-05", 30000, "food")]);
  assert.equal(r.topCategoryChange?.usual, 10000);
  assert.equal(r.topCategoryChange?.deltaPct, 200);
});

test("no-spend days, the best streak and its dates", () => {
  // Spending every day of November except 10–13 and 20.
  const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const skip = new Set(["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-20"]);
  const r = run(
    "cycle-2026-11-01",
    days.filter((d) => !skip.has(d)).map((d) => ex(d, 1000)),
  );
  assert.equal(r.noSpendDays, 5);
  assert.equal(r.bestStreak, 4);
  assert.equal(r.bestStreakFrom, "2026-11-10");
  assert.equal(r.bestStreakTo, "2026-11-13");
});

test("closest goal skips finished goals and main goals with sub-goals, and says what's left", () => {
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
  assert.deepEqual(r.closestGoal, { name: "Laptop", pct: 70, toGo: 30000 });
});

test("trips that started in the period: name, your share and the total", () => {
  const trips = [
    { id: "a", name: "Coorg", start_date: "2026-11-20" },
    { id: "b", name: "Goa", start_date: "2026-10-30" },
  ];
  const txs = [
    ex("2026-11-03", 1000),
    ex("2026-11-21", 30000, "food", { trip_id: "a", shares: { Asha: 10000 } }),
    ex("2026-11-22", 6000, "food", { trip_id: "a" }),
    ex("2026-10-31", 50000, "food", { trip_id: "b" }),
  ];
  const r = run("cycle-2026-11-01", txs, { trips });
  assert.equal(r.trips?.count, 1);
  assert.equal(r.trips?.name, "Coorg");
  assert.equal(r.trips?.share, 26000, "Asha owes 100 of the first");
  assert.equal(r.trips?.total, 36000);
  assert.equal(run("cycle-2026-11-01", [ex("2026-11-03", 1000)]).trips, null);
  assert.equal(
    run("cycle-2026-11-01", [ex("2026-11-03", 1000)], {
      trips: [...trips, { id: "c", name: "Ooty", start_date: "2026-11-28" }],
    }).trips?.name,
    "2 trips",
  );
});

test("recapList: running cycle and year first, then finished cycles, then years, with saved", () => {
  const list = recapList({
    transactions: [
      ex("2025-12-20", 1000),
      ex("2026-10-03", 1000),
      tx("savings_transfer", "2026-11-01", 5000),
      ex("2026-12-03", 1000),
    ],
    settings: SETTINGS,
    today: TODAY,
  });
  assert.deepEqual(
    list.map((p) => [p.key, p.running, p.saved]),
    [
      ["cycle-2026-12-01", true, 0],
      ["year-2026", true, 5000],
      ["cycle-2026-11-01", false, 5000],
      ["cycle-2026-10-01", false, 0],
      ["cycle-2025-12-01", false, 0],
      ["year-2025", false, 0],
    ],
  );
  assert.deepEqual(recapList({ transactions: [], settings: SETTINGS, today: TODAY }), []);
});
