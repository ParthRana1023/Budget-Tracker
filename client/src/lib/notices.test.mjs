import assert from "node:assert/strict";
import test from "node:test";
import { expectsSalary, salaryAlreadyRecorded, weeklyCheckDue } from "./notices.mjs";

test("salary reminders use the plan in force or a salary schedule already started", () => {
  const start = "2026-12-28";
  assert.equal(expectsSalary({ take_home_pay: 0 }, start, []), false);
  assert.equal(expectsSalary({ take_home_pay: 5000000 }, start, []), true);
  const salary = { type: "income", income_type: "salary", active: true };
  assert.equal(expectsSalary(null, start, [salary]), true);
  assert.equal(expectsSalary(null, start, [{ ...salary, starts_on: "2026-12-29" }]), false);
  assert.equal(expectsSalary(null, start, [{ ...salary, income_type: "other" }]), false);
});

test("early or payday salary suppresses the reminder without treating other income as salary", () => {
  const start = "2026-12-28";
  const salary = { type: "income", date: "2026-12-23", income: [{ type: "salary" }] };
  assert.equal(salaryAlreadyRecorded([salary], start), true);
  assert.equal(salaryAlreadyRecorded([{ ...salary, date: start, income: { type: "salary" } }], start), true);
  assert.equal(salaryAlreadyRecorded([{ ...salary, date: "2026-12-22" }], start), false);
  assert.equal(salaryAlreadyRecorded([{ ...salary, date: "2026-12-22", counts_from: start }], start), true);
  assert.equal(salaryAlreadyRecorded([{ ...salary, date: "2026-12-27", counts_from: "2026-11-28" }], start), false);
  assert.equal(salaryAlreadyRecorded([{ ...salary, date: "2026-12-29" }], start), false);
  assert.equal(salaryAlreadyRecorded([{ ...salary, income: [{ type: "other" }] }], start), false);
});

test("balance reminders are due a week after a check or count", () => {
  assert.equal(weeklyCheckDue(null, "2027-01-01"), false);
  assert.equal(weeklyCheckDue("2026-12-25", "2026-12-31"), false);
  assert.equal(weeklyCheckDue("2026-12-25", "2027-01-01"), true);
});

test("a snoozed balance reminder returns on the selected calendar day", () => {
  assert.equal(weeklyCheckDue("2026-12-20", "2026-12-31", "2027-01-01"), false);
  assert.equal(weeklyCheckDue("2026-12-20", "2027-01-01", "2027-01-01"), true);
  assert.equal(weeklyCheckDue("2026-12-31", "2027-01-01", "2027-01-01"), false);
});
