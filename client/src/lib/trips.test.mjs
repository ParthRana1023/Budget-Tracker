import test from "node:test";
import assert from "node:assert/strict";
import {
  allTripsStats,
  backByTx,
  byCategory,
  deleteArgs,
  bookable,
  EVERYDAY,
  forgiveMine,
  forgiveShares,
  goalHeld,
  iOwe,
  openTrips,
  outByTx,
  overlapOf,
  owedBy,
  paymentsFor,
  peopleShares,
  perDay,
  reimburse,
  statusOf,
  summarize,
  tiedExtras,
  tripPeople,
  tripStats,
  vsOthers,
} from "./trips.mjs";
import { buildCycleModel } from "./cycleModel.mjs";
import { debtBreakdown } from "./debtBreakdown.mjs";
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

// v7 (decision E): the handoff's analysis numbers.
test("tripStats: trip days only in per day, running total from the booking start, booked-before share", () => {
  const st = tripStats(goa, entries, { today, goalHeld: 36000 * R });
  assert.deepEqual(
    st.daily.map((d) => (d.amount === null ? null : d.amount / R)),
    [3220, 1884, 3300, 1910, null, null],
  );
  assert.equal(st.dayN, 4);
  assert.equal(st.perDay, (10314 * R) / 4);
  assert.deepEqual(st.biggest, { date: "2026-11-15", amount: 3300 * R });
  assert.equal(st.bookedPct, 59, "₹14,600 of ₹24,914");
  assert.equal(st.nights, 5);
  assert.equal(st.running.from, "2026-10-14");
  assert.equal(st.running.startIndex, 30);
  assert.equal(st.running.days, 36);
  assert.equal(st.running.points.length, 34, "up to today");
  assert.equal(st.running.points.at(-1).total, st.spent);
  assert.equal(st.running.projected, st.spent + st.perDay * 2);
  assert.equal(st.byCat[0].category_id, "travel");
});

test("allTripsStats and vsOthers: finished trips average, days away, within budget, months", () => {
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
    { id: "p2", type: "expense", trip_id: "tr2", date: "2026-09-06", category_id: "travel", amount: 3000 * R },
    { id: "l1", type: "expense", trip_id: "tr3", date: "2026-11-10", category_id: "stay", amount: 2000 * R },
  ];
  const a = allTripsStats([goa, later, sept], all, today, (t) => (t.id === "tr1" ? 36000 * R : 0));
  assert.deepEqual(
    a.trips.map((x) => x.trip.id),
    ["tr3", "tr1", "tr2"],
  );
  assert.equal(a.total, (24914 + 4000 + 2000) * R, "planned trips' bookings count");
  assert.equal(a.days, 6);
  assert.equal(a.avgDay, ((10314 + 4000) * R) / 6);
  assert.equal(a.finished, 1);
  assert.equal(a.avgTrip, 4000 * R);
  assert.deepEqual([a.within, a.judged], [1, 1]);
  assert.equal(a.bookedPct, Math.round((16600 / 30914) * 100));
  assert.equal(
    a.categories.reduce((s, c) => s + c.amount, 0),
    a.total,
  );
  assert.deepEqual(
    a.months.map((m) => [m.month, m.total / R]),
    [
      ["2026-09", 4000],
      ["2026-10", 11400],
      ["2026-11", 13514 + 2000],
      ["2026-12", 0],
    ].filter(([k]) => k <= "2026-11"),
    "first month to this month",
  );
  assert.deepEqual(a.months[2].byTrip, { tr3: 2000 * R, tr1: 13514 * R });
  const goaSt = a.trips[1];
  const vs = vsOthers(goaSt, a.trips);
  assert.equal(vs.avg, 2000 * R, "Pune: ₹4,000 over 2 days");
  assert.equal(vs.pct, Math.round((goaSt.perDay / (2000 * R) - 1) * 100));
  assert.equal(vsOthers(a.trips[0], a.trips), null, "a planned trip has no days yet");
});

// v7: someone else paid, and reimbursements both ways (Trips.dc.html savePay).
const owedGoa = [
  ...entries,
  { ...x("x12", "2026-11-15", "dining", 3600), paid_by: "Meera", my_share: 1200 * R },
  { ...x("x13", "2026-11-16", "activities", 4000), paid_by: "Rohan", my_share: 2000 * R },
];

