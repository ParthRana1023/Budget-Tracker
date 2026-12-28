import assert from "node:assert/strict";
import test from "node:test";
import { weeklyCheckDue } from "./notices.mjs";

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
