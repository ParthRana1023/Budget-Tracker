import test from "node:test";
import assert from "node:assert/strict";
import {
  CARRY_ALL,
  REVIEW_DAYS,
  cardDebtCarry,
  lastCycleChange,
  leftoverAt,
  liveGoals,
  resolveRule,
  rolloverParts,
} from "./rollover.mjs";
import { addDaysStr } from "./cycle.mjs";
import { buildCycleModel } from "./cycleModel.mjs";
import { demoAccount, R } from "./demoAccount.fixture.mjs";
import { cycleFor, parseLocalDate, paySchedule } from "./periods.mjs";

const DEMO = demoAccount();
const live = new Set(["g1", "g2"]);

test("the pre-payday review notice is due only on the final day of the cycle", () => {
  const schedule = paySchedule({ month_start_day: 28 });
  const reviewDue = (date) => cycleFor(parseLocalDate(date), schedule).daysRemaining <= REVIEW_DAYS;
  assert.equal(reviewDue("2026-12-26"), false);
  assert.equal(reviewDue("2026-12-27"), true);
  assert.equal(reviewDue("2026-12-28"), false);
});

test("unpaid card debt carries across cycles and payment uses the set-aside once", () => {
  const card = { id: "card", name: "Visa", statement_day: 20, due_day: 5, opening_balance: 1000 * R };
  const purchase = {
    id: "purchase",
    type: "expense",
    date: "2026-10-22",
    amount: 4000 * R,
    card_id: card.id,
    payment_method: "credit_card",
  };
  const payment = { id: "payment", type: "card_payment", date: "2026-11-15", amount: 2000 * R, card_id: card.id };
  const before = [...DEMO.transactions, purchase];
  const after = [...before, payment];
  const model = (transactions) =>
    buildCycleModel({
      ...DEMO,
      transactions,
      cardDebtCarry: cardDebtCarry({ ...DEMO, cards: [card], transactions }),
    });
  assert.equal(model(before).cardDebtCarry, 5000 * R);
  assert.equal(model(before).safe, buildCycleModel(DEMO).safe - 5000 * R);
  assert.equal(model(after).safe, model(before).safe);
  const next = { ...DEMO, period: { startStr: "2026-12-01" }, cards: [card], transactions: after };
  assert.equal(cardDebtCarry(next), 3000 * R);
  assert.equal(cardDebtCarry({ ...next, transactions: [...after, { ...payment, amount: 3000 * R }] }), 0);
});

test("a backdated card purchase after payday is covered by the last-cycle adjustment once", () => {
  const card = { id: "card", name: "Visa", statement_day: 20, due_day: 5 };
  const existing = {
    id: "old",
    type: "expense",
    date: "2026-10-20",
    card_id: card.id,
    payment_method: "credit_card",
    amount: 1000 * R,
  };
  const transactions = [existing, { ...existing, id: "late", amount: 300 * R }];
  const atPayday = [existing];
  const period = { startStr: "2026-11-01" };
  const priorPeriod = { ...DEMO.period, startStr: "2026-10-01", endStr: "2026-10-31" };
  assert.equal(cardDebtCarry({ ...DEMO, cards: [card], transactions, period, atPayday }), 1000 * R);
  assert.equal(lastCycleChange({ ...DEMO, transactions, atPayday, period: priorPeriod }), -300 * R);
});

test("a leftover at 0 or below moves nothing", () => {
  assert.equal(leftoverAt({ safe: -500 }), 0);
  assert.deepEqual(rolloverParts(0, CARRY_ALL, live), { carried: 0, saved: 0, goals: [] });
  assert.deepEqual(rolloverParts(-10, { carry: 5000, savings: 5000 }, live), { carried: 0, saved: 0, goals: [] });
});

test("the parts always add up to the leftover", () => {
  for (let i = 0; i < 500; i++) {
    const leftover = Math.floor(Math.random() * 10_000_000);
    const a = Math.floor(Math.random() * 10001),
      b = Math.floor(Math.random() * (10001 - a)),
      c = Math.floor(Math.random() * (10001 - a - b));
    const rule = {
      carry: a,
      savings: b,
      goals: [
        { goal_id: "g1", share: c },
        { goal_id: "g2", share: 10000 - a - b - c },
      ].filter((g) => g.share > 0),
    };
    const p = rolloverParts(leftover, rule, live);
    assert.equal(p.carried + p.saved + p.goals.reduce((s, g) => s + g.amount, 0), leftover);
    assert.ok(p.goals.every((g) => g.amount > 0));
  }
});

