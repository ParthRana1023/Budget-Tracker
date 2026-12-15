import test from "node:test";
import assert from "node:assert/strict";
import { debtMilestones, netWorthDue, overallPace, priceUps } from "./nudges.mjs";

test("overallPace: 15% and ₹1,000 ahead of an even pace, not in the last 3 days", () => {
  // Even pace by today 20,000.00; spent 24,000.00: 4,000.00 (20%) over.
  const model = (spent, expected = 2000000) => ({ flexSpent: spent, paceDiff: expected - spent, safe: 900000 });
  assert.deepEqual(overallPace(model(2400000), { daysRemaining: 12 }), {
    over: 400000,
    pct: 20,
    daysLeft: 12,
    safe: 900000,
  });
  assert.equal(overallPace(model(2250000), { daysRemaining: 12 }), null); // 12.5%
  assert.equal(overallPace(model(690000, 600000), { daysRemaining: 12 }), null); // 15% but only ₹900 over
  assert.equal(overallPace(model(2400000), { daysRemaining: 3 }), null); // payday is close
  assert.equal(overallPace(model(150000, 0), { daysRemaining: 20 }), null); // no flexible budget
  assert.equal(overallPace({ ...model(2400000), safe: -5 }, { daysRemaining: 12 }).safe, 0);
});

test("priceUps: this week's bill 5% and ₹50 above the time before", () => {
  const items = [
    { id: "net", name: "Fibernet", type: "expense" },
    { id: "pay", name: "Salary", type: "income" },
  ];
  const bill = (amount, date, over = {}) => ({
    type: "expense",
    amount,
    date,
    external_id: `recurring:net:${date.slice(0, 7)}`,
    ...over,
  });
  const run = (transactions) => priceUps({ transactions, recurringItems: items, today: "2026-12-12" });
  const nov = bill(70000, "2026-11-10");
  assert.deepEqual(run([nov, bill(80000, "2026-12-10")]), [
    { itemId: "net", name: "Fibernet", was: 70000, now: 80000, date: "2026-12-10" },
  ]);
  assert.deepEqual(run([nov, bill(73000, "2026-12-10")]), []); // 4%
  assert.deepEqual(run([bill(1000, "2026-11-10"), bill(1060, "2026-12-10")]), []); // 6% but ₹0.60
  assert.deepEqual(run([nov, bill(80000, "2026-12-01")]), []); // logged over a week ago
  assert.deepEqual(run([bill(80000, "2026-12-10")]), []); // nothing to compare with
  assert.deepEqual(run([nov, bill(80000, "2026-12-10", { debt_id: "l1" })]), []); // a loan EMI
  assert.deepEqual(run([nov, { type: "expense", amount: 99999, date: "2026-12-10" }]), []); // not a bill
});

test("debtMilestones: half paid, 3 EMIs left, paid off, from EMIs logged this week", () => {
  // 0%, 10 EMIs of 10,000 on the 1st from Feb 2026; 3 paid before tracking.
  const loan = {
    id: "l",
    name: "Phone",
    principal: 100000,
    rate: 0,
    tenure_months: 10,
    start_date: "2026-01-01",
    paid_before: 3,
  };
  const pay = (date) => ({ debt_id: "l", date, amount: 10000 });
  const old = ["2026-05-02", "2026-06-02"].map(pay); // 5 logged: half paid already
  const keys = (payments, today = "2026-12-12") => debtMilestones([loan], payments, today).map((m) => m.key);
  assert.deepEqual(keys([]), []); // added with its past EMIs
  assert.deepEqual(keys([pay("2026-05-02"), pay("2026-12-10")]), ["half"]);
  assert.deepEqual(keys([...old, pay("2026-07-02"), pay("2026-12-10")]), ["three"]); // 7 logged
  assert.deepEqual(keys([...old, pay("2026-07-02"), pay("2026-08-02")]), []); // nothing new this week
  const all = ["2026-07-02", "2026-08-02", "2026-09-02", "2026-10-02"].map(pay);
  assert.deepEqual(keys([...old, ...all, pay("2026-12-10")]), ["done"]);
  // Backdated but logged today: created_at counts.
  assert.deepEqual(keys([pay("2026-05-02"), { ...pay("2026-06-02"), created_at: "2026-12-11T05:00:00Z" }]), ["half"]);
  const m = debtMilestones([loan], [pay("2026-05-02"), pay("2026-12-10")], "2026-12-12", { extra: 0 })[0];
  assert.deepEqual([m.left, m.emi, m.endDate], [50000, 10000, "2026-11-01"]);
  assert.ok(m.debtFree);
});

test("netWorthDue: the 1st to 3rd", () => {
  assert.equal(netWorthDue("2026-12-01"), true);
  assert.equal(netWorthDue("2026-12-03"), true);
  assert.equal(netWorthDue("2026-12-04"), false);
});
