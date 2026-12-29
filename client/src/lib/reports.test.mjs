import test from "node:test";
import assert from "node:assert/strict";
import {
  cycleHistory,
  comparisonPeriods,
  flexByDay,
  forecastNext,
  monthOverMonth,
  overviewTotals,
  planAheadHistory,
  recentSalary,
  reportSchedule,
  spendingTier,
  suggestLimits,
  suggestPlanLimits,
  topPayees,
  weekdayAverages,
} from "./reports.mjs";
import { demoAccount, R } from "./demoAccount.fixture.mjs";

const DEMO = demoAccount();

test("overview totals reconcile trip splits, cycle set-asides and card payments", () => {
  const input = {
    transactions: [
      { type: "income", amount: 1000, income_type: "salary", date: "2026-11-01" },
      { type: "income", amount: 200, date: "2026-12-01" },
      { type: "expense", amount: 100, category_id: "bills", date: "2026-11-12" },
      { type: "expense", amount: 150, category_id: "food", date: "2026-11-12" },
      {
        type: "expense",
        amount: 120,
        trip_id: "trip",
        split: [
          { category_id: "bills", amount: 50 },
          { category_id: "food", amount: 70 },
        ],
        date: "2026-11-20",
      },
      { type: "expense", amount: 90, from_reserve: true, date: "2026-11-21" },
      { type: "card_payment", amount: 40, date: "2026-12-03" },
      { type: "savings_transfer", amount: 100, date: "2026-11-18" },
      { type: "savings_transfer", amount: 60, source: "rollover", date: "2026-11-30" },
      { type: "savings_transfer", amount: 80, source: "held_savings", date: "2026-12-02" },
    ],
    categories: [
      { id: "bills", type: "fixed" },
      { id: "food", type: "flexible" },
    ],
    schedule: [{ payDay: 1 }],
    today: "2026-12-09",
    settings: { savings_amount: 300 },
  };
  const withoutTrips = overviewTotals(cycleHistory(input));
  assert.deepEqual(withoutTrips, {
    income: 1200,
    salary: 1000,
    otherIncome: 200,
    spent: 250,
    fixed: 100,
    flexible: 150,
    tripSpending: 0,
    saved: 360,
    setAside: 200,
    savedRollover: 60,
    otherSaved: 100,
    cardPayments: 40,
  });
  assert.deepEqual(overviewTotals(cycleHistory({ ...input, includeTrips: true }), true), {
    ...withoutTrips,
    spent: 370,
    tripSpending: 120,
  });
});

test("completed cycles count funded set-aside and saved rollover once", () => {
  const transactions = [
    { type: "income", amount: 1000, date: "2026-09-01" },
    { type: "savings_transfer", amount: 100, date: "2026-09-05" },
    { type: "savings_transfer", amount: 70, date: "2026-09-30", source: "rollover" },
    { type: "carry_over", amount: 50, date: "2026-09-30", counts_from: "2026-10-01", source: "rollover" },
    { type: "income", amount: 200, date: "2026-10-01" },
    { type: "savings_transfer", amount: 40, date: "2026-10-20", source: "rollover" },
    { type: "savings_transfer", amount: 90, date: "2026-10-21", source: "held_savings" },
    { type: "carry_over", amount: 80, date: "2026-10-31", counts_from: "2026-11-01", source: "rollover" },
    { type: "income", amount: 1000, date: "2026-12-01" },
    { type: "savings_transfer", amount: 60, date: "2026-12-04" },
  ];
  const cycles = cycleHistory({
    transactions,
    categories: [],
    schedule: [{ payDay: 1 }],
    today: "2026-12-09",
    settings: {
      savings_amount: 300,
      plan_changes: [
        { field: "save_amt", applies: "start", to_value: 250 },
        { field: "save_amt", applies: "next", effective_from: "2026-10-01", to_value: 300 },
      ],
    },
  });
  assert.deepEqual(
    cycles.map((c) => [c.setAside, c.totalSaved, c.rate]),
    [
      [150, 320, 32],
      [200, 240, 120],
      [0, 0, null],
      [0, 60, 6],
    ],
  );
});

test("calendar reports count the remainder of a payday cycle's set-aside in the month it closes", () => {
  const cycles = cycleHistory({
    transactions: [
      { type: "income", amount: 1000, date: "2027-01-26", counts_from: "2027-01-28" },
      { type: "savings_transfer", amount: 100, date: "2027-01-29" },
      { type: "savings_transfer", amount: 25, date: "2027-02-27", source: "rollover" },
      { type: "income", amount: 1200, date: "2027-02-28" },
    ],
    categories: [],
    settings: { savings_amount: 300 },
    schedule: [{ payDay: 28 }],
    today: "2027-02-28",
    grouping: "month",
  });
  assert.deepEqual(
    cycles.map((c) => [c.key, c.income, c.setAside, c.totalSaved]),
    [
      ["2027-01-01", 1000, 0, 100],
      ["2027-02-01", 1200, 200, 225],
    ],
  );
});