test("the rounding remainder goes into the carry", () => {
  const p = rolloverParts(100, { carry: 0, savings: 3333, goals: [{ goal_id: "g1", share: 6667 }] }, live);
  assert.deepEqual([p.carried, p.saved, p.goals[0].amount], [1, 33, 66]);
});

test("a goal that can't take money any more gives its share to savings", () => {
  const rule = {
    carry: 5000,
    savings: 0,
    goals: [
      { goal_id: "g1", share: 2000 },
      { goal_id: "old", share: 3000 },
    ],
  };
  assert.deepEqual(rolloverParts(10000, rule, live), {
    carried: 5000,
    saved: 3000,
    goals: [{ goal_id: "g1", amount: 2000 }],
  });
  const goals = [
    { id: "main", target_amount: 1000 },
    { id: "sub", target_amount: 1000, parent_id: "main" },
    { id: "done", target_amount: 1000, saved_before: 600 },
    { id: "open", target_amount: 1000 },
  ];
  assert.deepEqual(
    [...liveGoals(goals, [{ goal_id: "done", amount: 400 }])],
    ["sub", "open"],
    "no main goals, none reached",
  );
});

test("rule order: this cycle's review, then the last one, then carry it all", () => {
  const review = { rule: { carry: 0, savings: 10000 } },
    last = { rule: { carry: 5000, savings: 5000 } };
  assert.deepEqual(resolveRule(review, last), { rule: review.rule, source: "review" });
  assert.deepEqual(resolveRule(null, last), { rule: last.rule, source: "last" });
  assert.deepEqual(resolveRule(null, null), { rule: CARRY_ALL, source: "default" });
});

test("a carry lowers the old cycle's safe to spend and raises the new one's", () => {
  const before = buildCycleModel(DEMO);
  const start = DEMO.period.startStr,
    end = DEMO.period.endStr;
  const carryIn = { id: "c1", type: "carry_over", amount: 2000 * R, date: addDaysStr(start, -1), counts_from: start };
  const carryOut = { id: "c2", type: "carry_over", amount: 500 * R, date: end, counts_from: addDaysStr(end, 1) };
  const m = buildCycleModel({ ...DEMO, transactions: [...DEMO.transactions, carryIn, carryOut] });
  assert.equal(m.carryIn, 2000 * R);
  assert.equal(m.carryOut, 500 * R);
  assert.equal(m.safe - before.safe, 1500 * R);
  // A carry alone (no salary logged yet) is already safe to spend.
  const bare = buildCycleModel({ ...DEMO, categories: [], transactions: [carryIn], settings: null });
  assert.equal(bare.safe, 2000 * R);
});

test("rollover savings are counted outside the savings target", () => {
  const before = buildCycleModel(DEMO);
  const saved = { id: "r1", type: "savings_transfer", amount: 1000 * R, date: DEMO.today, source: "rollover" };
  const m = buildCycleModel({ ...DEMO, transactions: [...DEMO.transactions, saved] });
  assert.equal(before.safe - m.safe, 1000 * R, "not absorbed by max(target, saved)");
});

// v5 Phase 0b, approach A: changes to a cycle after its payday land on the next cycle.
const after = (/** @type {any[]} */ transactions, over = {}) =>
  lastCycleChange({ ...DEMO, transactions, atPayday: DEMO.transactions, ...over });
const day = DEMO.period.startStr;

test("no payday yet for the earlier cycle: nothing to move", () => {
  assert.equal(lastCycleChange({ ...DEMO, atPayday: null }), 0);
});

test("unchanged entries move nothing, even when limits changed at payday", () => {
  assert.equal(after(DEMO.transactions), 0);
  const categories = DEMO.categories.map((c) => ({ ...c, monthly_limit: Number(c.monthly_limit) * 2 }));
  assert.equal(after(DEMO.transactions, { categories }), 0, "both sides use today's categories");
});

test("a back-dated expense, income or delete moves exactly its amount", () => {
  const lunch = {
    id: "late",
    type: "expense",
    category_id: "dine",
    amount: 2000 * R,
    date: day,
    note: "Late",
    source: "manual",
  };
  assert.equal(after([...DEMO.transactions, lunch]), -2000 * R);
  const refund = { id: "ref", type: "income", amount: 500 * R, date: day, note: "Refund", source: "manual" };
  assert.equal(after([...DEMO.transactions, refund]), 500 * R);
  const spent = DEMO.transactions.find((t) => t.type === "expense" && t.category_id === "groc");
  assert.ok(spent);
  assert.equal(
    after(DEMO.transactions.filter((t) => t !== spent)),
    Number(spent.amount),
    "a deleted expense gives it back",
  );
  const edited = DEMO.transactions.map((t) => (t === spent ? { ...t, amount: Number(t.amount) + 300 * R } : t));
  assert.equal(after(edited), -300 * R, "an edit moves the difference");
});

