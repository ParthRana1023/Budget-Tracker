// v7 money rules: someone else paid, settlements and netting, the safe-to-spend trip hold
// (decision C) and Reports' Include trips switch (decision B).
import test from "node:test";
import assert from "node:assert/strict";
import { buildCycleModel } from "./cycleModel.mjs";
import { lastCycleChange } from "./rollover.mjs";
import { cycleHistory } from "./reports.mjs";
import { counted } from "./split.mjs";
import { mine } from "./trips.mjs";
import { bankSign } from "./accountBalance.mjs";
import { cashSign } from "./cash.mjs";
import { getPeriodRange } from "./periods.mjs";
import { demoAccount, R } from "./demoAccount.fixture.mjs";

const DEMO = demoAccount();
const exp = (id, date, amount, extra = {}) => ({
  id,
  type: "expense",
  date,
  amount: amount * R,
  category_id: "dine",
  ...extra,
});

test("someone else paid: only your share counts, and no money moves", () => {
  const x = exp("x", "2026-11-10", 3600, { trip_id: "t", paid_by: "Meera", my_share: 1200 * R });
  assert.equal(counted(x), 1200 * R);
  assert.equal(mine(x), 1200 * R);
  assert.equal(bankSign(x), 0);
  assert.equal(cashSign(x), 0);
  // A goal trip's goal paid ₹500 of the share.
  assert.equal(counted({ ...x, from_goal: "g", goal_cover: 500 * R }), 700 * R);
  const base = buildCycleModel(DEMO);
  const m = buildCycleModel({ ...DEMO, transactions: [...DEMO.transactions, x] });
  assert.equal(base.safe - m.safe, 1200 * R);
});

test("settlements leave the bank or cash; netted (offset) records move nothing; neither is spending", () => {
  const s = { id: "s", type: "settlement", amount: 500 * R, date: "2026-11-10", trip_id: "t", payee: "Rohan" };
  assert.equal(bankSign(s), -1);
  assert.equal(cashSign(s), 0);
  assert.equal(cashSign({ ...s, payment_method: "cash" }), -1);
  assert.equal(bankSign({ ...s, payment_method: "offset" }), 0);
  assert.equal(bankSign({ ...s, type: "repayment", payment_method: "offset" }), 0);
  assert.equal(bankSign({ ...s, type: "repayment" }), 1);
  assert.equal(buildCycleModel({ ...DEMO, transactions: [...DEMO.transactions, s] }).safe, buildCycleModel(DEMO).safe);
});

// Manali had a ₹28,000 budget held at rollover, with flights booked in October.
const manali = {
  id: "m",
  start_date: "2026-11-19",
  fund: "safe",
  trip_limit: 28000 * R,
  legacy_trip_limit: 28000 * R,
  ended_at: null,
};
const flights = exp("f", "2026-10-20", 8200, { trip_id: "m" });
const nov = (extra = [], trip = manali) =>
  buildCycleModel({ ...DEMO, transactions: [...DEMO.transactions, flights, ...extra], trips: [trip] });
const plain = buildCycleModel(DEMO);

test("a planned trip budget leaves Safe to Spend available and charges bookings in their own cycles", () => {
  const planned = { ...manali, legacy_trip_limit: null };
  const unspent = nov([], planned);
  assert.equal(
    unspent.safe,
    plain.safe,
    "the October flights and the remaining budget both stay out of November spending",
  );
  assert.equal(unspent.tripHeld, 0);
  const hotel = exp("hotel", "2026-11-19", 5000, { trip_id: "m" });
  assert.equal(unspent.safe - nov([hotel], planned).safe, 5000 * R);
  const ended = nov([hotel], { ...planned, ended_at: "2026-11-24T10:00:00Z" });
  assert.equal(ended.safe, nov([hotel], planned).safe, "ending releases no unheld budget");
});