test("someone else paid: your share counts, you paid none of it, and you owe it", () => {
  const s = summarize(goa, owedGoa, { today, goalHeld: 36000 * R });
  assert.equal(s.spent, (24914 + 3200) * R);
  assert.equal(s.paid, 33380 * R, "unchanged: Meera and Rohan paid those");
  assert.equal(s.forOthers, 8466 * R);
  assert.equal(s.oweTotal, 3200 * R);
  assert.equal(s.oweLeft, 3200 * R);
  assert.deepEqual(
    iOwe(goa, owedGoa).map((p) => [p.name, p.owe / R, p.items]),
    [
      ["Meera", 1200, 1],
      ["Rohan", 2000, 1],
    ],
  );
});

test("backByTx / outByTx: a linked payment lands on its expense, the rest fills the oldest shares", () => {
  const more = [
    ...owedGoa,
    { id: "r2", type: "repayment", trip_id: "tr1", payee: "Meera", amount: 1000 * R, date: "2026-11-15", repays: "x5" },
    {
      id: "s1",
      type: "settlement",
      trip_id: "tr1",
      payee: "Rohan",
      amount: 500 * R,
      date: "2026-11-16",
      repays: "x13",
    },
  ];
  const back = backByTx(goa, more);
  assert.equal(back.back.b2.Rohan, 3200 * R, "Rohan's unlinked ₹3,200 fills his oldest share");
  assert.equal(back.back.x5.Meera, 600 * R, "Meera's ₹1,000 settles the dinner…");
  assert.equal(back.back.b2.Meera, 400 * R, "…and the other ₹400 goes on her oldest share");
  assert.equal(back.last["x5|Meera"].id, "r2");
  assert.equal(outByTx(goa, more).back.x13.Rohan, 500 * R);
});

test("reimburse in: one person, or past their share onto others who owe you (via them)", () => {
  const people = Object.fromEntries(tripPeople(goa, owedGoa).map((p) => [p.name, p]));
  assert.equal(people.Meera.left, 4533 * R);
  assert.equal(people.Rohan.left, 733 * R);
  assert.equal(people.Meera.oLeft, 1200 * R);
  const one = reimburse(goa, owedGoa, { dir: "in", person: "Meera", amount: 5000 * R, how: "upi" });
  assert.match(one.error ?? "", /Meera only owes/);
  const auto = reimburse(goa, owedGoa, { dir: "in", person: "Meera", amount: 5000 * R, how: "upi", auto: true });
  assert.deepEqual(auto.parts, [
    ["Meera", 4533 * R],
    ["Rohan", 467 * R],
  ]);
  assert.deepEqual(auto.rows[1], {
    type: "repayment",
    payee: "Rohan",
    amount: 467 * R,
    payment_method: "upi",
    via: "Meera",
  });
  assert.equal(auto.rest, 0);
  const tooMuch = reimburse(goa, owedGoa, { dir: "in", person: "Meera", amount: 6000 * R, how: "upi", auto: true });
  assert.match(tooMuch.error ?? "", /more than everyone owes you together/);
  const linked = reimburse(goa, owedGoa, { dir: "in", person: "Meera", amount: 600 * R, how: "cash", repays: "x5" });
  assert.equal(linked.rows[0].repays, "x5");
});

test("reimburse out, paid past what you owe: they owe the extra back", () => {
  const f = { dir: "out", person: "Meera", amount: 1500 * R, how: "upi", auto: true };
  const r = reimburse(goa, owedGoa, { ...f, extra: "owe" });
  assert.equal(r.over, 300 * R);
  assert.deepEqual(r.parts, [["Meera", 1200 * R]]);
  assert.deepEqual(r.rows[1], {
    type: "settlement",
    payee: "Meera",
    amount: 300 * R,
    payment_method: "upi",
    extra: "owe",
  });
  const ps = Object.fromEntries(
    tripPeople(goa, [
      ...owedGoa,
      ...r.rows.map((x, i) => ({ id: `n${i}`, trip_id: goa.id, date: "2026-12-08", ...x })),
    ]).map((p) => [p.name, p]),
  );
  assert.equal(ps.Meera.oLeft, 0, "you're square on what she paid for you…");
  assert.equal(ps.Meera.left, 4833 * R, "…and she owes you the ₹300 on top of her ₹4,533");
});

