import assert from "node:assert/strict";
import test from "node:test";
import { allocateTripShares, groupBalances, suggestedPayments } from "./tripSettlement.mjs";

const members = [
  { id: "you", name: "You" },
  { id: "asha", name: "Asha" },
  { id: "rohan", name: "Rohan" },
];
const day = "2027-02-07";
const expense = (id, from_member, shares, date = day) => ({
  id,
  kind: "expense",
  from_member,
  to_member: null,
  shares,
  date,
  amount: Object.values(shares).reduce((total, share) => total + share, 0),
});
const payment = (id, from_member, to_member, amount) => ({
  id,
  kind: "payment",
  from_member,
  to_member,
  amount,
  shares: null,
  date: day,
});

test("a third-party payment settles a chain without the owner making a transfer", () => {
  const bills = [expense("1", "you", { asha: 50000 }), expense("2", "rohan", { you: 50000 })];
  let balances = groupBalances(members, bills, day);
  assert.deepEqual(
    balances.map((m) => m.balance),
    [0, -50000, 50000],
  );
  assert.deepEqual(suggestedPayments(balances), [{ from: "asha", to: "rohan", amount: 50000 }]);
  balances = groupBalances(members, [...bills, payment("3", "asha", "rohan", 32000)], day);
  assert.deepEqual(suggestedPayments(balances), [{ from: "asha", to: "rohan", amount: 18000 }]);
  balances = groupBalances(members, [...bills, payment("3", "asha", "rohan", 50000)], day);
  assert.deepEqual(suggestedPayments(balances), []);
});

test("future bookings wait, and edits recalculate without rewriting recorded transfers", () => {
  const future = expense("1", "rohan", { asha: 700 }, "2027-02-08");
  assert.ok(groupBalances(members, [future], day).every((m) => m.balance === 0));
  const paid = payment("2", "asha", "rohan", 600);
  let balances = groupBalances(members, [expense("3", "rohan", { asha: 900 }), paid], day);
  assert.deepEqual(suggestedPayments(balances), [{ from: "asha", to: "rohan", amount: 300 }]);
  balances = groupBalances(members, [expense("3", "rohan", { asha: 500 }), paid], day);
  assert.deepEqual(suggestedPayments(balances), [{ from: "rohan", to: "asha", amount: 100 }]);
});

test("weighted splits preserve each minor unit with a stable largest remainder", () => {
  const equal = members.map(({ id }) => ({ id, weight: 1 }));
  assert.deepEqual(allocateTripShares(100, equal), { asha: 34, rohan: 33, you: 33 });
  assert.deepEqual(allocateTripShares(100, [...equal].reverse()), allocateTripShares(100, equal));
  assert.deepEqual(allocateTripShares(1, equal), { asha: 1, rohan: 0, you: 0 });
  assert.deepEqual(
    allocateTripShares(132, [
      { id: "you", weight: 2 },
      { id: "rohan", weight: 1 },
    ]),
    { you: 88, rohan: 44 },
  );
});

test("suggestions are stable and clear all balances using at most n minus one transfers", () => {
  const people = [...members, { id: "meera", name: "Meera" }, { id: "dev", name: "Dev" }];
  const bills = [
    expense("1", "you", { asha: 200, meera: 900, you: 100 }),
    expense("2", "rohan", { dev: 600, asha: 300 }),
  ];
  const balances = groupBalances(people, bills, day);
  assert.equal(
    balances.reduce((sum, m) => sum + m.balance, 0),
    0,
  );
  const next = suggestedPayments(balances);
  assert.deepEqual(next, suggestedPayments([...balances].reverse()));
  assert.ok(next.length <= people.length - 1);
  const transfers = next.map(({ from, to, amount }, i) => payment(`p${i}`, from, to, amount));
  assert.ok(groupBalances(people, [...bills, ...transfers], day).every((m) => m.balance === 0));
});
