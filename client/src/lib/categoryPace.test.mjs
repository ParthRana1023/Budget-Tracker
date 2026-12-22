import test from "node:test";
import assert from "node:assert/strict";
import { categoryAlerts } from "./categoryPace.mjs";

// Payday on the 1st: cycles are calendar months. Today is 12 Dec 2026, day 12.
const SETTINGS = { month_start_day: 1, plan_changes: [] };
const CATS = [
  { id: "food", name: "Food", type: "flexible" },
  { id: "fun", name: "Fun", type: "flexible" },
  { id: "rent", name: "Rent", type: "fixed" },
];
let n = 0;
const ex = (date, amount, category_id = "food", over = {}) => ({
  id: `t${++n}`,
  type: "expense",
  date,
  amount,
  category_id,
  ...over,
});
const run = (transactions, over = {}) =>
  categoryAlerts({
    transactions,
    categories: CATS,
    settings: SETTINGS,
    today: "2026-12-12",
    minAmount: 10000,
    ...over,
  });

// Usual by day 12: 400 in each of Sep, Oct, Nov → 400 (₹4.00 in paise: 40000 etc.). The usual is
// forecast.mjs's recency-weighted one, so a flat history keeps the numbers round.
const coverage = ["09", "10", "11"].flatMap((month) =>
  ["06", "11", "16", "21", "26"].map((day) => ({ type: "income", date: `2026-${month}-${day}` })),
);
const HISTORY = [...coverage, ex("2026-09-01", 40000), ex("2026-10-01", 40000), ex("2026-11-01", 40000)];

test("the defaults are 40% and ₹500 over", () => {
  const big = [ex("2026-09-01", 200000), ex("2026-10-01", 200000), ex("2026-11-01", 200000)];
  const alerts = (spent) =>
    categoryAlerts({
      transactions: [...coverage, ...big, ex("2026-12-03", spent)],
      categories: CATS,
      settings: SETTINGS,
      today: "2026-12-12",
    }).alerts.length;
  assert.equal(alerts(279000), 0);
  assert.equal(alerts(280000), 1);
  const small = [ex("2026-09-01", 1000), ex("2026-10-01", 1000), ex("2026-11-01", 1000), ex("2026-12-03", 40000)];
  assert.equal(
    categoryAlerts({ transactions: small, categories: CATS, settings: SETTINGS, today: "2026-12-12" }).alerts.length,
    0,
  );
});

test("fires at 40% over the usual pace, with name, spent, usual and %", () => {
  const r = run([...HISTORY, ex("2026-12-03", 60000)]);
  assert.equal(r.cycleStart, "2026-12-01");
  assert.equal(r.day, 12);
  assert.deepEqual(r.alerts, [{ categoryId: "food", name: "Food", spent: 60000, usual: 40000, pct: 50 }]);
});

test("under the threshold, or over it by less than the minimum amount, stays quiet", () => {
  assert.equal(run([...HISTORY, ex("2026-12-03", 55000)]).alerts.length, 0); // 37.5%
  assert.equal(run([...HISTORY, ex("2026-12-03", 60000)], { minAmount: 25000 }).alerts.length, 0); // ₹200 over < ₹250
  assert.equal(run([...HISTORY, ex("2026-12-03", 51000)], { thresholdPct: 25 }).alerts.length, 1);
});

test("only spending up to the same day of earlier cycles counts as usual", () => {
  // Late-November spending is after day 12, so November's usual stays 0 for Fun… and the others too.
  const r = run([ex("2026-11-25", 90000, "fun"), ex("2026-12-05", 90000, "fun"), ex("2026-11-02", 100, "food")]);
  assert.equal(r.alerts.length, 0);
});

test("nothing before day 5, or without a fully logged earlier cycle", () => {
  assert.equal(run([...HISTORY, ex("2026-12-02", 90000)], { today: "2026-12-04" }).alerts.length, 0);
  // The first expense is mid-November: no earlier cycle was fully logged.
  assert.equal(run([ex("2026-11-15", 1000), ex("2026-12-03", 90000)]).alerts.length, 0);
  assert.equal(run([...HISTORY.filter((entry) => entry.type === "expense"), ex("2026-12-03", 90000)]).alerts.length, 0);
});

test("fixed categories, trips, goal-reserve spending and others' shares don't count", () => {
  const rent = [ex("2026-11-02", 1000, "rent"), ex("2026-12-02", 900000, "rent")];
  assert.equal(run([...HISTORY, ...rent]).alerts.length, 0);
  const notMine = [
    ex("2026-12-03", 90000, "food", { trip_id: "t1" }),
    ex("2026-12-04", 90000, "food", { from_reserve: true }),
    ex("2026-12-05", 90000, "food", { shares: { Asha: 90000 } }),
  ];
  assert.equal(run([...HISTORY, ...notMine]).alerts.length, 0);
});

test("a split counts toward each of its categories; alerts sort by how far over", () => {
  const fun = [ex("2026-09-03", 10000, "fun"), ex("2026-10-03", 10000, "fun"), ex("2026-11-03", 10000, "fun")];
  const split = ex("2026-12-06", 160000, "food", {
    split: [
      { category_id: "food", amount: 60000 },
      { category_id: "fun", amount: 100000 },
    ],
  });
  const r = run([...HISTORY, ...fun, split]);
  assert.deepEqual(
    r.alerts.map((a) => [a.name, a.pct]),
    [
      ["Fun", 900],
      ["Food", 50],
    ],
  );
});
