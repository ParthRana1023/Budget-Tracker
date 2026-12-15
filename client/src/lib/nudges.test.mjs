import test from "node:test";
import assert from "node:assert/strict";
import { debtMilestones, netWorthDue, overallPace, priceUps } from "./nudges.mjs";

// Payday on the 1st: cycles are calendar months. Today is 12 Dec 2026, day 12.
const SETTINGS = { month_start_day: 1, plan_changes: [] };
const CATS = [
  { id: "food", name: "Food", type: "flexible" },
  { id: "fun", name: "Fun", type: "flexible" },
  { id: "rent", name: "Rent", type: "fixed" },
];
const ex = (date, amount, category_id = "food", over = {}) => ({ type: "expense", date, amount, category_id, ...over });
// Usual everyday spend by day 12: 400 (Sep 300, Oct 400, Nov 500); rent is fixed and left out.
const HISTORY = [
  ex("2026-09-01", 30000),
  ex("2026-10-01", 40000),
  ex("2026-11-01", 50000),
  ex("2026-11-02", 900000, "rent"),
];
const pace = (now, over = {}) =>
  overallPace({
    transactions: [...HISTORY, ...now],
    categories: CATS,
    settings: SETTINGS,
    today: "2026-12-12",
    minAmount: 10000,
    ...over,
  });

test("overallPace: all everyday categories together, in steps of 25% and 50%", () => {
  assert.deepEqual(pace([ex("2026-12-03", 50000), ex("2026-12-04", 10000, "fun")]), {
    cycleStart: "2026-12-01",
    day: 12,
    spent: 60000,
    usual: 40000,
    pct: 50,
    step: 50,
  });
  assert.equal(pace([ex("2026-12-03", 52000)])?.step, 25);
  assert.equal(pace([ex("2026-12-03", 48000)]), null); // 20%
  assert.equal(pace([ex("2026-12-03", 48000, "food"), ex("2026-12-04", 900000, "rent")]), null); // rent doesn't count
  assert.equal(pace([ex("2026-12-03", 60000)], { minAmount: 50000 }), null); // under the minimum over
  assert.equal(pace([ex("2026-12-02", 90000)], { today: "2026-12-04" }), null); // before day 5
});

test("priceUps: a bill logged this week 5% and 10.00 over its amount", () => {
  const items = [
    { id: "net", name: "Fibernet", type: "expense", amount: 70000 },
    { id: "pay", name: "Salary", type: "income", amount: 70000 },
  ];
  const bill = (amount, date = "2026-12-10", over = {}) => ({
    type: "expense",
    amount,
    date,
    external_id: "recurring:net:2026-12",
    ...over,
  });
  const run = (transactions) => priceUps({ transactions, recurringItems: items, today: "2026-12-12" });
  assert.deepEqual(run([bill(80000)]), [{ itemId: "net", name: "Fibernet", was: 70000, now: 80000, pct: 14 }]);
  assert.deepEqual(run([bill(70500)]), []); // under 5%
  assert.deepEqual(run([bill(80000, "2026-12-01")]), []); // logged over a week ago
  assert.deepEqual(run([bill(80000, "2026-12-10", { debt_id: "l1" })]), []); // a loan prepayment
  assert.deepEqual(run([{ type: "expense", amount: 99999, date: "2026-12-10" }]), []); // not a bill
});

test("debtMilestones: crossed lately, one EMI left, paid off", () => {
  // 0%, 4 EMIs of 25,000 on the 1st, Sep to Dec.
  const loan = { id: "l", name: "Phone", principal: 100000, rate: 0, tenure_months: 4, start_date: "2026-08-01" };
  const keys = (today) => debtMilestones([loan], [], today).map((m) => m.key);
  assert.deepEqual(keys("2026-08-20"), []);
  assert.deepEqual(keys("2026-09-10"), ["p25"]);
  assert.deepEqual(keys("2026-10-15"), ["p50"]);
  assert.deepEqual(keys("2026-11-15"), ["last"]);
  assert.deepEqual(keys("2026-12-10"), ["done"]);
  assert.deepEqual(keys("2027-02-01"), []); // paid off over a month ago
  assert.equal(debtMilestones([loan], [], "2026-10-15")[0].paidPct, 50);
});

test("debtMilestones: an old loan added part-paid doesn't nudge for what it passed long ago", () => {
  const old = { id: "o", name: "Car", principal: 100000, rate: 0, tenure_months: 10, start_date: "2026-01-01" };
  assert.deepEqual(debtMilestones([old], [], "2026-07-20"), []); // 60% paid, 50% crossed in June
});

test("netWorthDue: the 1st to 3rd", () => {
  assert.equal(netWorthDue("2026-12-01"), true);
  assert.equal(netWorthDue("2026-12-03"), true);
  assert.equal(netWorthDue("2026-12-04"), false);
});
