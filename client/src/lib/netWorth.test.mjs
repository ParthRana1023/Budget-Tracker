import test from "node:test";
import assert from "node:assert/strict";
import {
  bankOn,
  changeSince,
  lastMonthChange,
  reasonLine,
  netWorth,
  netWorthHistory,
  netWorthOn,
  partChanges,
} from "./netWorth.mjs";

const settings = { balance_amount: 50000, balance_as_of: "2026-10-01" };
const CARD = { id: "c1", name: "Regalia", statement_day: 20, due_day: 5, opening_balance: 0 };
const fd = {
  id: "fd",
  kind: "fd",
  name: "FD",
  amount: 10000,
  rate: 7,
  payout: "maturity",
  start_date: "2026-10-05",
  maturity_date: "2027-10-05",
};
const loan = { id: "l1", name: "Phone", principal: 100000, rate: 0, tenure_months: 10, start_date: "2026-09-01" };
const entries = [
  { id: "e1", type: "income", amount: 100000, date: "2026-09-01" },
  { id: "e2", type: "expense", payment_method: "upi", amount: 20000, date: "2026-09-15" },
  { id: "e3", type: "income", amount: 100000, date: "2026-10-01" },
  { id: "e4", type: "expense", payment_method: "upi", amount: 10000, date: "2026-10-01", debt_id: "l1" },
  { id: "e5", type: "expense", payment_method: "upi", amount: 30000, date: "2026-10-10" },
  { id: "e6", type: "expense", payment_method: "credit_card", card_id: "c1", amount: 5000, date: "2026-10-12" },
  // Dinner you paid; Rohan owes his part.
  { id: "e7", type: "expense", payment_method: "upi", amount: 3000, date: "2026-10-20", shares: { Rohan: 1000 } },
];
const input = {
  settings,
  entries,
  investments: [fd],
  cards: [CARD],
  debts: [loan],
  payments: [{ debt_id: "l1", date: "2026-10-01", amount: 10000 }],
  goalMoney: 200000,
  today: "2026-11-15",
};

test("bankOn: forward from the starting balance, backward to the first entry, null before", () => {
  // 50k + 100k − 10k EMI − 30k − 3k dinner − 10k into the FD; the card spend waits for its bill.
  assert.equal(bankOn(settings, entries, [fd], "2026-10-31"), 97000);
  assert.equal(bankOn(settings, entries, [fd], "2026-09-30"), 50000);
  assert.equal(bankOn(settings, entries, [fd], "2026-09-14"), 70000); // before the 20k spend
  assert.equal(bankOn(settings, entries, [fd], "2026-08-31"), null);
  assert.equal(bankOn({}, entries, [], "2026-10-31"), null);
});

test("netWorthOn adds assets, takes off liabilities, shows goal money inside the bank", () => {
  const n = netWorthOn(input, "2026-10-31");
  assert.deepEqual(n.assets, { bank: 97000, cash: 0, investments: 10000, owedToYou: 1000 });
  assert.deepEqual(n.liabilities, { cards: 5000, loans: 90000, youOwe: 0 });
  assert.equal(n.total, 97000 + 10000 + 1000 - 5000 - 90000);
  assert.equal(n.goals, 97000); // capped at the bank: goal money can't be more than the account holds
});

test("no starting balance: no total, parts still shown", () => {
  const n = netWorth({ ...input, settings: {} });
  assert.equal(n.total, null);
  assert.equal(n.bank, null);
  assert.equal(n.liabilities.loans, 90000); // the 1 Nov EMI isn't logged yet
  assert.equal(n.withoutBank, n.assetsTotal - n.liabilitiesTotal);
});

