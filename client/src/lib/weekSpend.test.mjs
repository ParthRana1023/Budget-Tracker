import test from "node:test";
import assert from "node:assert/strict";
import { quickLogChips, weekVsUsual } from "./weekSpend.mjs";

const CATS = [
  { id: "food", name: "Food", type: "flexible" },
  { id: "fun", name: "Fun", type: "flexible" },
  { id: "rent", name: "Rent", type: "fixed" },
];
let n = 0;
const ex = (date, amount, over = {}) => ({
  id: `t${++n}`,
  type: "expense",
  date,
  amount,
  category_id: "food",
  note: null,
  ...over,
});
// Thursday 10 Dec 2026: the week runs Mon 7 – Sun 13 Dec.
const TODAY = "2026-12-10";
const run = (transactions, over = {}) =>
  weekVsUsual({ transactions, categories: CATS, today: TODAY, flexBudget: 3000, cycleDays: 30, ...over });

test("week runs Monday to Sunday around today; future days have no spend", () => {
  const w = run([ex("2026-12-07", 100), ex("2026-12-10", 50), ex("2026-12-06", 999)]);
  assert.deepEqual(
    w.days.map((d) => d.date),
    ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"],
  );
  assert.deepEqual(
    w.days.map((d) => d.label),
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  );
  assert.equal(w.todayIndex, 3);
  assert.deepEqual(
    w.days.map((d) => d.spent),
    [100, 0, 0, 50, null, null, null],
  );
  assert.equal(w.thisWeek, 150, "Sunday 6 Dec belongs to last week");
});

test("Sunday is the last day of its week", () => {
  const w = run([], { today: "2026-12-13" });
  assert.equal(w.days[0].date, "2026-12-07");
  assert.equal(w.todayIndex, 6);
});

test("day comparisons treat spending within 5% of usual as near and skip future days", () => {
  const week = run(
    [
      ...["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"].map((date) => ex(date, 100)),
      ex("2026-12-07", 94),
      ex("2026-12-08", 95),
      ex("2026-12-09", 105),
      ex("2026-12-10", 106),
    ],
    { today: "2026-12-12" },
  );
  assert.deepEqual(
    week.days.map((day) => day.comparison),
    ["below", "near", "near", "above", "below", "near", null],
  );
});

test("no history: usual is flexible budget over cycle length for every day", () => {
  const w = run([ex("2026-12-08", 40)]);
  assert.deepEqual(
    w.days.map((d) => d.usual),
    Array(7).fill(100),
  );
  assert.equal(w.usualToDate, 400);
  assert.equal(w.diff, 400 - 40);
});

test("usual averages each weekday over the previous 8 weeks", () => {
  const tx = [];
  // Every Monday for 10 weeks before this one: ₹80 (weeks 9–10 are outside the window: ₹5,000).
  for (let k = 1; k <= 10; k++) {
    const d = new Date(2026, 11, 7 - 7 * k, 12);
    const s = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    tx.push(ex(s, k <= 8 ? 80 : 5000));
  }
  const w = run(tx);
  assert.equal(w.days[0].usual, 80);
  assert.equal(w.days[1].usual, 0, "Tuesdays with nothing logged average to 0");
});

test("usual counts only days on or after the first logged expense", () => {
  // First expense: Wed 25 Nov. Two Wednesdays (25 Nov, 2 Dec) count; Monday 30 Nov counts once.
  const w = run([ex("2026-11-25", 60), ex("2026-12-02", 20), ex("2026-11-30", 90)]);
  assert.equal(w.days[2].usual, 40, "(60 + 20) / 2 Wednesdays");
  assert.equal(w.days[0].usual, 90, "one Monday since the first expense");
  assert.equal(w.days[4].usual, 0, "Fri 27 Nov and 4 Dec count, both empty");
  assert.equal(w.days[1].usual, 0, "Tue 1 Dec counts; Tue 24 Nov is before the first expense");
});

test("a weekday with no days since the first expense falls back to budget over cycle length", () => {
  // First expense Thu 3 Dec: Mon–Wed of the previous weeks are all before it.
  const w = run([ex("2026-12-03", 70)]);
  assert.equal(w.days[0].usual, 100);
  assert.equal(w.days[3].usual, 70);
});

test("only flexible spending you paid: share, goal, reserve, fixed, trips and splits", () => {
  const w = run([
    ex("2026-12-07", 100, { shares: { Asha: 40 } }), // others owe 40 → 60
    ex("2026-12-07", 500, { category_id: "rent" }), // fixed
    ex("2026-12-07", 300, { from_goal: "g1" }), // paid by a goal
    ex("2026-12-07", 200, { from_reserve: true }), // paid from the reserve
    ex("2026-12-07", 80, { trip_id: "trip1" }), // trip spending is not everyday spending
    ex("2026-12-07", 90, {
      split: [
        { category_id: "rent", amount: 50 },
        { category_id: "fun", amount: 40 },
      ],
    }), // only the flexible part
    ex("2026-12-07", 30, { category_id: null }), // uncategorised counts as everyday
    ex("2026-12-07", 25, { category_id: "gone" }), // a deleted category counts too
    { id: "i", type: "income", date: "2026-12-07", amount: 9999 },
  ]);
  assert.equal(w.days[0].spent, 60 + 40 + 30 + 25);
});