test("forecast pay uses recent salaries and ignores reimbursements and irregular income", () => {
  const periods = ["09", "10", "11"].map((month) => ({
    startStr: `2026-${month}-01`,
    endStr: `2026-${month}-30`,
  }));
  const income = (date, amount, income_type) => ({ type: "income", date, amount, income_type });
  const entries = [
    income("2026-09-01", 50000, "salary"),
    income("2026-10-01", 51000, "salary"),
    income("2026-11-01", 130000, "salary"),
    income("2026-11-03", 500000, "other"),
  ];
  assert.equal(recentSalary(entries, periods), 51000);
  assert.equal(recentSalary(entries.slice(-1), periods), 0);
});

test("Plan ahead learns from complete cycles and separates one-offs from repeated large costs", () => {
  const settings = { month_start_day: 1 };
  const categories = ["food", "one-off", "large-regular"].map((id) => ({ id, type: "flexible" }));
  const expense = (date, category_id, amount, fields = {}) => ({
    type: "expense",
    date,
    category_id,
    amount,
    ...fields,
  });
  const transactions = ["09", "10", "11"].flatMap((month) => [
    ...Array.from({ length: 10 }, (_, i) =>
      expense(`2026-${month}-${String(1 + i * 3).padStart(2, "0")}`, "food", 10_000),
    ),
    expense(`2026-${month}-15`, "large-regular", 500_000),
    expense(`2026-${month}-16`, "food", 20_000, { external_id: "recurring:sub:" + month }),
  ]);
  transactions.push(expense("2026-08-01", "food", 500_000), expense("2026-10-16", "one-off", 900_000));
  const input = {
    transactions,
    settings,
    categories,
    today: "2026-12-20",
    next: { startStr: "2027-01-01", totalDays: 31 },
    recurringItems: [{ category_id: "food", type: "expense", active: true, amount: 20_000 }],
  };
  const history = planAheadHistory(input);
  assert.equal(history.cycles.length, 3, "the sparse August and partial December are excluded");
  assert.equal(
    history.cycles[0].byCat.get("food"),
    123_333,
    "regular spend adjusted to 31 days, then known recurring payment added",
  );
  assert.equal(
    history.cycles[1].spend,
    600_000,
    "repeated large costs stay; the one-off and scheduled expense stay out of everyday spend",
  );
  assert.equal(history.observed.has("one-off"), false);
  assert.equal(
    planAheadHistory({ ...input, transactions: transactions.filter((entry) => entry.date >= "2026-10-01") }).typical,
    null,
  );
});

test("Plan ahead suggests higher limits only for repeated overspending with forecast room", () => {
  const categories = [{ id: "food", name: "Food", monthly_limit: 500 * R }];
  const history = {
    cycles: Array.from({ length: 4 }, () => ({ byCat: new Map([["food", 1_000 * R]]) })),
    observed: new Set(["food"]),
    typical: 1_000 * R,
  };
  assert.deepEqual(suggestPlanLimits(categories, history, new Map(), 1_200 * R), []);
  assert.equal(suggestPlanLimits(categories, history, new Map(), 1_500 * R)[0]?.tag, "Raise");
});

test("the next-cycle forecast groups unpaid cards and scheduled loan payments without counting linked bills twice", () => {
  const fixed = [{ id: "fixed", monthly_limit: 30_000 }];
  const recurringItems = [
    { id: "fixed-emi", active: true, type: "expense", amount: 4_000, category_id: "fixed" },
    { id: "other-emi", active: true, type: "expense", amount: 6_000 },
    { id: "subscription", active: true, type: "expense", amount: 3_000 },
  ];
  const loan = { rate: 0, tenure_months: 12, start_date: "2026-09-10" };
  const result = forecastNext({
    settings: { take_home_pay: 100_000, savings_pct: 0 },
    fixed,
    recurringItems,
    flex: [],
    fullCycles: [],
    lastIncome: 0,
    next: { startStr: "2026-11-01", endStr: "2026-11-30" },
    today: "2026-10-20",
    cards: [{ id: "card", name: "Visa", statement_day: 20, due_day: 5, opening_balance: 0 }],
    transactions: [
      { card_id: "card", type: "expense", payment_method: "credit_card", amount: 2_000, date: "2026-10-15" },
    ],
    debts: [
      { ...loan, id: "loan-a", name: "Home loan", principal: 48_000, recurring_item_id: "fixed-emi" },
      { ...loan, id: "loan-b", name: "Car loan", principal: 72_000, recurring_item_id: "other-emi" },
    ],
  });
  assert.equal(result.fixedTotal, 26_000);
  assert.equal(result.subsTotal, 3_000);
  assert.equal(result.debtTotal, 12_000);
  assert.equal(result.left, 59_000);
});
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