test("legacy hold: preserved from the trip's start cycle even if the planning limit is edited", () => {
  const m = nov();
  assert.equal(plain.safe - m.safe, 19800 * R, "₹28,000 − ₹8,200 of October bookings");
  assert.equal(m.tripHeld, 19800 * R);
  assert.equal(m.tripSpent, 0);
  assert.equal(nov([], { ...manali, trip_limit: 30000 * R }).safe, m.safe);
  // Spending inside the hold doesn't move safe to spend again.
  const spent = nov([exp("d1", "2026-11-19", 5000, { trip_id: "m" })]);
  assert.equal(spent.safe, m.safe);
  assert.equal(spent.tripSpent + spent.tripHeld, 19800 * R);
  // Past the hold: the extra comes off as it happens.
  const over = nov([exp("d2", "2026-11-20", 21000, { trip_id: "m" })]);
  assert.equal(plain.safe - over.safe, 21000 * R);
  assert.equal(over.tripHeld, 0);
});

test("hold: ending the trip keeps only what was spent", () => {
  const ended = nov([exp("d1", "2026-11-19", 5000, { trip_id: "m" })], { ...manali, ended_at: "2026-11-24T10:00:00Z" });
  assert.equal(plain.safe - ended.safe, 5000 * R);
  assert.equal(ended.tripHeld, 0);
});

test("hold: a trip running into the next cycle takes only spending past the hold there", () => {
  const late = { ...manali, start_date: "2026-11-28" };
  const dec = getPeriodRange(new Date(2026, 11, 10, 12), 1);
  const pay = { id: "pay", type: "income", date: "2026-12-01", amount: 95000 * R };
  const decModel = (extra, trip = late) =>
    buildCycleModel({
      ...DEMO,
      period: dec,
      today: "2026-12-10",
      transactions: [pay, flights, ...extra],
      trips: [trip],
    });
  const none = buildCycleModel({ ...DEMO, period: dec, today: "2026-12-10", transactions: [pay] });
  // ₹6,000 in November, ₹4,000 in December: all inside the ₹19,800 set aside in November.
  const both = [exp("n1", "2026-11-29", 6000, { trip_id: "m" }), exp("d1", "2026-12-02", 4000, { trip_id: "m" })];
  assert.equal(decModel(both).safe, none.safe);
  // ₹16,000 more in December passes the hold by ₹6,200.
  const more = [...both, exp("d2", "2026-12-03", 16000, { trip_id: "m" })];
  assert.equal(none.safe - decModel(more).safe, 6200 * R);
  // Ended in December: what November held but wasn't spent comes back there.
  const ended = decModel(both, { ...late, ended_at: "2026-12-05T10:00:00Z" });
  assert.equal(ended.safe - none.safe, (19800 - 10000) * R);
});

test("hold: a trip starting next cycle holds nothing yet; its bookings count as they happen", () => {
  const dec = { ...manali, start_date: "2026-12-19" };
  const m = buildCycleModel({
    ...DEMO,
    transactions: [...DEMO.transactions, exp("b", "2026-11-09", 3000, { trip_id: "m" })],
    trips: [dec],
  });
  assert.equal(plain.safe - m.safe, 3000 * R);
  assert.equal(m.tripHeld, 0);
});

test("hold: a trip expense added to last cycle after payday, inside the hold, changes nothing", () => {
  const atPayday = [...DEMO.transactions, exp("d1", "2026-11-19", 5000, { trip_id: "m" })];
  const change = lastCycleChange({
    ...DEMO,
    period: DEMO.period,
    transactions: [flights, ...atPayday, exp("d9", "2026-11-21", 2000, { trip_id: "m" })],
    atPayday,
    trips: [manali],
  });
  assert.equal(change, 0);
});

test("Reports: trips stay out of averages unless switched on, but always count in the total", () => {
  const trip = exp("t", "2026-11-05", 5000, { trip_id: "m" });
  const base = { categories: DEMO.categories, schedule: [{ payDay: 1 }], today: DEMO.today, count: 1 };
  const [off] = cycleHistory({ ...base, transactions: [...DEMO.transactions, trip] });
  const [on] = cycleHistory({ ...base, transactions: [...DEMO.transactions, trip], includeTrips: true });
  const [none] = cycleHistory({ ...base, transactions: DEMO.transactions });
  assert.equal(off.flex, none.flex);
  assert.equal(on.flex - none.flex, 5000 * R);
  assert.equal(on.byCat.get("dine") - none.byCat.get("dine"), 5000 * R);
  assert.equal(off.spent - none.spent, 5000 * R);
  assert.equal(on.spent, off.spent);
  assert.equal(off.trip, on.trip);
});
