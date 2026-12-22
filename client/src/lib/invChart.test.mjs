import test from "node:test";
import assert from "node:assert/strict";
import {
  chartItem,
  putAt,
  valueAt,
  series,
  interestIn,
  projected,
  projectAt,
  lastMaturity,
  yGrid,
  staleValues,
  mAdd,
  mi,
  monthsFrom,
  mlab,
  groupOf,
  valueSeries,
} from "./invChart.mjs";

const inv = (/** @type {Record<string, unknown>} */ o) =>
  /** @type {any} */ ({
    id: "v",
    kind: "fd",
    name: "FD",
    amount: 100000,
    rate: null,
    payout: "",
    start_date: "2026-01-10",
    ...o,
  });

// ₹1,00,000 FD at 12% paid at maturity, Jan 2026 to Jan 2027.
const fd = chartItem(inv({ rate: 12, maturity_date: "2027-01-10" }), [], []);
// ₹3,000 a month SIP from Dec 2025, valued twice.
const sip = chartItem(
  inv({ id: "s", kind: "sip", amount: 3000, start_date: "2025-12-05" }),
  [],
  [
    { investment_id: "s", date: "2026-10-28", value: 35100 },
    { investment_id: "s", date: "2026-07-30", value: 24600 },
    { investment_id: "x", date: "2026-07-30", value: 1 },
  ],
);

test("month helpers", () => {
  assert.equal(mAdd("2026-11", 3), "2027-02");
  assert.equal(mAdd("2026-01", -1), "2025-12");
  assert.equal(mi("2025-12", "2026-02"), 2);
  assert.deepEqual(monthsFrom("2026-11", "2027-01"), ["2026-11", "2026-12", "2027-01"]);
  assert.equal(mlab("2026-02", "2026"), "Feb");
  assert.equal(mlab("2025-12", "2026"), "Dec 25");
  assert.equal(mlab("2027-10", "2026", true), "Oct 2027");
  assert.deepEqual(["fd", "ppf", "savings", "sip", "other"].map(groupOf), ["dep", "ppf", "sav", "mkt", "oth"]);
});

test("chartItem: the real row in chart shape, its own values sorted, payout '' as at maturity", () => {
  assert.equal(fd.payout, "maturity");
  assert.equal(fd.onMature, "payout");
  assert.deepEqual(
    sip.values.map((x) => x.date),
    ["2026-07-30", "2026-10-28"],
  );
});

test("putAt / valueAt: fixed rate accrues simply, monthly put-in counts instalments", () => {
  assert.equal(putAt(fd, "2025-12"), 0);
  assert.equal(putAt(fd, "2026-06"), 100000);
  assert.equal(valueAt(fd, "2026-07"), 106000); // 6 months at 12%
  assert.equal(valueAt(fd, "2027-06"), 112000); // stops at maturity
  assert.equal(putAt(sip, "2026-07"), 24000); // 8 instalments
  // Market-linked: the value entered, straight between entries, held after the last.
  assert.equal(valueAt(sip, "2026-07"), 24600);
  assert.equal(valueAt(sip, "2026-10"), 35100);
  assert.equal(valueAt(sip, "2026-11"), Math.round(36000 * (35100 / 33000)));
});

test("valueAt: kept interest grows a periodic-payout deposit", () => {
  const sav = chartItem(
    inv({ id: "k", kind: "savings", rate: 3, payout: "quarterly" }),
    [
      { id: "i", investment_id: "k", amount: 750, date: "2026-04-10", kept: true },
      { id: "j", investment_id: "k", amount: 750, date: "2026-07-10", kept: false },
    ],
    [],
  );
  assert.equal(valueAt(sav, "2026-03"), 100000);
  assert.equal(valueAt(sav, "2026-05"), 100750);
  assert.equal(sav.interest.length, 1);
});

test("series: totals and groups per month", () => {
  const s = series([fd, sip], ["2026-07"]);
  assert.equal(s[0].tot, 106000 + 24600);
  assert.equal(s[0].put, 100000 + 24000);
  assert.equal(s[0].dep, 106000);
  assert.equal(s[0].p_mkt, 24000);
});

test("interestIn: grey builds inside at-maturity deposits, lime was paid out", () => {
  const mis = chartItem(
    inv({ id: "m", kind: "pomis", rate: 7.2, payout: "monthly" }),
    [{ id: "p", investment_id: "m", amount: 600, date: "2026-08-10", kept: false }],
    [],
  );
  assert.deepEqual(interestIn([fd, mis, sip], "2026-08"), { grey: 1000, lime: 600, total: 1600 });
});

