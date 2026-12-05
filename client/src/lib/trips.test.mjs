import test from "node:test";
import assert from "node:assert/strict";
import {
  allTrips,
  burn,
  byCategory,
  bookable,
  goalHeld,
  openTrips,
  overlapOf,
  owedBy,
  peopleShares,
  perDay,
  statusOf,
  summarize,
} from "./trips.mjs";
import { buildCycleModel } from "./cycleModel.mjs";
import { savingsPool } from "./savings.mjs";
import { bankSign } from "./accountBalance.mjs";
import { cashSign } from "./cash.mjs";
import { init } from "./moneySplit.mjs";
import { demoAccount, R } from "./demoAccount.fixture.mjs";

// The handoff's Goa trip (trips-data.js SEED), in paise. Today is day 4 of 6.
const today = "2026-11-16";
const goa = {
  id: "tr1",
  name: "Goa",
  start_date: "2026-11-13",
  end_date: "2026-11-18",
  pre_from: "2026-10-14",
  fund: /** @type {const} */ ("goal"),
  goal_id: "g2",
  people: ["Rohan", "Meera"],
};
const x = (id, date, cat, amount, shares) => ({
  id,
  type: "expense",
  trip_id: "tr1",
  date,
  category_id: cat,
  amount: amount * R,
  shares: shares && Object.fromEntries(Object.entries(shares).map(([k, v]) => [k, v * R])),
});
const entries = [
  x("b1", "2026-10-22", "travel", 11400),
  x("b2", "2026-11-02", "stay", 9600, { Rohan: 3200, Meera: 3200 }),
  x("x1", "2026-11-13", "travel", 780),
  x("x2", "2026-11-13", "travel", 1800),
  x("x3", "2026-11-13", "dining", 640),
  x("x4", "2026-11-14", "activities", 2200, { Rohan: 733, Meera: 733 }),
  x("x5", "2026-11-14", "dining", 1450, { Meera: 600 }),
  x("x6", "2026-11-14", "fuel", 300),
  x("x7", "2026-11-15", "shopping", 1900),
  x("x8", "2026-11-15", "dining", 880),
  x("x9", "2026-11-15", "dining", 520),
  x("x10", "2026-11-16", "dining", 410),
  x("x11", "2026-11-16", "activities", 1500),
  { id: "r1", type: "repayment", trip_id: "tr1", payee: "Rohan", amount: 3200 * R, date: "2026-11-14" },
  { id: "u1", type: "expense", date: "2026-11-08", category_id: "travel", amount: 450 * R },
  { id: "u2", type: "expense", date: "2026-11-06", category_id: "dining", amount: 520 * R, from_goal: "g9" },
];

test("summarize: the handoff's Goa figures (your share, paid for others, owed, pace)", () => {
  const s = summarize(goa, entries, { today, goalHeld: 36000 * R });
  assert.equal(s.pre, 14600 * R);
  assert.equal(s.during, 10314 * R);
  assert.equal(s.spent, 24914 * R, "₹24,914");
  assert.equal(s.paid, 33380 * R, "You paid ₹33,380 in all");
  assert.equal(s.forOthers, 8466 * R, "₹8,466 was for others");
  assert.equal(s.outstanding, 5266 * R, "₹5,266 of it still to come back");
  assert.equal(Math.round(s.perDay), 2579 * R - 50, "₹2,578.50 a day: ₹2,579 shown");
  assert.equal(s.dayN, 4);
  assert.equal(s.len, 6);
  assert.equal(s.budget, 36000 * R);
  assert.equal(s.over, 0);
  assert.deepEqual(s.bar, { total: 36000 * R, pre: 14600 * R, during: 10314 * R, over: 0 });
});