test("deleting an expense an extra was recorded from: you choose what the extra becomes", () => {
  const extra = {
    id: "e1",
    type: "repayment",
    trip_id: "tr1",
    payee: "Meera",
    amount: 100 * R,
    date: "2026-11-15",
    extra: "owe",
    repays: "x5",
  };
  const ents = [...owedGoa, extra];
  assert.deepEqual(tiedExtras(["x5"], ents), [extra]);
  assert.deepEqual(tiedExtras(["b2"], ents), []);
  assert.deepEqual(
    deleteArgs(["x5"], ents).p_detach,
    [{ id: "e1", extra: "owe" }],
    "untouched: stays as it is, untied",
  );
  const keep = deleteArgs(["x5"], ents, { e1: "keep" });
  assert.deepEqual(keep.p_detach, [{ id: "e1", extra: "keep" }]);
  assert.ok(!keep.p_ids.includes("e1"));
  const drop = deleteArgs(["x5"], ents, { e1: "drop" });
  assert.deepEqual(drop.p_detach, []);
  assert.ok(drop.p_ids.includes("e1"));
  // An extra isn't a payment for the expense: owedBy and backByTx leave it out.
  assert.equal(
    owedBy(goa, ents).find((p) => p.name === "Meera")?.back,
    owedBy(goa, owedGoa).find((p) => p.name === "Meera")?.back,
  );
});

test("reimburse in, paid past what they owe: covers others you pick, you owe it back, or keep it", () => {
  const f = { dir: "in", person: "Meera", amount: 5000 * R, how: "upi", auto: true };
  const after = (/** @type {any} */ r) =>
    Object.fromEntries(
      tripPeople(goa, [
        ...owedGoa,
        ...r.rows.map((x, i) => ({ id: `n${i}`, trip_id: goa.id, date: "2026-12-08", ...x })),
      ]).map((p) => [p.name, p]),
    );
  const owe = reimburse(goa, owedGoa, { ...f, extra: "owe" });
  assert.equal(owe.over, 467 * R);
  assert.deepEqual(owe.parts, [["Meera", 4533 * R]]);
  assert.deepEqual(owe.rows[1], {
    type: "repayment",
    payee: "Meera",
    amount: 467 * R,
    payment_method: "upi",
    extra: "owe",
  });
  let ps = after(owe);
  assert.equal(ps.Meera.left, 0, "the extra doesn't count against her shares…");
  assert.equal(ps.Meera.oLeft, 1667 * R, "…you owe it back on top of the ₹1,200");
  assert.equal(ps.Rohan.left, 733 * R, "nobody else's share changes");
  ps = after(reimburse(goa, owedGoa, { ...f, extra: "keep" }));
  assert.equal(ps.Meera.left, 0);
  assert.equal(ps.Meera.oLeft, 1200 * R, "kept: owes nobody anything");
  assert.equal(ps.Rohan.left, 733 * R);
  // Past what everyone owes is fine when it's owed back or kept.
  assert.equal(reimburse(goa, owedGoa, { ...f, amount: 6000 * R, extra: "keep" }).over, 1467 * R);
  // Covering others: the amounts you give must place all of the extra, each within what they owe.
  assert.match(reimburse(goa, owedGoa, { ...f, cover: { Rohan: 400 * R } }).error ?? "", /Spread all of the extra/);
  assert.match(
    reimburse(goa, owedGoa, { ...f, amount: 6000 * R, cover: { Rohan: 1467 * R } }).error ?? "",
    /Rohan only owes/,
  );
  const picked = reimburse(goa, owedGoa, { ...f, cover: { Rohan: 467 * R } });
  assert.deepEqual(picked.parts, [
    ["Meera", 4533 * R],
    ["Rohan", 467 * R],
  ]);
  assert.equal(after(picked).Rohan.left, 266 * R);
});

