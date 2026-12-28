import test from "node:test";
import assert from "node:assert/strict";
import { balanceNotices, cycleNotices, dueNotices, limitNotices } from "./dashboard-notices.mjs";
import { cycleOf } from "./logic.mjs";

test("cycle notice is limited to payday eve and pending money gets a new push each day", () => {
  const settings = { month_start_day: 28 };
  const notices = (today, pending = null) =>
    cycleNotices({ settings, period: cycleOf(settings, today), today, pending });
  assert.deepEqual(notices("2026-12-26"), []);
  assert.deepEqual(
    notices("2026-12-27").map((note) => note.ref),
    ["review:2026-12-27"],
  );
  const pending = { cycle_end: "2026-12-27" };
  assert.deepEqual(
    notices("2026-12-28", pending).map((note) => note.ref),
    ["allocate:2026-12-27:2026-12-28"],
  );
  assert.deepEqual(
    notices("2026-12-29", pending).map((note) => note.ref),
    ["allocate:2026-12-27:2026-12-29"],
  );
  assert.deepEqual(notices("2026-12-29"), []);
});

test("bank and cash pushes honor seven days, snoozes, and bank discrepancies", () => {
  const settings = {
    balance_amount: 100,
    bank_date: "2026-12-20",
    balance_as_of: "2026-12-10",
    cash_amount: 50,
    cash_as_of: "2026-12-21",
    bank_reminder_snoozed_until: "2026-12-28",
  };
  assert.deepEqual(balanceNotices(settings, "2026-12-27", 0), []);
  assert.deepEqual(
    balanceNotices(settings, "2026-12-28", 0).map((note) => note.ref),
    ["bank-check:2026-12-20:2026-12-28", "cash-count:2026-12-21:"],
  );
  assert.deepEqual(
    balanceNotices(settings, "2026-12-28", 1).map((note) => note.ref),
    ["cash-count:2026-12-21:"],
  );
});

test("recurring and budget notices respect completed items and the user’s notification settings", () => {
  const today = "2026-12-15";
  const settings = { month_start_day: 1, notify_warn: false };
  const period = cycleOf(settings, today);
  const items = [
    { id: "paid", day_of_month: 4, active: true, type: "expense" },
    { id: "salary", day_of_month: 14, active: true, type: "income" },
    { id: "skipped", day_of_month: 14, active: true, skip_month: "2026-12-01" },
  ];
  const cycleTransactions = [{ id: "tx", date: "2026-12-04", external_id: "recurring:paid:2026-12" }];
  assert.deepEqual(
    dueNotices({ settings, period, today, items, cycleTransactions }).map((note) => note.ref),
    ["due:salary:2026-12-14"],
  );
  const model = {
    flex: [
      { id: "food", name: "Food", monthly_limit: 100 },
      { id: "travel", name: "Travel", monthly_limit: 100 },
    ],
    spentByCat: new Map([
      ["food", 80],
      ["travel", 105],
    ]),
  };
  assert.deepEqual(
    limitNotices(settings, period, model).map((note) => note.ref),
    ["budget:2026-12-01:travel:over"],
  );
});