test("summarize: past the goal, the covered part splits by size and the rest is from safe to spend", () => {
  // The goal already paid ₹8,000 and holds ₹4,000 more: budget ₹12,000.
  const drawn = entries.map((t) => (t.id === "b1" ? { ...t, from_goal: "g2", goal_cover: 8000 * R } : t));
  const s = summarize(goa, drawn, { today, goalHeld: 4000 * R });
  assert.equal(s.budget, 12000 * R);
  assert.equal(s.over, 12914 * R);
  assert.deepEqual(s.bar, { total: 24914 * R, pre: 703219, during: 1200000 - 703219, over: 12914 * R });
  assert.equal(s.projOver > s.over, true, "still days to go: projected to pass it by more");
  // Ended: the budget is what the goal paid plus the leftover moved on.
  const ended = summarize(
    { ...goa, ended_at: "2026-11-19" },
    [
      ...drawn,
      { id: "m", type: "money_move", source: "trip_leftover", trip_id: "tr1", amount: 4000 * R, date: "2026-11-19" },
    ],
    { today: "2026-11-19", goalHeld: 0 },
  );
  assert.equal(ended.budget, 12000 * R);
  const safeTrip = summarize({ ...goa, fund: "safe", trip_limit: 35000 * R }, entries, { today });
  assert.equal(safeTrip.left, (35000 - 24914) * R);
});

test("owedBy, byCategory, perDay, bookable", () => {
  assert.deepEqual(
    owedBy(goa, entries).map((p) => [p.name, p.owed / R, p.back / R, p.left / R, p.items]),
    [
      ["Rohan", 3933, 3200, 733, 2],
      ["Meera", 4533, 0, 4533, 3],
    ],
  );
  const tx = summarize(goa, entries, { today }).tx;
  const cats = byCategory(tx);
  assert.equal(cats[0].category_id, "travel");
  assert.equal(cats[0].amount, 13980 * R);
  assert.deepEqual(
    perDay(goa, tx, today).map((d) => [d.day, d.amount / R, d.when]),
    [
      [1, 3220, "past"],
      [2, 1884, "past"],
      [3, 3300, "past"],
      [4, 1910, "today"],
      [5, 0, "future"],
      [6, 0, "future"],
    ],
  );
  assert.deepEqual(
    bookable(goa, entries).map((t) => t.id),
    ["u1"],
    "not on a trip, in the window, not from a goal",
  );
});

test("several open trips: status from dates, which shows first, no overlaps", () => {
  const manali = { ...goa, id: "m", name: "Manali", start_date: "2026-12-19", end_date: "2026-12-24" };
  const japan = { ...goa, id: "j", name: "Japan", start_date: "2027-09-01", end_date: "2027-09-10" };
  const old = { ...goa, id: "o", start_date: "2026-01-01", end_date: "2026-01-05", ended_at: "2026-01-06" };
  assert.equal(statusOf(goa, "2026-11-12"), "upcoming");
  assert.equal(statusOf(goa, "2026-11-13"), "active", "active on its start day, nothing to switch on");
  assert.equal(statusOf(goa, "2026-11-19"), "finished");
  assert.equal(statusOf(old, "2026-11-19"), "past");
  const all = [japan, manali, goa, old];
  assert.deepEqual(
    openTrips(all, today).open.map((t) => t.id),
    ["tr1", "m", "j"],
  );
  assert.equal(openTrips(all, today).first?.id, "tr1", "the active one");
  assert.equal(openTrips(all, "2026-11-20").first?.id, "tr1", "finished but not ended");
  assert.equal(openTrips([japan, manali], today).first?.id, "m", "else the next upcoming");
  assert.equal(openTrips([old], today).first, null);
  assert.equal(overlapOf(all, "2026-12-24", "2026-12-26")?.id, "m");
  assert.equal(overlapOf(all, "2026-12-24", "2026-12-26", "m"), null, "itself doesn't count");
  assert.equal(overlapOf(all, "2026-01-02", "2026-01-03"), null, "ended trips don't count");
});

test("goalHeld: sub-goals summed, else the goal itself; none below 0", () => {
  const goals = [
    { id: "a", saved_before: 1000 },
    { id: "p", saved_before: 0 },
    { id: "k1", parent_id: "p", saved_before: 500 },
    { id: "k2", parent_id: "p" },
  ];
  const contributions = [
    { goal_id: "a", amount: 200 },
    { goal_id: "k1", amount: -100 },
    { goal_id: "k2", amount: -50 },
  ];
  assert.equal(goalHeld("a", goals, contributions), 1200);
  assert.equal(goalHeld("p", goals, contributions), 400, "k2 below 0 counts as 0");
  assert.equal(goalHeld(null, goals, contributions), 0);
});