test("reimburse out: netting first, then money; auto spreads past them onto others you owe", () => {
  const net = reimburse(goa, owedGoa, { dir: "out", person: "Meera", amount: 0, how: "upi", offset: true });
  assert.deepEqual(net.rows, [
    { type: "settlement", payee: "Meera", amount: 1200 * R, payment_method: "offset" },
    { type: "repayment", payee: "Meera", amount: 1200 * R, payment_method: "offset" },
  ]);
  assert.equal(net.rest, 0);
  const after = [...owedGoa, ...net.rows.map((r, i) => ({ ...r, id: `n${i}`, trip_id: "tr1", date: today }))];
  const meera = tripPeople(goa, after).find((p) => p.name === "Meera");
  assert.deepEqual([meera.left, meera.oLeft], [3333 * R, 0], "she owes ₹1,200 less, you owe her nothing");
  assert.equal(bankSign(after.at(-1)), 0, "netting moves no money");
  const auto = reimburse(goa, owedGoa, { dir: "out", person: "Rohan", amount: 3000 * R, how: "upi", auto: true });
  assert.deepEqual(auto.parts, [
    ["Rohan", 2000 * R],
    ["Meera", 1000 * R],
  ]);
  assert.equal(auto.rows[1].via, "Rohan");
  const over = reimburse(goa, owedGoa, { dir: "out", person: "Rohan", amount: 4000 * R, how: "upi", auto: true });
  assert.match(over.error ?? "", /more than you owe everyone together/);
  const plain = reimburse(goa, owedGoa, { dir: "out", person: "Rohan", amount: 2500 * R, how: "upi" });
  assert.match(plain.error ?? "", /You only owe Rohan/);
  assert.match(
    reimburse(goa, owedGoa, { dir: "out", person: "Nobody", amount: 1, how: "upi" }).error ?? "",
    /Pick who/,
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

test("the dashboard spending breakdown only includes recorded trip expenses", () => {
  const demo = demoAccount();
  const { period, recurringItems, today } = demo;
  const trip = { ...goa, fund: "safe", trip_limit: 1000 * R };
  const breakdownFor = (transactions) => {
    const model = buildCycleModel({ ...demo, transactions, trips: [trip] });
    return debtBreakdown({ model, recurringItems, period, today, debts: [] });
  };

  const before = breakdownFor([]);
  assert.equal(before.spent, 0);

  const after = breakdownFor([x("hotel", "2026-11-13", "groc", 200, null)]);
  assert.equal(after.spent, 200 * R);
});

test("EVERYDAY: money others owe you on expenses outside trips, trip entries left out", () => {
  const entries = [
    {
      id: "e1",
      type: "expense",
      amount: 300000,
      date: "2026-12-01",
      trip_id: null,
      shares: { Riya: 100000, Arjun: 100000 },
    },
    { id: "e2", type: "expense", amount: 90000, date: "2026-12-03", shares: { Riya: 30000 } },
    { id: "t1", type: "expense", amount: 50000, date: "2026-12-02", trip_id: "trip", shares: { Riya: 25000 } },
    { id: "r1", type: "repayment", amount: 40000, date: "2026-12-04", trip_id: null, payee: "Riya", repays: "e2" },
    { id: "r2", type: "repayment", amount: 25000, date: "2026-12-04", trip_id: "trip", payee: "Riya" },
  ];
  assert.deepEqual(
    owedBy(EVERYDAY, entries).map((p) => [p.name, p.owed, p.back, p.left]),
    [
      ["Riya", 130000, 40000, 90000],
      ["Arjun", 100000, 0, 100000],
    ],
  );
  // The linked payment fills e2 (30000); the 10000 past it goes to Riya's oldest open share.
  // back's maps have no prototype; compare plain copies.
  const plain = (/** @type {object} */ o) => JSON.parse(JSON.stringify(o));
  assert.deepEqual(plain(backByTx(EVERYDAY, entries).back), { e1: { Riya: 10000 }, e2: { Riya: 30000 } });
  const r = reimburse(EVERYDAY, entries, { dir: "in", person: "Riya", amount: 150000, how: "upi", auto: true });
  assert.ok(!r.error);
  assert.deepEqual(r.parts, [
    ["Riya", 90000],
    ["Arjun", 60000],
  ]);
  assert.equal(r.rows[1].via, "Riya");
});

test("paymentsFor: deleting an expense takes the payments only for it and the part of others for it", () => {
  const entries = [
    { id: "e1", type: "expense", amount: 300000, date: "2026-12-01", shares: { Riya: 100000, Arjun: 100000 } },
    { id: "e2", type: "expense", amount: 90000, date: "2026-12-03", shares: { Riya: 30000 } },
    // Linked to e1 and all of it there; unlinked, ₹1,000 on e1 and ₹300 on e2; via Riya for Arjun.
    { id: "r1", type: "repayment", amount: 50000, date: "2026-12-04", payee: "Riya", repays: "e1" },
    { id: "r2", type: "repayment", amount: 80000, date: "2026-12-05", payee: "Riya" },
    { id: "r3", type: "repayment", amount: 20000, date: "2026-12-05", payee: "Arjun", via: "Riya" },
    {
      id: "t1",
      type: "expense",
      amount: 40000,
      date: "2026-12-02",
      trip_id: "trip",
      paid_by: "Kabir",
      my_share: 20000,
    },
    {
      id: "s1",
      type: "settlement",
      amount: 20000,
      date: "2026-12-06",
      trip_id: "trip",
      payee: "Kabir",
      payment_method: "offset",
    },
    {
      id: "s2",
      type: "repayment",
      amount: 20000,
      date: "2026-12-06",
      trip_id: "trip",
      payee: "Kabir",
      payment_method: "offset",
    },
  ];
  assert.deepEqual(paymentsFor(["e1"], entries), { drop: ["r1", "r3"], shrink: [{ id: "r2", amount: 30000 }] });
  assert.deepEqual(paymentsFor(["e2"], entries), { drop: [], shrink: [{ id: "r2", amount: 50000 }] });
  // A netted pair goes together.
  assert.deepEqual(paymentsFor(["t1"], entries), { drop: ["s1", "s2"], shrink: [] });
});

test("forgiveShares: what's left after a rounded payment drops off their share, linked or all", () => {
  const entries = [
    { id: "e1", type: "expense", amount: 300050, date: "2026-12-01", shares: { Riya: 100050, Arjun: 100000 } },
    { id: "e2", type: "expense", amount: 60000, date: "2026-12-03", shares: { Riya: 30000 } },
    { id: "old", type: "expense", amount: 60000, date: "2026-10-03", shares: { Riya: 30000 } },
  ];
  const row = { type: "repayment", payee: "Riya", amount: 100000, date: "2026-12-08", repays: "e1" };
  assert.deepEqual(forgiveShares(EVERYDAY, entries, [row], "Riya", { txId: "e1" }), {
    changes: [{ id: "e1", shares: { Arjun: 100000, Riya: 100000 } }],
    amount: 50,
  });
  assert.deepEqual(forgiveShares(EVERYDAY, entries, [row], "Riya", { txIds: ["e1"] }), {
    changes: [{ id: "e1", shares: { Arjun: 100000, Riya: 100000 } }],
    amount: 50,
  });
  // Unlinked, it fills the oldest share first (old ₹300, then ₹700 on e1). The rest of Riya's open
  // shares go, but not a closed cycle's; nothing paid on e2, so she's off it.
  const r = forgiveShares(EVERYDAY, entries, [{ ...row, repays: null }], "Riya", { from: "2026-11-01" });
  assert.deepEqual(r.changes, [
    { id: "e1", shares: { Arjun: 100000, Riya: 70000 } },
    { id: "e2", shares: {} },
  ]);
  assert.equal(r.amount, 60050);
});

test("forgiveMine: paying someone back a rounded amount, your share drops to what you paid", () => {
  const entries = [
    {
      id: "t1",
      type: "expense",
      amount: 200050,
      date: "2026-12-02",
      trip_id: "trip",
      paid_by: "Kabir",
      my_share: 100050,
    },
    {
      id: "t2",
      type: "expense",
      amount: 40000,
      date: "2026-12-03",
      trip_id: "trip",
      paid_by: "Kabir",
      my_share: 20000,
    },
  ];
  const trip = /** @type {any} */ ({ id: "trip", people: ["Kabir"] });
  const row = { type: "settlement", payee: "Kabir", amount: 100000, date: "2026-12-08", trip_id: "trip", repays: "t1" };
  assert.deepEqual(forgiveMine(trip, entries, [row], "Kabir", { txId: "t1" }), {
    changes: [{ id: "t1", my_share: 100000 }],
    amount: 50,
  });
  // Nothing paid on t2: it stays (a share can't be 0).
  assert.deepEqual(forgiveMine(trip, entries, [{ ...row, repays: null }], "Kabir").changes, [
    { id: "t1", my_share: 100000 },
  ]);
});

test("a person named __proto__ or constructor is just a name", () => {
  const entries = [
    // JSON.parse keeps "__proto__" as an own key, as rows from the database do.
    {
      id: "e1",
      type: "expense",
      amount: 30000,
      date: "2026-12-01",
      shares: JSON.parse('{"__proto__": 10000, "Riya": 10000}'),
    },
    { id: "r1", type: "repayment", amount: 4000, date: "2026-12-02", payee: "__proto__", repays: "e1" },
    { id: "r2", type: "repayment", amount: 3000, date: "2026-12-02", payee: "constructor" },
  ];
  const { back } = backByTx(EVERYDAY, entries);
  assert.equal(back.e1["__proto__"], 4000);
  // "constructor" has no share, so nothing lands on e1 for them (it was NaN before).
  assert.equal(back.e1.constructor, undefined);
});
