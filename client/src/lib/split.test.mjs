import test from "node:test";
import assert from "node:assert/strict";
import { categoryParts, rescaleSplit, splitProblem } from "./split.mjs";
import { ledgerMatch } from "./ledgerSearch.mjs";
import { buildCycleModel } from "./cycleModel.mjs";
import { cycleHistory } from "./reports.mjs";
import { projectUntilPayday } from "./untilPayday.mjs";
import { demoAccount, R } from "./demoAccount.fixture.mjs";

const DEMO = demoAccount();
// ₹1,000 at DMart: ₹600 groceries, ₹400 dining. category_id keeps the first part.
const split = {
  id: "s1",
  type: "expense",
  amount: 1000 * R,
  date: DEMO.today,
  note: "DMart",
  category_id: "groc",
  split: [
    { category_id: "groc", amount: 600 * R },
    { category_id: "dine", amount: 400 * R },
  ],
};

test("categoryParts: a split's parts, or the whole amount in its one category", () => {
  assert.deepEqual(categoryParts(split), split.split);
  assert.deepEqual(categoryParts({ amount: "500", category_id: "x" }), [{ category_id: "x", amount: 500 }]);
  assert.deepEqual(categoryParts({ amount: 5, category_id: null, split: [] }), [{ category_id: null, amount: 5 }]);
});

test("each part counts in its own category: dashboard, reports, until payday", () => {
  const before = buildCycleModel(DEMO);
  const m = buildCycleModel({ ...DEMO, transactions: [...DEMO.transactions, split] });
  assert.equal(m.spentByCat.get("groc") - before.spentByCat.get("groc"), 600 * R);
  assert.equal(m.spentByCat.get("dine") - before.spentByCat.get("dine"), 400 * R);
  assert.equal(m.flexSpent - before.flexSpent, 1000 * R, "the whole amount is spent once");

  const args = { categories: DEMO.categories, schedule: [{ payDay: 1 }], today: DEMO.today, count: 1 };
  const [a] = cycleHistory({ ...args, transactions: DEMO.transactions });
  const [b] = cycleHistory({ ...args, transactions: [...DEMO.transactions, split] });
  assert.equal(b.byCat.get("groc") - a.byCat.get("groc"), 600 * R);
  assert.equal(b.byCat.get("dine") - (a.byCat.get("dine") ?? 0), 400 * R);

  // Split with a fixed bill: only the flexible part is everyday spending.
  const withRent = {
    ...split,
    split: [
      { category_id: "rent", amount: 700 * R },
      { category_id: "dine", amount: 300 * R },
    ],
  };
  const txs = [...DEMO.transactions, withRent];
  const run = (transactions) =>
    projectUntilPayday({
      ...DEMO,
      transactions,
      model: buildCycleModel({ ...DEMO, transactions }),
      weekPattern: false,
    });
  const base = run(DEMO.transactions);
  assert.equal(
    Math.round((run(txs).pace - base.pace) * DEMO.period.daysElapsed),
    300 * R,
    "the rent part isn't in the pace",
  );
});

test("rescaleSplit: in proportion, the last part absorbs the rounding", () => {
  const parts = [
    { category_id: "a", amount: 60000 },
    { category_id: "b", amount: 40000 },
  ];
  assert.deepEqual(rescaleSplit(parts, 99999), [
    { category_id: "a", amount: 59999 },
    { category_id: "b", amount: 40000 },
  ]);
  const three = rescaleSplit(
    [
      { category_id: "a", amount: 1 },
      { category_id: "b", amount: 1 },
      { category_id: "c", amount: 1 },
    ],
    100,
  );
  assert.deepEqual(
    three.map((p) => p.amount),
    [33, 33, 34],
  );
  assert.equal(
    rescaleSplit(parts, 9e15).reduce((s, p) => s + p.amount, 0),
    9e15,
    "no precision lost",
  );
});

test("splitProblem: categories, amounts and the total", () => {
  const money = (n) => `₹${n}`;
  assert.equal(
    splitProblem(
      [
        { category_id: "a", amount: 60 },
        { category_id: "b", amount: 40 },
      ],
      100,
      money,
    ),
    null,
  );
  assert.equal(
    splitProblem(
      [
        { category_id: "", amount: 60 },
        { category_id: "b", amount: 40 },
      ],
      100,
      money,
    ),
    "Give each part a category and an amount.",
  );
  assert.equal(
    splitProblem(
      [
        { category_id: "a", amount: 60 },
        { category_id: "b", amount: 30 },
      ],
      100,
      money,
    ),
    "Assign the last ₹10 to a category.",
  );
  assert.equal(
    splitProblem(
      [
        { category_id: "a", amount: 60 },
        { category_id: "b", amount: 50 },
      ],
      100,
      money,
    ),
    "The parts add up to ₹10 more than the total.",
  );
});

test("ledgerMatch: text, split categories, income, card bill paid, amounts", () => {
  const names = { groc: "Groceries", dine: "Dining out" };
  const cat = (id) => names[id];
  assert.equal(ledgerMatch(split, "", cat), true);
  assert.equal(ledgerMatch(split, "dmart", cat), true, "note");
  assert.equal(ledgerMatch(split, "DINING", cat), true, "a split part's category");
  assert.equal(ledgerMatch({ ...split, payee: "Ravi Stores" }, "ravi", cat), true, "payee");
  assert.equal(ledgerMatch({ type: "income", amount: 5 }, "inc", cat), true);
  assert.equal(ledgerMatch({ type: "card_payment", amount: 5 }, "card bill", cat), true);
  assert.equal(ledgerMatch({ type: "expense", amount: 145000 }, "450", cat), true, "₹1,450 matches 450");
  assert.equal(ledgerMatch({ type: "expense", amount: 145000 }, "1,450", cat), true);
  assert.equal(ledgerMatch({ type: "expense", amount: 500 }, "5", cat), false, "one digit doesn't match amounts");
  assert.equal(ledgerMatch(split, "zomato", cat), false);
});
