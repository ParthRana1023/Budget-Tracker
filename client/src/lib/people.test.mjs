import test from "node:test";
import assert from "node:assert/strict";
import {
  shareFor,
  splitLive,
  splitFor,
  recOf,
  ctxOf,
  peopleItems,
  payments,
  peopleBal,
  peopleList,
  peopleLate,
  nearMatch,
  nameClash,
  isSelf,
  setSelfName,
  settleRows,
  settlementRemainder,
  cycleShift,
  cycleMonth,
  editSplit,
  DAY,
} from "./people.mjs";

const ELEC = "11111111-1111-4111-8111-111111111111";
const NET = "22222222-2222-4222-8222-222222222222";
const money = (/** @type {number} */ n) => `₹${n}`;

test("waiving a remainder changes only the selected editable shares, in either direction", () => {
  const date = "2026-12-19";
  const charges = [
    { id: "in", type: "expense", amount: 20040, date, shares: { Riya: 10020, Meera: 5000 } },
    { id: "out", type: "expense", amount: 10005, date, paid_by: "Riya", my_share: 5005 },
    { id: "closed", type: "expense", amount: 2000, date: "2026-11-15", shares: { Riya: 500 } },
    { id: "old-base", type: "expense", amount: 2000, date, shares: { Riya: 500 }, recorded_currency: "USD" },
  ];
  const items = peopleItems(charges);
  const round = (id, amount, name = "Riya") => ({ item: `${id}|${name}`, amount });
  const result = settlementRemainder(
    items,
    [round("in", 10000), round("out", 5000), round("closed", 490), round("old-base", 490)],
    "2026-12-01",
  );
  assert.equal(result.amount, 25);
  assert.deepEqual(
    result.changes.map(({ expected_updated_at, ...change }) => change),
    [
      { id: "in", shares: { Riya: 10000, Meera: 5000 } },
      { id: "out", my_share: 5000 },
    ],
  );
});

// Rohan: Goa trip (he owes 3200 for the Airbnb, paid back; you owe 2000 for parasailing), an
// everyday concert (owes 1900, paid 900), Electricity split every month (Oct open), and ACT
// Fibernet he pays (you owe 600 for Nov). Meera owes 3200 on the trip. Kabir is settled.
const entries = [
  {
    id: "a1",
    type: "expense",
    amount: 9600,
    date: "2026-11-02",
    trip_id: "goa",
    note: "Airbnb, Anjuna",
    shares: { Rohan: 3200, Meera: 3200 },
  },
  {
    id: "a2",
    type: "expense",
    amount: 4000,
    date: "2026-11-16",
    trip_id: "goa",
    note: "Parasailing",
    paid_by: "Rohan",
    my_share: 2000,
  },
  {
    id: "r1",
    type: "repayment",
    amount: 3200,
    date: "2026-11-14",
    trip_id: "goa",
    payee: "Rohan",
    repays: "a1",
    payment_method: "upi",
  },
  { id: "e1", type: "expense", amount: 3800, date: "2026-10-28", note: "Concert", shares: { Rohan: 1900 } },
  {
    id: "e2",
    type: "expense",
    amount: 2300,
    date: "2026-10-12",
    note: "Electricity",
    shares: { Rohan: 1150 },
    external_id: `recurring:${ELEC}:2026-10-01`,
  },
  {
    id: "e3",
    type: "expense",
    amount: 1200,
    date: "2026-11-05",
    note: "ACT Fibernet",
    paid_by: "Rohan",
    my_share: 600,
    external_id: `recurring:${NET}:2026-11-01`,
  },
  { id: "e4", type: "expense", amount: 1800, date: "2026-10-19", note: "Cake", shares: { Kabir: 600 } },
  // One payment from Rohan for two things (pay_group), and Kabir paying in full.
  {
    id: "r2",
    type: "repayment",
    amount: 500,
    date: "2026-11-20",
    payee: "Rohan",
    repays: "e1",
    payment_method: "upi",
    pay_group: "g1",
  },
  {
    id: "r3",
    type: "repayment",
    amount: 400,
    date: "2026-11-20",
    payee: "Rohan",
    repays: "e1",
    payment_method: "upi",
    pay_group: "g1",
  },
  {
    id: "r4",
    type: "repayment",
    amount: 600,
    date: "2026-10-21",
    payee: "Kabir",
    repays: "e4",
    payment_method: "cash",
  },
];