test("projected: interest still to come, fixed rate only", () => {
  assert.equal(projected(fd, "2026-11", 12), 2000); // 2 months left to Jan
  assert.equal(projected(sip, "2026-11", 12), 0);
  const mis = chartItem(inv({ kind: "pomis", rate: 12, payout: "monthly" }), [], []);
  assert.equal(projected(mis, "2026-11", 12), 12000);
});

test("investment forecasts follow payout dates and compound when configured", () => {
  const quarterly = chartItem(inv({ rate: 12, payout: "quarterly", start_date: "2026-12-10" }), [], []);
  assert.equal(projectAt(quarterly, "2026-11", "2027-02").paid, 0);
  assert.equal(projectAt(quarterly, "2026-11", "2027-03").paid, 3000);
  assert.equal(projected(quarterly, "2026-11", 4), 3000);

  const compound = chartItem(inv({ rate: 12, compound: true, maturity_date: "2027-01-10" }), [], []);
  assert.equal(valueAt(compound, "2027-01"), Math.round(100000 * 1.03 ** 4));
  const endOfMonth = chartItem(inv({ kind: "rd", start_date: "2026-01-31", maturity_date: "2026-02-28" }), [], []);
  assert.equal(putAt(endOfMonth, "2026-02"), 200000);
});

test("projectAt (D6): rate items grow, market-linked hold at today's value plus instalments at cost", () => {
  assert.deepEqual(projectAt(fd, "2026-11", "2026-12"), { val: 111000, put: 100000, paid: 0 });
  // Pays out at maturity by default: gone after it.
  assert.deepEqual(projectAt(fd, "2026-11", "2027-02"), { val: 0, put: 0, paid: 0 });
  const renew = { ...fd, onMature: /** @type {const} */ ("renew") };
  assert.equal(projectAt(renew, "2026-11", "2027-07").val, Math.round(112000 * (1 + 0.12 * 0.5)));
  const now = valueAt(sip, "2026-11");
  assert.deepEqual(projectAt(sip, "2026-11", "2027-01"), { val: now + 6000, put: putAt(sip, "2027-01"), paid: 0 });
  const stock = chartItem(
    inv({ kind: "stock", amount: 45000 }),
    [],
    [{ investment_id: "v", date: "2026-10-28", value: 41200 }],
  );
  assert.equal(projectAt(stock, "2026-11", "2031-11").val, 41200);
});

test("projectAt: PPF adds its monthly contribution and earns each April", () => {
  const ppf = chartItem(inv({ kind: "ppf", amount: 100000, rate: 7.1, payout: "yearly", contrib: 5000 }), [], []);
  const p = projectAt(ppf, "2026-11", "2027-04");
  assert.equal(p.put, 125000);
  assert.equal(p.val, Math.round(125000 * 1.071));
});

test("lastMaturity, yGrid, staleValues", () => {
  assert.equal(lastMaturity([fd, sip]), "2027-01");
  assert.equal(lastMaturity([sip]), null);
  // ₹0 to ₹10L in paise: ₹2L steps (5 intervals), as the prototype picks.
  assert.deepEqual(yGrid(0, 1000000 * 100, 100), [0, 20000000, 40000000, 60000000, 80000000, 100000000]);
  assert.deepEqual(yGrid(130000, 540000, 1), [200000, 300000, 400000, 500000]);
  assert.equal(staleValues([fd, sip], "2026-11-20"), null);
  assert.equal(staleValues([fd, sip], "2026-12-05"), "2026-10-28");
  const stock = chartItem(inv({ kind: "stock" }), [], []);
  assert.equal(staleValues([stock], "2026-11-20"), "");
  assert.equal(staleValues([fd], "2026-11-20"), null);
});

test("valueSeries: last 12 months, then the projection; a paid-out deposit leaves the line", () => {
  const y = valueSeries([fd], "2026-11", "+1Y");
  assert.equal(y.ms.length, 23); // Jan to Nov 2026 (11), then 12 projected
  assert.equal(y.ms[y.now], "2026-11");
  assert.equal(y.tot[y.now], valueAt(fd, "2026-11"));
  assert.equal(y.tot[y.ms.indexOf("2027-02")], 0);
  assert.deepEqual(valueSeries([sip], "2026-11", "All").ms.slice(0, 2), ["2025-12", "2026-01"]);
  assert.equal(valueSeries([sip], "2026-11", "1Y").ms.length, 12);
  assert.equal(valueSeries([sip], "2026-11", "1Y").paid.at(-1), 0);
});