test("each past day lists its top 3 flexible expenses and how many more", () => {
  const w = run([
    ex("2026-12-08", 10, { note: "Tea" }),
    ex("2026-12-08", 300, { note: "Groceries" }),
    ex("2026-12-08", 50, { category_id: "fun" }),
    ex("2026-12-08", 120, { note: "Lunch" }),
    ex("2026-12-08", 900, { category_id: "rent", note: "Rent" }),
  ]);
  assert.deepEqual(w.days[1].top, [
    { label: "Groceries", amount: 300 },
    { label: "Lunch", amount: 120 },
    { label: "Fun", amount: 50 },
  ]);
  assert.equal(w.days[1].more, 1);
  assert.deepEqual(w.days[5].top, [], "future days list nothing");
});

test("each weekday lists the top 3 expenses behind its usual, from the previous 8 weeks", () => {
  const w = run([
    ex("2026-11-30", 90, { note: "Dinner" }), // Mon
    ex("2026-11-23", 40, { note: "Cab" }), // Mon
    ex("2026-11-16", 300, { note: "Shoes" }), // Mon
    ex("2026-11-16", 10, { note: "Tea" }), // Mon
    ex("2026-10-05", 999, { note: "Too old" }), // Mon, 9 weeks back
    ex("2026-12-07", 500, { note: "This week" }), // Mon, this week: not part of the usual
    ex("2026-11-24", 70, { note: "Tue lunch" }),
  ]);
  assert.deepEqual(w.days[0].usualTop, [
    { label: "Shoes", amount: 300 },
    { label: "Dinner", amount: 90 },
    { label: "Cab", amount: 40 },
  ]);
  assert.equal(w.days[0].usualMore, 1);
  assert.deepEqual(w.days[1].usualTop, [{ label: "Tue lunch", amount: 70 }]);
  assert.deepEqual(w.days[6].usualTop, [], "no Sundays with spending");
});

test("over usual gives a negative diff", () => {
  const w = run([ex("2026-12-07", 1000)]);
  assert.equal(w.usualToDate, 400);
  assert.equal(w.diff, -600);
});

// Log again chips

const chips = (transactions, today = TODAY) => quickLogChips({ transactions, categories: CATS, today });

test("repeats first by frequency, then recency; one-offs fill by recency; max 5", () => {
  const c = chips([
    ex("2026-12-01", 40, { note: "Coffee" }),
    ex("2026-12-05", 45, { note: "coffee " }),
    ex("2026-12-09", 50, { note: "Coffee" }),
    ex("2026-12-02", 200, { note: "Cab" }),
    ex("2026-12-08", 220, { note: "cab" }),
    ex("2026-12-03", 70, { note: "Cab", category_id: "fun" }), // other category: its own group
    ex("2026-12-10", 15, { note: "Gum" }),
    ex("2026-12-04", 900, { note: "Shoes" }),
    ex("2026-12-06", 60, { category_id: "fun" }),
    ex("2026-11-30", 10, { note: "Pen" }),
  ]);
  assert.deepEqual(
    c.map((x) => [x.name, x.amount]),
    [
      ["Coffee", 50],
      ["cab", 220],
      ["Gum", 15],
      ["Fun", 60],
      ["Shoes", 900],
    ],
  );
  assert.equal(c[0].category_id, "food");
  assert.equal(c[0].note, "Coffee");
  assert.equal(c[3].note, "", "no note: the name comes from the category");
});

test("Log again carries independent payees and notes and keeps different merchants apart", () => {
  const c = chips([
    ex("2026-12-01", 120, { payee: " Corner Store " }),
    ex("2026-12-02", 180, { payee: "Corner Store" }),
    ex("2026-12-03", 260, { payee: "Fresh Market" }),
    ex("2026-12-04", 310, { payee: "Corner Store", note: "Weekly shop" }),
  ]);
  assert.deepEqual(
    c.map(({ name, note, payee, count }) => [name, note, payee, count]),
    [
      ["Corner Store", "", "Corner Store", 2],
      ["Weekly shop", "Weekly shop", "Corner Store", 1],
      ["Fresh Market", "", "Fresh Market", 1],
    ],
  );
});

test("equal counts: the more recent group first", () => {
  const c = chips([
    ex("2026-12-01", 1, { note: "A" }),
    ex("2026-12-02", 1, { note: "A" }),
    ex("2026-12-03", 2, { note: "B" }),
    ex("2026-12-04", 2, { note: "B" }),
  ]);
  assert.deepEqual(
    c.map((x) => x.name),
    ["B", "A"],
  );
});

test("skips old, future, recurring, multi-category splits, goal and reserve spends", () => {
  const c = chips([
    ex("2026-10-10", 1, { note: "Old" }), // 61 days back
    ex("2026-10-11", 1, { note: "Edge" }), // exactly 60 days back
    ex("2026-12-11", 1, { note: "Future" }),
    ex("2026-12-01", 1, { note: "Netflix", external_id: "recurring:r1:2026-12" }),
    ex("2026-12-01", 1, {
      note: "Mixed",
      split: [
        { category_id: "food", amount: 1 },
        { category_id: "fun", amount: 1 },
      ],
    }),
    ex("2026-12-01", 1, { note: "Goal", from_goal: "g1" }),
    ex("2026-12-01", 1, { note: "Reserve", from_reserve: true }),
    { id: "i", type: "income", date: "2026-12-01", amount: 5, note: "Pay" },
  ]);
  assert.deepEqual(
    c.map((x) => x.name),
    ["Edge"],
  );
});

test("nothing qualifies: no chips", () => {
  assert.deepEqual(chips([]), []);
});