test("recOf / ctxOf: recurring entries by their external id, trips first, else everyday", () => {
  assert.deepEqual(recOf(entries[4]), { rule: ELEC, cycle: "2026-10-01" });
  assert.equal(recOf(entries[3]), null);
  assert.equal(ctxOf(entries[0]), "goa");
  assert.equal(ctxOf(entries[4]), `rec:${ELEC}`);
  assert.equal(ctxOf(entries[3]), DAY);
});

test("peopleItems: each person's part of each expense, with what's left after payments", () => {
  const items = peopleItems(entries);
  const by = (/** @type {string} */ id) => items.find((i) => i.id === id);
  assert.equal(by("a1|Rohan")?.left, 0);
  assert.equal(by("a1|Meera")?.left, 3200);
  assert.deepEqual([by("a2|Rohan")?.kind, by("a2|Rohan")?.left], ["owe", 2000]);
  assert.equal(by("e1|Rohan")?.left, 1000);
  assert.deepEqual(
    [by("e2|Rohan")?.ctx, by("e2|Rohan")?.cycle, by("e2|Rohan")?.left],
    [`rec:${ELEC}`, "2026-10-01", 1150],
  );
  assert.deepEqual([by("e3|Rohan")?.kind, by("e3|Rohan")?.left, by("e3|Rohan")?.rule], ["owe", 600, NET]);
  assert.equal(by("e4|Kabir")?.left, 0);
  // Oldest first.
  assert.deepEqual(
    items.map((i) => i.date),
    [...items.map((i) => i.date)].sort(),
  );
});

test("peopleItems: an unlinked payment fills the oldest open share first", () => {
  const items = peopleItems([
    ...entries.slice(3, 5),
    { id: "x", type: "repayment", amount: 1500, date: "2026-11-01", payee: "Rohan", payment_method: "upi" },
  ]);
  assert.equal(items.find((i) => i.id === "e2|Rohan")?.left, 0); // 12 Oct, filled first
  assert.equal(items.find((i) => i.id === "e1|Rohan")?.left, 1550);
});

test("peopleItems: an extra they owe back is an item, paid off past their shares", () => {
  const items = peopleItems([
    { id: "s1", type: "settlement", amount: 300, date: "2026-11-01", payee: "Aditi", extra: "owe" },
    { id: "x1", type: "expense", amount: 900, date: "2026-11-02", shares: { Aditi: 450 } },
    { id: "p1", type: "repayment", amount: 600, date: "2026-11-03", payee: "Aditi" },
  ]);
  assert.deepEqual(
    items.map((i) => [i.id, i.kind, i.left]),
    [
      ["s1|Aditi", "owed", 150],
      ["x1|Aditi", "owed", 0],
    ],
  );
});

test("payments: rows sharing a pay_group are one payment, with the items it went to", () => {
  const ps = payments(entries);
  const g = ps.find((p) => p.id === "g1");
  assert.deepEqual([g?.name, g?.dir, g?.amount, g?.rows.length], ["Rohan", "in", 900, 2]);
  assert.deepEqual(g?.for, [
    { item: "e1|Rohan", amount: 500 },
    { item: "e1|Rohan", amount: 400 },
  ]);
  assert.equal(ps[ps.length - 1].id, "r4"); // newest first
});

test("peopleBal and peopleList: one balance per person, open first by size, YOU left out", () => {
  const items = peopleItems(entries);
  // Owed: concert 1000 + Electricity 1150. Owe: parasailing 2000 + Fibernet 600.
  assert.deepEqual(peopleBal(items).get("Rohan"), { owed: 2150, owe: 2600, net: -450 });
  const list = peopleList({
    people: [{ id: "p9", name: "aditi", note: "Colleague" }],
    items,
    trips: [{ people: ["Rohan", "Meera", "You"] }],
  });
  assert.deepEqual(
    list.map((p) => [p.name, p.net, p.settled]),
    [
      ["Meera", 3200, false],
      ["Rohan", -450, false],
      ["aditi", 0, true],
      ["Kabir", 0, true],
    ],
  );
  assert.equal(list.find((p) => p.name === "aditi")?.note, "Colleague");
  assert.equal(list.find((p) => p.name === "Kabir")?.last, "2026-10-19");
});

