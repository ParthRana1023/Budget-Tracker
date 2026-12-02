import test from "node:test";
import assert from "node:assert/strict";
import { cardGroups, checkImport, importDate, needsCard, parseCsv, withCards } from "./csvImport.mjs";
import { transactionsToCsv } from "./csvExport.mjs";
import { setCurrency } from "./money.mjs";

const categories = [{ name: "Groceries" }, { name: "Rent / Housing" }];

test("parses quotes, commas, CRLF and a BOM", () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n'), [
    ["a", "b"],
    ["x, y", 'say "hi"'],
  ]);
});

test("an export imports back as it was", () => {
  const csv = transactionsToCsv([
    { date: "2026-11-02", type: "expense", category: { name: "Groceries" }, amount: 120050, note: "DMart, Andheri" },
    { date: "2026-11-01", type: "income", category: null, amount: 9000000, note: "Salary" },
  ]);
  const r = checkImport(csv, { categories });
  assert.equal(r.error, null);
  assert.deepEqual(r.rows, [
    { date: "2026-11-02", type: "expense", category: "Groceries", amount: 120050, note: "DMart, Andheri" },
    { date: "2026-11-01", type: "income", category: "", amount: 9000000, note: "Salary" },
  ]);
});

test("bad rows are listed with a reason; duplicates are counted", () => {
  const csv = [
    "Date,Type,Category,Amount (INR),Note",
    "31/11/2026,expense,Groceries,100,a",
    "2026-11-02,expense,Gym,100,b",
    "2026-11-02,expense,groceries,0,c",
    "2026-11-02,earlier_savings_to_goal,,500,d",
    "2026-11-02,refund,,500,e",
    '2026-11-03,expense,groceries,"1,200.5",f',
    "2026-11-03,expense,Groceries,1200.50,f",
    "2026-11-04,income,,500,saved before",
  ].join("\n");
  const r = checkImport(csv, {
    categories,
    existing: [{ date: "2026-11-04", type: "income", category: null, amount: 50000, note: "saved before" }],
  });
  assert.deepEqual(r.skipped, [
    { line: 2, reason: "Date isn’t like 2026-11-14 or 14/11/2026" },
    { line: 4, reason: "Amount must be above ₹0" },
    { line: 5, reason: "Savings and reserve moves aren’t imported" },
    { line: 6, reason: "Unknown type “refund”" },
  ]);
  assert.deepEqual(r.rows, [
    { date: "2026-11-02", type: "expense", category: "", amount: 10000, note: "b" },
    { date: "2026-11-03", type: "expense", category: "Groceries", amount: 120050, note: "f" },
  ]);
  assert.equal(r.unknownCategories, 1, "a category the user doesn't have goes in as Uncategorised");
  assert.equal(r.duplicates, 2, "one repeated in the file, one already saved");
});

test("card bill payments import with no category or method", () => {
  const csv = transactionsToCsv([
    { date: "2026-11-05", type: "card_payment", category: null, amount: 1800000, note: "Card bill" },
  ]);
  assert.deepEqual(checkImport(csv, { categories }).rows, [
    { date: "2026-11-05", type: "card_payment", category: "", amount: 1800000, note: "Card bill" },
  ]);
  const odd = "Date,Type,Category,Amount (INR),Note,Payment method\n2026-11-05,card_payment,Groceries,500,x,UPI";
  assert.deepEqual(checkImport(odd, { categories }).rows, [
    { date: "2026-11-05", type: "card_payment", category: "", amount: 50000, note: "x" },
  ]);
});

test("a file without the needed columns, or empty, is refused", () => {
  assert.match(checkImport("Name,Value\nx,1", { categories }).error, /Date and Amount/);
  assert.match(checkImport("Date,Amount\n", { categories }).error, /no entries/);
});

