import test from "node:test";
import assert from "node:assert/strict";
import { investNeeds, savingsPool } from "./savings.mjs";

const settings = { take_home_pay: 10000000, savings_pct: 20 };
const schedule = [{ payDay: 1 }];
const today = "2026-12-10";
const fd = { id: "fd", kind: "fd", name: "FD", amount: 1000000, rate: 7, payout: "maturity", start_date: "2026-12-05" };
const old = { ...fd, id: "old", start_date: "2026-01-01" };

test("free savings: each cycle's savings with income, less goals and investments since logging began", () => {
  const transactions = [
    { id: "a", type: "income", amount: 10000000, date: "2026-10-01" },
    // November: nothing came in, so nothing was set aside.
    { id: "b", type: "income", amount: 10000000, date: "2026-12-01" },
  ];
  const contributions = [{ amount: 300000 }, { amount: -100000 }];
  const pool = savingsPool({ settings, transactions, contributions, investments: [fd, old], schedule, today });
  assert.deepEqual(pool, {
    since: "2026-10-01",
    from: "2026-10-01",
    saved: 4000000,
    toGoals: 300000,
    invested: 1000000,
    moved: 0,
    free: 2700000,
  });
});

test("savings moved into safe to spend (money_move) leave the pool", () => {
  const transactions = [
    { id: "a", type: "income", amount: 10000000, date: "2026-12-01" },
    { id: "m", type: "money_move", amount: 500000, date: "2026-12-08", source: "investment_closed" },
  ];
  const pool = savingsPool({ settings, transactions, contributions: [], investments: [], schedule, today });
  assert.equal(pool.moved, 500000);
  assert.equal(pool.free, 2000000 - 500000);
});

test("a closed investment gives back all but its gain; nothing logged yet: this cycle, nothing free", () => {
  const closed = { ...fd, closed_on: "2026-12-08", closed_amount: 1050000, closed_gain: 20000 };
  const tx = [{ id: "a", type: "income", amount: 10000000, date: "2026-12-01" }];
  const pool = savingsPool({ settings, transactions: tx, contributions: [], investments: [closed], schedule, today });
  assert.equal(pool.free, 2030000, "₹10,300 came back: the ₹300 kept interest adds to savings");
  const none = savingsPool({ settings, transactions: [], contributions: [], investments: [], schedule, today });
  assert.deepEqual(none, {
    since: "2026-12-01",
    from: "2026-12-01",
    saved: 0,
    toGoals: 0,
    invested: 0,
    moved: 0,
    free: 0,
  });
});

test("what an investment needs now: instalments so far, the extra on an edit, none if already invested", () => {
  const sip = { id: "s", kind: "sip", name: "SIP", amount: 100000, start_date: "2026-11-05" };
  assert.equal(investNeeds(sip, null, "2026-10-01", today), 200000, "5 Nov and 5 Dec");
  assert.equal(investNeeds({ ...fd, amount: 1500000 }, fd, "2026-10-01", today), 500000);
  assert.equal(investNeeds(old, null, "2026-10-01", today), 0);
});

test("started before last cycle: already invested, even when logging began earlier", () => {
  const tx = [{ id: "a", type: "income", amount: 10000000, date: "2026-10-01" }];
  const oct = { ...fd, start_date: "2026-10-15" };
  const pool = savingsPool({
    settings,
    transactions: tx,
    contributions: [],
    investments: [oct],
    schedule,
    today,
    investedFrom: "2026-11-01",
  });
  assert.deepEqual([pool.from, pool.invested, pool.free], ["2026-11-01", 0, 2000000]);
});
