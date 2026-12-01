import test from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  addMonths,
  friendly,
  longDay,
  monthGrid,
  numeric,
  parseTyped,
  placeholder,
  rangeError,
  shortDay,
} from "./datePicker.mjs";

const T = "2026-11-16";

test("days and months move across month and year ends; months clamp the day", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2024-01-31", 1), "2024-02-29");
  assert.equal(addMonths("2026-11-16", 12), "2027-11-16");
});

test("friendly, short and long labels", () => {
  assert.equal(friendly(T, T), "Today");
  assert.equal(friendly("2026-11-15", T), "Yesterday");
  assert.equal(friendly("2026-11-17", T), "Tomorrow");
  assert.equal(friendly("2026-11-10", T), "Tue 10 Nov");
  assert.equal(friendly("2025-11-10", T), "Mon 10 Nov 2025");
  assert.equal(shortDay("2026-10-01", T), "1 Oct");
  assert.equal(longDay(T), "Monday 16 November 2026");
});

test("typed dates follow the locale's order; words and errors", () => {
  assert.equal(placeholder("en-IN"), "dd/mm/yyyy");
  assert.equal(numeric(T, "en-IN"), "16/11/2026");
  assert.deepEqual(parseTyped("16/11/2026", T, "en-IN"), { s: T });
  assert.deepEqual(parseTyped("5-1-26", T, "en-IN"), { s: "2026-01-05" });
  assert.deepEqual(parseTyped("11/16/2026", T, "en-US"), { s: T });
  assert.deepEqual(parseTyped(" Yesterday ", T, "en-IN"), { s: "2026-11-15" });
  assert.deepEqual(parseTyped("31/02/2026", T, "en-IN"), { e: "That date doesn’t exist. Check the day and month." });
  assert.deepEqual(parseTyped("next tuesday", T, "en-IN"), { e: "Type the date like 16/11/2026." });
});

test("range messages", () => {
  const r = { min: "2026-10-01", max: T, today: T };
  assert.equal(rangeError("2026-09-30", r), "Pick 1 Oct or later.");
  assert.equal(rangeError("2026-11-17", r), "That’s in the future. Pick today or earlier.");
  assert.equal(rangeError("2026-12-01", { ...r, max: "2026-11-30" }), "Pick 30 Nov or earlier.");
  assert.equal(rangeError("2026-10-01", r), "");
  assert.equal(rangeError("2026-09-01", { ...r, minMsg: "Too early." }), "Too early.");
});

test("month grid starts on the week start, with blanks around the month", () => {
  // November 2026 starts on a Sunday.
  const mon = monthGrid(2026, 10, 1);
  assert.deepEqual(mon[0], [null, null, null, null, null, null, "2026-11-01"]);
  assert.equal(mon.length, 6);
  const sun = monthGrid(2026, 10, 0);
  assert.equal(sun[0][0], "2026-11-01");
  assert.equal(sun.flat().filter(Boolean).length, 30);
});