test("peopleShares: equal leaves you the rounding; ratio and custom like Money Split", () => {
  assert.deepEqual(peopleShares(init("split", ["Rohan", "Meera"]), 2200 * R), {
    mine: 73334,
    shares: { Rohan: 73333, Meera: 73333 },
  });
  assert.deepEqual(
    peopleShares(init("split", ["Meera"], { smode: "ratio", ratios: { Meera: "1", You: "3" } }), 1000 * R),
    { mine: 75000, shares: { Meera: 25000 } },
  );
  assert.deepEqual(
    peopleShares(init("split", ["Meera"], { smode: "custom", vals: { Meera: "600", You: "850" } }), 1450 * R),
    { mine: 85000, shares: { Meera: 60000 } },
  );
});

test("money rules: only your share and the uncovered part count; repayments raise the bank, not income", () => {
  const DEMO = demoAccount();
  const base = buildCycleModel(DEMO);
  const add = (t) => buildCycleModel({ ...DEMO, transactions: [...DEMO.transactions, t] });
  const day = "2026-11-10";
  // D7: ₹1,000 paid, ₹400 is Meera's.
  const split = add({
    id: "s",
    type: "expense",
    category_id: "groc",
    amount: 1000 * R,
    date: day,
    shares: { Meera: 400 * R },
  });
  assert.equal(base.safe - split.safe, 600 * R);
  assert.equal(split.spentByCat.get("groc") - base.spentByCat.get("groc"), 600 * R);
  // D8: the goal covered ₹300 of your ₹600; the other ₹300 comes from safe to spend.
  const part = add({
    id: "p",
    type: "expense",
    category_id: "groc",
    amount: 1000 * R,
    date: day,
    shares: { Meera: 400 * R },
    from_goal: "g",
    goal_cover: 300 * R,
  });
  assert.equal(base.safe - part.safe, 300 * R);
  // use-a-goal (no goal_cover): all of it from the goal, as before.
  assert.equal(
    add({ id: "g", type: "expense", category_id: "groc", amount: 1000 * R, date: day, from_goal: "g" }).safe,
    base.safe,
  );
  // A leftover sent to savings or a goal moves no cycle money; to safe to spend it does.
  assert.equal(add({ id: "m1", type: "money_move", dest: "savings", amount: 500 * R, date: day }).safe, base.safe);
  assert.equal(add({ id: "m2", type: "money_move", amount: 500 * R, date: day }).safe, base.safe + 500 * R);
  // A repayment isn't income; it raises the bank, or the wallet when it came in cash.
  assert.equal(
    add({ id: "r", type: "repayment", trip_id: "t", payee: "Rohan", amount: 500 * R, date: day }).safe,
    base.safe,
  );
  assert.equal(bankSign({ type: "repayment" }), 1);
  assert.equal(cashSign({ type: "repayment", payment_method: "cash" }), 1);
  // The bank pays it all (D7).
  assert.equal(bankSign({ type: "expense", payment_method: "upi", shares: { Meera: 1 } }), -1);
});

test("savingsPool: a trip leftover back to savings raises it; goal → goal and → safe leave it even", () => {
  const settings = { take_home_pay: 10000000, savings_pct: 20 };
  const args = { settings, investments: [], schedule: [{ payDay: 1 }], today: "2026-12-10" };
  const income = { id: "i", type: "income", amount: 10000000, date: "2026-12-01" };
  const moves = [
    { id: "ms", type: "money_move", source: "trip_leftover", dest: "savings", amount: 100000, date: "2026-12-05" },
    { id: "mf", type: "money_move", source: "trip_leftover", amount: 50000, date: "2026-12-05" },
    { id: "mg", type: "money_move", source: "trip_leftover", dest: "goal", amount: 70000, date: "2026-12-05" },
  ];
  const contributions = [
    { amount: 300000, transaction_id: "t0" }, // put into the trip goal
    { amount: -80000, transaction_id: "exp" }, // spent on the trip
    { amount: -220000, transaction_id: "ms" }, // emptied at the end
    { amount: 70000, transaction_id: "mg" }, // to another goal
  ];
  const before = savingsPool({ ...args, transactions: [income], contributions: contributions.slice(0, 2) });
  const after = savingsPool({ ...args, transactions: [income, ...moves], contributions });
  assert.equal(after.free - before.free, 100000, "only the ₹1,000 sent to savings is free again");
});

