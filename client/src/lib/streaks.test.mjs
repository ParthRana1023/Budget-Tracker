import test from "node:test";
import assert from "node:assert/strict";
import { noSpendStreaks, streakIn, weekStartOf } from "./streaks.mjs";

const CATS = [
  { id: "food", type: "flexible" },
  { id: "rent", type: "fixed" },
];
let n = 0;
const ex = (date, over = {}) => ({ id: `t${++n}`, type: "expense", date, amount: 5000, category_id: "food", ...over });
// Saturday 12 Dec 2026; the cycle started 1 Dec; the week started Monday 7 Dec.
const run = (transactions, over = {}) =>
  noSpendStreaks({
    transactions,
    categories: CATS,
    today: "2026-12-12",
    cycleStart: "2026-12-01",
    weekStart: "2026-12-07",
    ...over,
  });

test("nothing logged yet: no streaks", () => {
  assert.deepEqual(run([]), { current: 0, best: 0, bestThisCycle: 0, thisCycle: 0, thisWeek: 0, days: [] });
});

test("days count from the first expense up to yesterday; today never counts", () => {
  // Spend on 1, 5 and 12 (today). No-spend: 2,3,4 then 6..11.
  const r = run([ex("2026-12-01"), ex("2026-12-05"), ex("2026-12-12")]);
  assert.deepEqual(r.days, [
    "2026-12-02",
    "2026-12-03",
    "2026-12-04",
    "2026-12-06",
    "2026-12-07",
    "2026-12-08",
    "2026-12-09",
    "2026-12-10",
    "2026-12-11",
  ]);
  assert.equal(r.current, 6);
  assert.equal(r.best, 6);
  assert.equal(r.thisCycle, 9);
  assert.equal(r.thisWeek, 5);
});

test("yesterday's spending ends the current streak but keeps the best", () => {
  const r = run([ex("2026-12-01"), ex("2026-12-11")]);
  assert.equal(r.current, 0);
  assert.equal(r.best, 9);
});

test("bills, fixed categories, trips, goal spending, card payments and income never break a day", () => {
  const r = run([
    ex("2026-12-01"),
    ex("2026-12-03", { category_id: "rent" }),
    ex("2026-12-04", { external_id: "recurring:abc:2026-12" }),
    ex("2026-12-05", { trip_id: "trip1" }),
    ex("2026-12-06", { from_goal: "g1" }),
    ex("2026-12-07", { from_reserve: true }),
    { id: "p", type: "card_payment", date: "2026-12-08", amount: 9000, card_id: "c" },
    { id: "i", type: "income", date: "2026-12-09", amount: 9000 },
  ]);
  assert.equal(r.current, 10);
});

test("an expense others owe in full is your share 0, so the day stays no-spend", () => {
  const r = run([ex("2026-12-01"), ex("2026-12-10", { shares: { Asha: 5000 } })]);
  assert.equal(r.current, 10);
});

test("a split expense breaks the day only through its flexible part", () => {
  const fixedOnly = ex("2026-12-10", { split: [{ category_id: "rent", amount: 5000 }] });
  const mixed = ex("2026-12-11", {
    split: [
      { category_id: "rent", amount: 4000 },
      { category_id: "food", amount: 1000 },
    ],
  });
  const r = run([ex("2026-12-01"), fixedOnly, mixed]);
  assert.ok(r.days.includes("2026-12-10"));
  assert.ok(!r.days.includes("2026-12-11"));
});

test("uncategorised spending breaks the day", () => {
  const r = run([ex("2026-12-01"), ex("2026-12-11", { category_id: null })]);
  assert.equal(r.current, 0);
});

test("weekStartOf follows the Monday or Sunday setting", () => {
  assert.equal(weekStartOf("2026-12-12"), "2026-12-07"); // Saturday → Monday
  assert.equal(weekStartOf("2026-12-07"), "2026-12-07"); // a Monday is its own start
  assert.equal(weekStartOf("2026-12-12", 0), "2026-12-06"); // Saturday → Sunday
  assert.equal(weekStartOf("2026-12-06", 0), "2026-12-06");
});

test("best this cycle counts only the cycle's days; best ever keeps older runs", () => {
  // No spending 10-25 Nov (16 days), spend 26 Nov to 3 Dec, then no-spend 4-6, spend 7, no-spend 8-11.
  const spendDays = ["2026-11-09", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30"];
  const r = run([...spendDays, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-07"].map((d) => ex(d)));
  assert.equal(r.best, 16);
  assert.equal(r.bestThisCycle, 4);
  assert.equal(r.current, 4);
});

test("streakIn: count, best run and the run reaching the end", () => {
  const days = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-05", "2026-11-06"];
  assert.deepEqual(streakIn(days, "2026-11-01", "2026-11-06"), {
    count: 5,
    best: 3,
    current: 2,
    bestFrom: "2026-11-01",
    bestTo: "2026-11-03",
  });
  assert.deepEqual(streakIn(days, "2026-11-02", "2026-11-04"), {
    count: 2,
    best: 2,
    current: 0,
    bestFrom: "2026-11-02",
    bestTo: "2026-11-03",
  });
  assert.deepEqual(streakIn([], "2026-11-01", "2026-11-30"), {
    count: 0,
    best: 0,
    current: 0,
    bestFrom: null,
    bestTo: null,
  });
});
