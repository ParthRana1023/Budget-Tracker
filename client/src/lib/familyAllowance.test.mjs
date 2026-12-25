import test from "node:test";
import assert from "node:assert/strict";
import { allowanceOccurrence } from "./familyAllowance.mjs";

test("weekly allowances follow the initial date", () => {
  const schedule = { start: "2027-01-06", cadence: "weekly" };
  assert.equal(allowanceOccurrence(schedule, "2027-01-01"), "2027-01-06");
  assert.equal(allowanceOccurrence(schedule, "2027-01-20"), "2027-01-20");
  assert.equal(allowanceOccurrence(schedule, "2027-01-21"), "2027-01-20");
});

test("monthly allowances use the last day of shorter months without shifting later months", () => {
  const schedule = { start: "2027-01-31", cadence: "monthly" };
  assert.equal(allowanceOccurrence(schedule, "2027-02-27"), "2027-01-31");
  assert.equal(allowanceOccurrence(schedule, "2027-02-28"), "2027-02-28");
  assert.equal(allowanceOccurrence(schedule, "2027-03-31"), "2027-03-31");
  assert.equal(allowanceOccurrence(schedule, "2028-02-29"), "2028-02-29");
});
