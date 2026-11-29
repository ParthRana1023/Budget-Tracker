import test from "node:test";
import assert from "node:assert/strict";
import { checkImport, needsCard, parseCsv, withCard } from "./csvImport.mjs";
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
    "02/11/2026,expense,Groceries,100,a",
    "2026-11-02,expense,Gym,100,b",
    "2026-11-02,expense,groceries,0,c",
    "2026-11-02,savings_transfer,,500,d",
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
    { line: 2, reason: "Date isn’t YYYY-MM-DD" },
    { line: 3, reason: "No category called “Gym”" },
    { line: 4, reason: "Amount must be above ₹0" },
    { line: 5, reason: "Savings and reserve moves aren’t imported" },
    { line: 6, reason: "Unknown type “refund”" },
  ]);
  assert.deepEqual(r.rows, [{ date: "2026-11-03", type: "expense", category: "Groceries", amount: 120050, note: "f" }]);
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

test("card spend and card payments get the chosen card; other rows don't", () => {
  const rows = /** @type {any[]} */ ([
    { date: "2026-11-01", type: "expense", category: "", amount: 100, note: "Fuel", payment_method: "credit_card" },
    { date: "2026-11-02", type: "expense", category: "", amount: 200, note: "Chai", payment_method: "upi" },
    { date: "2026-11-03", type: "card_payment", category: "", amount: 300, note: "Bill" },
    { date: "2026-11-04", type: "income", category: "", amount: 400, note: "Pay" },
  ]);
  assert.equal(needsCard(rows), true);
  assert.equal(needsCard(rows.filter((r) => r.type !== "card_payment" && r.payment_method !== "credit_card")), false);
  assert.deepEqual(
    withCard(rows, "card-1").map((r) => r.card_id ?? null),
    ["card-1", null, "card-1", null],
  );
  assert.equal(rows[0].card_id, undefined, "the input rows are not changed");
});

test("rows before last cycle are listed, not imported", () => {
  const csv = "Date,Type,Category,Amount (INR),Note\n2026-10-31,expense,,100,Old\n2026-11-01,expense,,200,New";
  const r = checkImport(csv, { categories, lockedThrough: "2026-10-31" });
  assert.deepEqual(r.rows.map((x) => x.note), ["New"]);
  assert.deepEqual(r.skipped, [{ line: 2, reason: "Before last cycle, so it can’t be added" }]);
  assert.equal(checkImport(csv, { categories }).rows.length, 2, "nothing is locked without a lock date");
});