test("burn: bookings first, each day adds its spend, days ahead carry on at the average", () => {
  const s = summarize(goa, entries, { today, goalHeld: 36000 * R });
  const b = burn(s, today);
  assert.equal(b.budget, 36000 * R);
  assert.deepEqual(
    b.points.map((p) => [p.day, p.spent, p.when]),
    [
      [0, 1460000, "past"],
      [1, 1782000, "past"],
      [2, 1970400, "past"],
      [3, 2300400, "past"],
      [4, 2491400, "today"],
      [5, 2749250, "future"],
      [6, 3007100, "future"],
    ],
  );
  assert.equal(b.points.at(-1).spent, Math.round(s.projected));
  assert.equal(b.points[0].pace, s.pre);
  assert.equal(b.points.at(-1).pace, s.budget, "even pace ends on the budget");
});

test("allTrips: started trips oldest first, cost a day, totals and the category mix", () => {
  const sept = {
    id: "tr2",
    name: "Pune",
    start_date: "2026-09-05",
    end_date: "2026-09-06",
    pre_from: "2026-08-06",
    fund: /** @type {const} */ ("safe"),
    trip_limit: 5000 * R,
    ended_at: "2026-09-07",
  };
  const later = { ...sept, id: "tr3", name: "Later", start_date: "2026-12-20", end_date: "2026-12-22", ended_at: null };
  const all = [
    ...entries,
    { id: "p1", type: "expense", trip_id: "tr2", date: "2026-09-05", category_id: "dining", amount: 1000 * R },
    { id: "p2", type: "expense", trip_id: "tr2", date: "2026-09-05", category_id: "travel", amount: 3000 * R },
  ];
  const a = allTrips([goa, later, sept], all, today, (t) => (t.id === "tr1" ? 36000 * R : 0));
  assert.deepEqual(
    a.rows.map((r) => [r.trip.id, r.spent / R, r.days, r.perDay, r.diff / R]),
    [
      ["tr2", 4000, 2, 2000 * R, 1000],
      ["tr1", 24914, 4, 622850, 36000 - 24914],
    ],
    "a planned trip isn't compared; Goa runs 4 days so far",
  );
  assert.deepEqual(a.totals, {
    count: 2,
    spent: 28914 * R,
    days: 6,
    avgPerTrip: 14457 * R,
    avgPerDay: 481900,
    priciest: "tr1",
  });
  assert.equal(a.categories[0].category_id, "travel");
  assert.deepEqual(a.categories[0].byTrip, { tr1: 13980 * R, tr2: 3000 * R });
  assert.equal(
    a.categories.reduce((t, c) => t + c.total, 0),
    a.totals.spent,
  );
});

test("trip spend costs safe to spend but stays out of category budgets and the everyday pace", () => {
  const DEMO = demoAccount();
  const base = buildCycleModel(DEMO);
  const t = buildCycleModel({
    ...DEMO,
    transactions: [
      ...DEMO.transactions,
      {
        id: "t",
        type: "expense",
        trip_id: "tr1",
        category_id: "groc",
        amount: 1000 * R,
        date: "2026-11-10",
        shares: { Meera: 400 * R },
      },
    ],
  });
  assert.equal(base.safe - t.safe, 600 * R);
  assert.equal(t.spentByCat.get("groc"), base.spentByCat.get("groc"));
  assert.equal(t.flexSpent, base.flexSpent);
  assert.equal(t.paceDiff, base.paceDiff);
  assert.equal(t.tripSpent - base.tripSpent, 600 * R);
  assert.equal(t.bar.spent - base.bar.spent, 600 * R);
});