test("peopleLate: recurring shares open 7 days after they were added", () => {
  const items = peopleItems(entries);
  assert.deepEqual(
    peopleLate(items, "2026-11-12").map((i) => i.id),
    ["e2|Rohan", "e3|Rohan"],
  );
  assert.deepEqual(
    peopleLate(items, "2026-11-11").map((i) => i.id),
    ["e2|Rohan"],
  );
});

test("nearMatch: a name plus a space and more, unless kept apart", () => {
  assert.deepEqual(nearMatch([{ name: "Meera" }, { name: "Meera S" }, { name: "Meeran" }]), {
    keep: "Meera",
    drop: "Meera S",
  });
  assert.equal(nearMatch([{ name: "Meera", kept: ["meera s"] }, { name: "Meera S" }]), null);
});

test("nameClash: duplicate or near match", () => {
  const list = [{ name: "Meera" }, { name: "Rohan" }];
  assert.deepEqual(nameClash(" meera ", list), { kind: "dup", name: "Meera" });
  assert.deepEqual(nameClash("Meera Shah", list), { kind: "near", name: "Meera" });
  assert.equal(nameClash("Kabir", list), null);
  assert.equal(nameClash("  ", list), null);
});

test("settleRows: one row per item in one group, with errors from §2.4", () => {
  const items = peopleItems(entries);
  const base = { dir: /** @type {const} */ ("in"), how: "upi", date: "2026-11-22", group: "g9" };
  assert.deepEqual(settleRows(items, { ...base, picks: [] }, money), { error: "Pick what this payment is for." });
  assert.deepEqual(settleRows(items, { ...base, picks: [{ item: "e2|Rohan", amount: 2000 }] }, money), {
    error: "₹2000 is more than the ₹1150 left on Electricity.",
  });
  assert.deepEqual(
    settleRows(items, { ...base, how: "credit_card", picks: [{ item: "e2|Rohan", amount: 1 }] }, money),
    {
      error: "Pick how it was paid.",
    },
  );
  // An item the other way round isn't for this direction.
  assert.deepEqual(settleRows(items, { ...base, picks: [{ item: "a2|Rohan", amount: 1 }] }, money), {
    error: "Pick what this payment is for.",
  });
  const r = settleRows(
    items,
    {
      ...base,
      picks: [
        { item: "e2|Rohan", amount: 1150 },
        { item: "e1|Rohan", amount: 600 },
      ],
    },
    money,
  );
  assert.ok(!r.error);
  assert.equal(r.total, 1750);
  assert.deepEqual(r.rows[0], {
    type: "repayment",
    payee: "Rohan",
    amount: 1150,
    payment_method: "upi",
    date: "2026-11-22",
    trip_id: null,
    repays: "e2",
    pay_group: "g9",
  });
  const out = settleRows(items, { ...base, dir: "out", picks: [{ item: "a2|Rohan", amount: 2000 }] }, money);
  assert.deepEqual([out.rows?.[0].type, out.rows?.[0].trip_id], ["settlement", "goa"]);
});

/** @type {import("./people.mjs").RecSplit} */
const sp = {
  dir: "me",
  mode: "equal",
  people: ["Rohan"],
  shares: { Rohan: 1150 },
  mine: 1150,
  start: "2026-09-01",
  end: "2027-03-01",
  paused: ["2026-12-01"],
  changes: [
    { from: "2027-01-01", shares: { Rohan: 1300 }, mine: 1000 },
    { from: "2026-11-01", shares: { Rohan: 1200 }, mine: 1100 },
  ],
};