test("payment method: round-trips through export, optional, unknown values skipped", () => {
  const csv = transactionsToCsv([
    {
      date: "2026-11-02",
      type: "expense",
      category: { name: "Groceries" },
      amount: 50000,
      note: "a",
      payment_method: "credit_card",
    },
    { date: "2026-11-03", type: "expense", category: { name: "Groceries" }, amount: 60000, note: "b" },
  ]);
  assert.deepEqual(checkImport(csv, { categories }).rows, [
    {
      date: "2026-11-02",
      type: "expense",
      category: "Groceries",
      amount: 50000,
      note: "a",
      payment_method: "credit_card",
    },
    { date: "2026-11-03", type: "expense", category: "Groceries", amount: 60000, note: "b" },
  ]);
  const r = checkImport(
    "Date,Type,Category,Amount,Payment method\n2026-11-04,expense,Groceries,10,Cheque\n2026-11-05,income,,10,UPI",
    {
      categories,
    },
  );
  assert.deepEqual(r.skipped, [{ line: 2, reason: "Unknown payment method “Cheque”" }]);
  assert.equal(r.rows[0].payment_method, undefined, "income never carries a method");
});

test("amounts are read in the base currency: no decimals for yen", () => {
  setCurrency("JPY");
  const r = checkImport(
    'Date,Type,Category,Amount (JPY)\n2026-11-04,expense,Groceries,"¥1,200"\n2026-11-05,expense,Groceries,12.5',
    {
      categories,
    },
  );
  setCurrency("INR");
  assert.equal(r.rows[0].amount, 1200);
  assert.deepEqual(r.skipped, [{ line: 3, reason: "Amount must be above ¥0" }]);
});

test("Currency column: today's base goes in, an older base is listed with the reason", () => {
  const csv = [
    "Date,Type,Category,Amount,Currency,Note",
    "2026-11-02,expense,Groceries,100,INR,today's base",
    "2026-11-03,expense,Groceries,25,USD,older base",
  ].join("\n");
  const r = checkImport(csv, { categories });
  assert.deepEqual(
    r.rows.map((x) => x.note),
    ["today's base"],
  );
  assert.deepEqual(r.skipped, [{ line: 3, reason: "In USD; only INR amounts can be imported" }]);
});

test("dates: yyyy-mm-dd or day-first d/m/yyyy; impossible dates are refused", () => {
  assert.equal(importDate("2026-11-14"), "2026-11-14");
  assert.equal(importDate("14/11/2026"), "2026-11-14");
  assert.equal(importDate("4-1-2026"), "2026-01-04");
  assert.equal(importDate("29/02/2027"), null);
  assert.equal(importDate("2026-02-30"), null);
  assert.equal(importDate("Nov 14"), null);
});

test("Cards step: one group per Card value, matched by name; rows get the picked card", () => {
  const csv = [
    "Date,Amount,Category,Note,Payment method,Card",
    "2026-11-11,4200,,Croma,Credit card,HDFC Regalia",
    "2026-11-09,2300,,Toit,Credit card,hdfc regalia",
    "2026-11-08,6400,,IndiGo,Credit card,Axis Ace",
    "2026-11-06,999,,Netflix,Credit card,",
    "2026-11-05,640,,Indian Oil,Cash,Axis Ace",
  ].join(String.fromCharCode(10));
  const { rows } = checkImport(csv, { categories });
  assert.equal(rows[4].card, undefined, "a card is only kept on card rows");
  assert.equal(needsCard(rows), true);
  const cards = [
    { id: "h", name: "HDFC Regalia" },
    { id: "old", name: "Axis Ace", archived_at: "2026-01-01" },
  ];
  const groups = cardGroups(rows, cards);
  assert.deepEqual(
    groups.map((g) => [g.key, g.count, g.total, g.cardId, g.matched]),
    [
      ["hdfc regalia", 2, 650000, "h", true],
      ["axis ace", 1, 640000, null, false],
      ["", 1, 99900, "h", true], // Axis is archived, so HDFC is the only live card
    ],
  );
  assert.equal(
    cardGroups(rows.slice(3, 4), [{ id: "only", name: "X" }])[0].cardId,
    "only",
    "the only card is picked for rows naming none",
  );
  const out = withCards(rows, { "hdfc regalia": { cardId: "h" }, "axis ace": { newKey: "n1" }, "": { cardId: "h" } });
  assert.deepEqual(
    out.map((r) => [r.card_id ?? null, r.card_new ?? null, "card" in r]),
    [
      ["h", null, false],
      ["h", null, false],
      [null, "n1", false],
      ["h", null, false],
      [null, null, false],
    ],
  );
});