test("cash in hand: forward from the count, backward to when tracking began, 0 before", () => {
  // Tracking began 12 Oct; counted 2,000 on 25 Oct, after a 300 cash spend on 22 Oct.
  const s = { ...settings, cash_from: "2026-10-12", cash_amount: 2000, cash_as_of: "2026-10-25" };
  const e = [
    ...entries,
    { id: "c1", type: "expense", payment_method: "cash", amount: 300, date: "2026-10-22" },
    { id: "c2", type: "expense", payment_method: "cash", amount: 500, date: "2026-10-28" },
    {
      id: "c3",
      type: "expense",
      payment_method: "cash",
      source: "cash_count_expense",
      amount: 100,
      date: "2026-10-23",
    },
  ];
  const at = (/** @type {string} */ d) => netWorthOn({ ...input, settings: s, entries: e }, d);
  assert.equal(at("2026-10-31").assets.cash, 1400);
  assert.equal(at("2026-10-31").assets.bank, 97000); // cash spending left the wallet, not the bank
  assert.equal(at("2026-10-20").assets.cash, 2300);
  assert.equal(at("2026-10-24").assets.cash, 1900);
  assert.equal(at("2026-10-10").assets.cash, 0);
});

test("history: month ends, running month as of today, null where the bank isn't known", () => {
  const h = netWorthHistory(input, 4);
  assert.deepEqual(
    h.map((p) => p.date),
    ["2026-08-31", "2026-09-30", "2026-10-31", "2026-11-15"],
  );
  assert.equal(h[0].total, null);
  assert.equal(h[1].total, 50000 - 100000); // loan taken, no EMI yet
  assert.equal(h[2].total, 13000);
});

test("history: a month filled in by hand fills a gap, loans from Debts", () => {
  const h = netWorthHistory({ ...input, manualMonths: [{ month: "2026-08", bank: 60000, investments: 5000 }] }, 4);
  assert.deepEqual(h[0], { month: "2026-08", date: "2026-08-31", total: 65000, manual: true });
  assert.equal(h[1].manual, false);
});

test("changeSince: against the last tracked month, skipping gaps", () => {
  const pt = (month, total) => ({ month, date: `${month}-28`, total, manual: false });
  assert.deepEqual(changeSince([pt("2026-08", 100), pt("2026-09", null), pt("2026-10", 250)]), {
    month: "2026-10",
    now: 250,
    from: "2026-08",
    before: 100,
    change: 150,
    skipped: true,
  });
  assert.equal(changeSince([pt("2026-09", null), pt("2026-10", 250)]), null);
  assert.equal(changeSince([pt("2026-09", 100), pt("2026-10", null)]), null);
});

test("partChanges: biggest first, a loan paid down counts as a gain", () => {
  const a = netWorthOn(input, "2026-09-30");
  const b = netWorthOn(input, "2026-10-31");
  const parts = partChanges(a, b);
  assert.deepEqual(parts[0], { part: "bank", change: 47000 });
  assert.ok(parts.some((p) => p.part === "loans" && p.change === 10000));
  assert.ok(parts.every((p) => p.change !== 0));
});

test("lastMonthChange: last month-end against the last tracked one; null when unknown", () => {
  assert.deepEqual(lastMonthChange(input), {
    month: "2026-10",
    now: 13000,
    from: "2026-09",
    before: -50000,
    change: 63000,
    skipped: false,
  });
  assert.equal(lastMonthChange({ ...input, today: "2026-10-03" }), null); // August end unknown
  assert.equal(lastMonthChange({ ...input, settings: {} }), null); // no bank balance
});

test("reasonLine: the two biggest parts moving with the total", () => {
  const parts = [
    { part: "bank", change: 15000 },
    { part: "cards", change: -4000 },
    { part: "loans", change: 3600 },
    { part: "cash", change: 200 },
  ];
  assert.equal(reasonLine(parts, 14800), "Mostly more in the bank and EMIs paying loans down.");
  assert.equal(reasonLine(parts, -100), "Mostly higher card dues.");
  assert.equal(reasonLine(parts, 0), null);
  assert.equal(reasonLine([], 500), null);
});