test("shareFor / splitLive / splitFor: changes from a cycle, pauses and the end", () => {
  assert.deepEqual(shareFor(sp, "2026-10-01"), { shares: { Rohan: 1150 }, mine: 1150 });
  assert.deepEqual(shareFor(sp, "2026-11-01"), { shares: { Rohan: 1200 }, mine: 1100 });
  assert.deepEqual(shareFor(sp, "2027-02-01"), { shares: { Rohan: 1300 }, mine: 1000 });
  assert.equal(splitLive(sp, "2026-08-01"), false);
  assert.equal(splitLive(sp, "2026-12-01"), false);
  assert.equal(splitLive(sp, "2027-03-01"), false);
  assert.equal(splitLive(sp, "2027-02-01"), true);
  assert.equal(splitFor(sp, "2026-12-01"), null);
  assert.deepEqual(splitFor(sp, "2027-01-01")?.shares, { Rohan: 1300 });
  assert.equal(splitFor(null, "2027-01-01"), null);
});

test("cycleShift / cycleMonth: cycles from pay day, named by their middle day", () => {
  const first = [{ payDay: 1 }];
  assert.equal(cycleShift("2026-12-01", 1, first), "2027-01-01");
  assert.equal(cycleShift("2026-12-01", -2, first), "2026-10-01");
  assert.equal(cycleMonth("2026-12-01", first), "2026-12");
  const late = [{ payDay: 25 }];
  assert.equal(cycleShift("2026-11-25", 1, late), "2026-12-25");
  assert.equal(cycleMonth("2026-11-25", late), "2026-12");
});

test("editSplit: change, pause and end, with the §2.4 errors", () => {
  const me = {
    dir: /** @type {const} */ ("me"),
    people: ["Rohan"],
    shares: { Rohan: 600 },
    mine: 600,
    start: "2026-10-01",
  };
  const ch = editSplit(
    me,
    { op: "change", month: "2027-01-01", amount: 1200, shares: { Rohan: 400 } },
    money,
    "January 2027",
  );
  assert.deepEqual(ch.split?.changes, [{ from: "2027-01-01", shares: { Rohan: 400 }, mine: 800 }]);
  assert.equal(
    editSplit(me, { op: "change", month: "2027-01-01", amount: 1200, shares: {} }, money, "x").error,
    "Enter at least one share.",
  );
  assert.equal(
    editSplit(me, { op: "change", month: "2027-01-01", amount: 1200, shares: { Rohan: 1300 } }, money, "x").error,
    "Their shares add up to more than the ₹1200 bill.",
  );
  const them = { ...me, dir: /** @type {const} */ ("them") };
  assert.deepEqual(
    editSplit(them, { op: "change", month: "2027-01-01", amount: 1200, mine: 500 }, money, "x").split?.changes,
    [{ from: "2027-01-01", mine: 500, shares: { Rohan: 700 } }],
  );
  assert.equal(
    editSplit(them, { op: "change", month: "2027-01-01", amount: 1200 }, money, "x").error,
    "Enter your share.",
  );
  assert.equal(
    editSplit(me, { op: "pause", month: "2026-12-01", amount: 1200, recorded: true }, money, "December 2026").error,
    "December 2026 is already recorded. Pick a later month.",
  );
  const pz = editSplit(me, { op: "pause", month: "2027-01-01", amount: 1200 }, money, "January 2027");
  assert.deepEqual(pz.split?.paused, ["2027-01-01"]);
  assert.equal(
    editSplit(/** @type {any} */ (pz.split), { op: "pause", month: "2027-01-01", amount: 1200 }, money, "January 2027")
      .error,
    "January 2027 is already paused.",
  );
  assert.equal(editSplit(me, { op: "end", month: "2027-02-01", amount: 1200 }, money, "x").split?.end, "2027-02-01");
});

test("isSelf: words for yourself and the profile's full or first name, never a person (v8 §5)", () => {
  setSelfName("  Parth   Rana ");
  for (const n of ["me", "You", " MYSELF ", "self", "I", "mine", "yourself", "parth rana", "Parth  Rana", "parth"])
    assert.equal(isSelf(n), true, n);
  for (const n of ["Rohan", "Parth R", "Rana", "", "meera"]) assert.equal(isSelf(n), false, n);
  setSelfName(null);
  assert.equal(isSelf("parth"), false);
  assert.equal(isSelf("me"), true);
  // So yourself never shows on People.
  assert.deepEqual(
    peopleList({ people: [{ name: "Me" }, { name: "Rohan" }], items: [] }).map((p) => p.name),
    ["Rohan"],
  );
});