test("a fixed bill paid within what was reserved moves nothing; above it, the extra", () => {
  const rent = DEMO.categories.find((c) => c.id === "rent");
  const paid = DEMO.transactions.filter((t) => t.category_id === "rent").reduce((s, t) => s + Number(t.amount), 0);
  const left = Number(rent?.monthly_limit) - paid;
  const bill = (/** @type {number} */ amount) => ({
    id: "b",
    type: "expense",
    category_id: "rent",
    amount,
    date: day,
    note: "Rent",
    source: "manual",
  });
  if (left > 0) assert.equal(after([...DEMO.transactions, bill(left)]), 0, "it was already set aside");
  assert.equal(after([...DEMO.transactions, bill(Math.max(0, left) + 700 * R)]), -700 * R);
});

test("an earlier cycle with no income still passes its spending on", () => {
  const noIncome = DEMO.transactions.filter((t) => t.type !== "income");
  const late = {
    id: "late",
    type: "expense",
    category_id: "fuel",
    amount: 900 * R,
    date: day,
    note: "Fuel",
    source: "manual",
  };
  assert.equal(lastCycleChange({ ...DEMO, transactions: [...noIncome, late], atPayday: noIncome }), -900 * R);
});

test("the change comes off this cycle's safe to spend, never shown before income arrives", () => {
  const m = buildCycleModel({ ...DEMO, lastCycleChange: -2000 * R });
  assert.equal(m.safe, buildCycleModel(DEMO).safe - 2000 * R);
  assert.equal(m.lastCycleChange, -2000 * R);
  const empty = buildCycleModel({ ...DEMO, transactions: [], lastCycleChange: -2000 * R });
  assert.equal(empty.safe, 0);
});

test("each change after payday is listed, and the deltas add up to the total", async () => {
  const { lastCycleChanges } = await import("./rollover.mjs");
  const spent = DEMO.transactions.find((t) => t.type === "expense" && t.category_id === "groc");
  const lunch = {
    id: "late",
    type: "expense",
    category_id: "dine",
    amount: 2000 * R,
    date: day,
    note: "Late",
    source: "manual",
    created_at: "2026-11-02T10:00:00Z",
  };
  const gone = DEMO.transactions.find((t) => t.type === "expense" && t.category_id === "dine");
  assert.ok(spent && gone);
  const now = [
    ...DEMO.transactions
      .filter((t) => t !== gone)
      .map((t) => (t === spent ? { ...t, amount: Number(t.amount) + 300 * R, updated_at: "2026-11-03T10:00:00Z" } : t)),
    lunch,
  ];
  const input = { ...DEMO, transactions: now, atPayday: DEMO.transactions };
  const list = lastCycleChanges(input);
  assert.deepEqual(
    list.map((c) => [c.what, c.id]).sort(),
    [
      ["Added", "late"],
      ["Deleted", gone.id],
      ["Edited", spent.id],
    ].sort(),
  );
  assert.equal(
    list.reduce((s, c) => s + c.delta, 0),
    lastCycleChange(input),
  );
  assert.equal(list.find((c) => c.what === "Added")?.delta, -2000 * R);
  assert.deepEqual(lastCycleChanges({ ...input, atPayday: null }), []);
  const noteOnly = DEMO.transactions.map((t) => (t === spent ? { ...t, note: "renamed" } : t));
  assert.deepEqual(lastCycleChanges({ ...DEMO, transactions: noteOnly, atPayday: DEMO.transactions }), []);
});

test("a reached goal whose money was used doesn't take leftover again", () => {
  const goals = [{ id: "g", target_amount: 100, saved_before: 0, parent_id: null }];
  assert.deepEqual(
    [
      ...liveGoals(goals, [
        { goal_id: "g", amount: 100 },
        { goal_id: "g", amount: -100 },
      ]),
    ],
    [],
  );
  assert.deepEqual([...liveGoals(goals, [{ goal_id: "g", amount: 40 }])], ["g"]);
});