test("month over month separates savings, investments, bills, spending and outstanding debt", () => {
  const categories = [{ id: "rent", type: "fixed" }];
  const transactions = [
    { type: "savings_transfer", date: "2026-10-02", amount: 1000 },
    { type: "savings_transfer", date: "2026-10-31", amount: 300, source: "rollover" },
    { type: "income", date: "2026-10-01", amount: 5000 },
    { type: "expense", date: "2026-10-03", amount: 400, category_id: "rent" },
    { type: "expense", date: "2026-10-06", amount: 300, card_id: "a", payment_method: "credit_card" },
    { id: "emi", type: "expense", date: "2026-10-07", amount: 800, category_id: "rent" },
    { type: "card_payment", date: "2026-10-10", amount: 100, card_id: "a" },
    { type: "card_payment", date: "2026-11-02", amount: 100, card_id: "a" },
    { type: "expense", date: "2026-11-03", amount: 50, card_id: "a", payment_method: "credit_card" },
    { type: "carry_over", date: "2026-11-30", counts_from: "2026-12-01", amount: 3000 },
  ];
  const today = "2026-12-10";
  const settings = {
    plan_changes: [
      { field: "save_amt", applies: "start", effective_from: "2026-10-01", to_value: 800 },
      { field: "save_amt", applies: "next", effective_from: "2026-11-01", to_value: 2000 },
    ],
  };
  const cycles = cycleHistory({ transactions, categories, settings, schedule: [{ payDay: 1 }], today, count: 3 });
  const cards = [
    { id: "a", name: "Card A", statement_day: 1, due_day: 20 },
    { id: "b", name: "Card B", statement_day: 1, due_day: 20, opening_balance: 50, created_at: "2026-11-04T12:00:00Z" },
  ];
  const investments = [{ id: "fd", name: "Deposit", kind: "fd", amount: 200, start_date: "2026-10-08" }];
  const rows = monthOverMonth(cycles, {
    transactions,
    categories,
    investments,
    cards,
    debts: [],
    payments: [{ transaction_id: "emi" }],
    today,
  });
  assert.deepEqual(
    rows.map(({ savings, invested, bills, debt, spent, unpaidSpent, otherSpent }) => [
      savings,
      invested,
      bills,
      debt,
      spent,
      unpaidSpent,
      otherSpent,
    ]),
    [
      [1100, 200, 400, 200, 300, 200, 100],
      [0, 0, 0, 200, 50, 50, 0],
      [0, 0, 0, 200, 0, 0, 0],
    ],
  );
});

test("payees use the payee field, else a name from the note", () => {
  const top = topPayees(hist[1], []);
  const big = top.find((p) => p.name === "BigBasket");
  assert.equal(big.amount, 9000 * R);
  assert.equal(big.previous, null, "new this month");
  assert.ok(top.some((p) => p.name === "Swiggy lunch" && p.amount === 6200 * R));
});

test("payee comparisons use the selected months and match the elapsed day", () => {
  const expense = (date, amount) => ({ type: "expense", date, amount, payee: "Market" });
  const history = cycleHistory({
    transactions: [
      expense("2026-08-01", 500),
      expense("2026-10-01", 100),
      expense("2026-10-20", 9900),
      expense("2026-11-01", 150),
      expense("2026-11-10", 9000),
    ],
    categories: [],
    schedule: [{ payDay: 1 }],
    today: "2026-11-05",
    count: 13,
  });
  const current = history.at(-1);
  assert.equal(topPayees(current, comparisonPeriods(history, 1))[0].previous, 100);
  const periods = comparisonPeriods(history, 12);
  assert.deepEqual(
    periods.map((cycle) => cycle.label),
    ["Aug", "Sep", "Oct"],
  );
  const [payee] = topPayees(current, periods);
  assert.equal(payee.previous, 200, "tracked months with no spend count as zero");
  assert.equal(payee.amount, 150);
});

test("weekday averages: Monday 16 Nov had ₹1,820 over three Mondays so far", () => {
  const avg = weekdayAverages([hist[2]], DEMO.today);
  assert.equal(avg.length, 7);
  assert.equal(Math.round(avg[0] / R), Math.round(1820 / 3));
});

test("spending tiers distinguish weekday averages even when one calendar day costs much more", () => {
  const averages = [1051, 194, 370, 109, 119, 325, 140].map((amount) => amount * R);
  const weekdays = { highest: Math.max(...averages) };
  const calendar = { highest: 6000 * R };
  assert.deepEqual(
    averages.map((amount) => spendingTier(amount, weekdays)),
    [2, 0, 1, 0, 0, 0, 0],
  );
  assert.equal(spendingTier(averages[0], calendar), 0, "the calendar still has its own scale");
  assert.equal(spendingTier(800 * R, { ...calendar, dailyBudget: 1000 * R }), 1);
  assert.equal(spendingTier(1001 * R, { ...calendar, dailyBudget: 1000 * R }), 2);
  assert.equal(spendingTier(0, weekdays), null);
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
    topPayees(after, [], 50).some((p) => p.name === "Goa shack"),
    false,
  );
});
