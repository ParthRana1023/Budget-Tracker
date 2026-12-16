import test from "node:test";
import assert from "node:assert/strict";
import {
  cycleHistory,
  flexByDay,
  forecastNext,
  reportSchedule,
  suggestLimits,
  topPayees,
  weekdayAverages,
} from "./reports.mjs";
import { demoAccount, R } from "./demoAccount.fixture.mjs";

const DEMO = demoAccount();
// Add last month (October) so there is a full cycle to compare against.
const october = [
  { id: "o1", type: "income", amount: 95000 * R, date: "2026-10-01" },
  { id: "o2", type: "expense", category_id: "rent", amount: 28000 * R, date: "2026-10-03" },
  { id: "o3", type: "expense", category_id: "dine", amount: 6200 * R, date: "2026-10-10", note: "Swiggy lunch" },
  {
    id: "o4",
    type: "expense",
    category_id: "groc",
    amount: 9000 * R,
    date: "2026-10-18",
    payee: "BigBasket",
    note: "weekly shop",
  },
  { id: "o5", type: "savings_transfer", amount: 30000 * R, date: "2026-10-02" },
];
const hist = cycleHistory({
  transactions: [...DEMO.transactions, ...october],
  categories: DEMO.categories,
  schedule: [{ payDay: 1 }],
  today: DEMO.today,
  count: 3,
});

test("cycle history: oldest first, current cycle partial", () => {
  assert.deepEqual(
    hist.map((c) => [c.label, c.partial]),
    [
      ["Sep", false],
      ["Oct", false],
      ["Nov", true],
    ],
  );
  const [sep, oct, nov] = hist;
  assert.equal(sep.income, 0);
  assert.equal(oct.flex, (6200 + 9000) * R);
  assert.equal(oct.fixed, 28000 * R);
  assert.equal(Math.round(oct.rate), 32, "30,000 of 95,000 saved");
  assert.equal(nov.flex, 12900 * R);
  assert.equal(nov.fixed, (28000 + 1200 + 600) * R);
  assert.equal(flexByDay(nov, 8), (1620 + 1860) * R, "the ₹2,400 DMart run was on the 10th");
});

test("payees use the payee field, else a name from the note", () => {
  const top = topPayees(hist[1], hist[0]);
  const big = top.find((p) => p.name === "BigBasket");
  assert.equal(big.amount, 9000 * R);
  assert.equal(big.previous, null, "new this month");
  assert.ok(top.some((p) => p.name === "Swiggy lunch" && p.amount === 6200 * R));
});

test("weekday averages: Monday 16 Nov had ₹1,820 over three Mondays so far", () => {
  const avg = weekdayAverages([hist[2]], DEMO.today);
  assert.equal(avg.length, 7);
  assert.equal(Math.round(avg[0] / R), Math.round(1820 / 3));
});

test("suggested limits and the next-cycle forecast", () => {
  const full = hist.filter((c) => !c.partial);
  const s = suggestLimits(
    [
      { id: "dine", name: "Dining out", monthly_limit: 5000 * R },
      { id: "groc", name: "Groceries", monthly_limit: 10000 * R },
      { id: "health", name: "Health", monthly_limit: 0 },
    ],
    full,
  );
  // 70th percentile over Sep (nothing) + Oct: Groceries 6,300 -> 6,500, under 90% of 10,000. Dining out
  // 4,340 -> 4,500 is not under 90% of 5,000. Health never used: no suggestion.
  assert.deepEqual(
    s.map((x) => [x.name, x.tag, x.to / R]),
    [["Groceries", "Lower", 6500]],
  );
  const f = forecastNext({
    settings: DEMO.settings,
    fixed: DEMO.categories.filter((c) => c.type === "fixed"),
    recurringItems: DEMO.recurringItems,
    flex: [],
    fullCycles: full,
    lastIncome: 0,
  });
  assert.equal(f.income, 100000 * R);
  assert.equal(f.savings, 30000 * R);
  assert.equal(f.fixedTotal, 35300 * R);
  assert.equal(f.left, (100000 - 30000 - 35300) * R, "every recurring item here belongs to a fixed bill");
});

test("grouping: pay-day cycles or calendar months", () => {
  const txs = [
    { id: "a", type: "income", amount: 100 * R, date: "2026-10-25" },
    { id: "b", type: "expense", category_id: "groc", amount: 10 * R, date: "2026-11-03" },
    // Early salary: arrives 23 Nov, counted toward the cycle starting 25 Nov.
    { id: "c", type: "income", amount: 120 * R, date: "2026-11-23", counts_from: "2026-11-25" },
  ];
  const base = {
    transactions: txs,
    categories: DEMO.categories,
    schedule: [{ payDay: 25 }],
    today: "2026-11-28",
    count: 2,
  };

  const cycles = cycleHistory(base);
  assert.deepEqual(
    cycles.map((c) => [c.period.startStr, c.period.endStr, c.income / R, c.flex / R]),
    [
      ["2026-10-25", "2026-11-24", 100, 10],
      ["2026-11-25", "2026-12-24", 120, 0],
    ],
    "cycle mode: the early salary counts toward the cycle it was meant for",
  );

  const months = cycleHistory({ ...base, grouping: "month" });
  assert.deepEqual(
    months.map((c) => [c.period.startStr, c.period.endStr, c.label, c.income / R, c.flex / R, c.partial]),
    [
      ["2026-10-01", "2026-10-31", "Oct", 100, 0, false],
      ["2026-11-01", "2026-11-30", "Nov", 120, 10, true],
    ],
    "month mode: calendar months, entries by their real date (as on a bank statement)",
  );
  assert.deepEqual(reportSchedule([{ payDay: 25 }], "month"), [{ payDay: 1 }]);
  assert.deepEqual(reportSchedule([{ payDay: 25 }]), [{ payDay: 25 }]);
});

test("trip expenses stay out of everyday analysis: counted only in the cycle's trip total", () => {
  const trip = {
    id: "tx",
    type: "expense",
    trip_id: "tr1",
    category_id: "dine",
    amount: 5000 * R,
    date: "2026-11-05",
    payee: "Goa shack",
  };
  const base = {
    transactions: DEMO.transactions,
    categories: DEMO.categories,
    schedule: [{ payDay: 1 }],
    today: DEMO.today,
    count: 1,
  };
  const [before] = cycleHistory(base);
  const [after] = cycleHistory({ ...base, transactions: [...DEMO.transactions, trip] });
  assert.equal(after.flex, before.flex);
  assert.equal(after.fixed, before.fixed);
  assert.deepEqual(after.daily, before.daily);
  assert.deepEqual([...after.byCat], [...before.byCat]);
  assert.equal(after.trip - before.trip, 5000 * R);
  assert.equal(
    topPayees(after, null, 50).some((p) => p.name === "Goa shack"),
    false,
  );
});
