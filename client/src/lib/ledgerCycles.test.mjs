import test from "node:test";
import assert from "node:assert/strict";
import { isLocked, ledgerCycles } from "./ledgerCycles.mjs";

const schedule = [{ payDay: 1 }];
const tx = (id, type, amount, date, extra = {}) => ({ id, type, amount, date, ...extra });
const transactions = [
  tx("a", "income", 100000, "2026-11-01"),
  tx("b", "expense", 2000, "2026-11-20"),
  tx("c", "expense", 3000, "2026-10-05"),
  tx("d", "income", 90000, "2026-09-28", { counts_from: "2026-10-01" }), // early pay counts in October
  tx("e", "carry_over", 500, "2026-10-31", { counts_from: "2026-11-01" }), // October's leftover counts in November
  tx("f", "expense", 700, "2025-12-15"),
];

test("every entry, in the cycle it counts in, newest cycle first", () => {
  const cycles = ledgerCycles({ transactions, schedule, today: "2026-11-25" });
  assert.deepEqual(
    cycles.map((c) => [c.key, c.entries.map((t) => t.id).join("")]),
    [
      ["2026-11-01", "bae"],
      ["2026-10-01", "cd"],
      ["2025-12-01", "f"],
    ],
  );
  assert.deepEqual(
    cycles.map((c) => c.when),
    ["current", "last", "older"],
  );
  assert.deepEqual([cycles[0].count, cycles[0].spent, cycles[0].income], [3, 2000, 100000]);
  assert.equal(
    cycles.reduce((s, c) => s + c.count, 0),
    transactions.length,
    "nothing is left out",
  );
});

test("labels carry the year only when it isn't this year", () => {
  const cycles = ledgerCycles({ transactions, schedule, today: "2026-11-25" });
  assert.equal(cycles[0].label, "1 Nov – 30 Nov");
  assert.equal(cycles[2].label, "1 Dec – 31 Dec 2025");
});

test("cycles before last are locked; entries lock by the day they count from", () => {
  const cycles = ledgerCycles({ transactions, schedule, today: "2026-11-25", lockedThrough: "2026-09-30" });
  assert.deepEqual(
    cycles.map((c) => c.locked),
    [false, false, true],
  );
  assert.equal(isLocked(transactions[3], "2026-09-30"), false, "early pay for October stays open");
  assert.equal(isLocked(transactions[5], "2026-09-30"), true);
  assert.equal(isLocked(transactions[5], null), false, "nothing locked without a lock date");
});

test("a pay-day change splits cycles where it starts", () => {
  const moved = [{ payDay: 1 }, { payDay: 15, from: "2026-10-15" }];
  const cycles = ledgerCycles({
    transactions: [tx("x", "expense", 1, "2026-10-10"), tx("y", "expense", 1, "2026-10-20")],
    schedule: moved,
    today: "2026-10-25",
  });
  assert.equal(cycles.length, 2);
  assert.equal(cycles[0].startStr, "2026-10-15");
});
