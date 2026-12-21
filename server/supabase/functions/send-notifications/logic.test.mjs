import test from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  billPush,
  billsDueOn,
  cardPush,
  categoryAlerts,
  categoryPush,
  claimThenSend,
  recapPush,
  recapsDue,
  cardReminders,
  channels,
  inTodaysBase,
  isQuiet,
  latePush,
  lateReminders,
  localParts,
  money,
  safeNow,
  weeklyPush,
  withTripEntries,
  debtPush,
  netWorthPush,
  pacePush,
  likelyShort,
  shortPush,
  recurringFoundPush,
  priceUpPush,
} from "./logic.mjs";

test("local date, hour and weekday in the user's time zone", () => {
  // 20:30 UTC Sunday 22 Nov = 02:00 Monday 23 Nov in India.
  assert.deepEqual(localParts(new Date("2026-11-22T20:30:00Z"), "Asia/Kolkata"), {
    date: "2026-11-23",
    hour: 2,
    weekday: 1,
  });
  assert.equal(localParts(new Date("2026-11-22T20:30:00Z"), "Europe/London").date, "2026-11-22");
});

test("quiet hours, including past midnight", () => {
  const s = { quiet_hours_on: true, quiet_from: 22, quiet_to: 8 };
  assert.equal(isQuiet(23, s), true);
  assert.equal(isQuiet(3, s), true);
  assert.equal(isQuiet(8, s), false);
  assert.equal(isQuiet(12, s), false);
  assert.equal(isQuiet(13, { quiet_hours_on: true, quiet_from: 12, quiet_to: 14 }), true);
  assert.equal(isQuiet(23, { ...s, quiet_hours_on: false }), false);
});

test("bills due on a date: recurring items and fixed bills without one", () => {
  const items = [
    { id: "r1", name: "Rent", amount: 2800000, type: "expense", category_id: "c1", day_of_month: 3, active: true },
    {
      id: "r2",
      name: "Netflix",
      amount: 64900,
      type: "expense",
      category_id: null,
      day_of_month: 3,
      active: true,
      skip_month: "2026-12",
    },
    { id: "r3", name: "Salary", amount: 9000000, type: "income", category_id: null, day_of_month: 3, active: true },
  ];
  const cats = [
    { id: "c1", name: "Rent", type: "fixed", monthly_limit: 2800000, due_day: 3 },
    { id: "c2", name: "Internet", type: "fixed", monthly_limit: 120000, due_day: 3 },
    { id: "c3", name: "Phone", type: "fixed", monthly_limit: 60000, due_day: 4 },
  ];
  assert.deepEqual(billsDueOn(items, cats, "2026-11-03"), [
    { ref: "item:r1:2026-11-03", name: "Rent", amount: 2800000 },
    { ref: "item:r2:2026-11-03", name: "Netflix", amount: 64900 },
    { ref: "bill:c2:2026-11-03", name: "Internet", amount: 120000 },
  ]);
  assert.equal(billsDueOn(items, cats, "2026-12-03").length, 2, "a skipped month is left out");
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
});

test("channels: email needs a sender and the switch, push needs a device and the kind on", () => {
  const s = {
    email_notifications: true,
    weekly_summary: false,
    notify_due: true,
    push_bills: true,
    push_weekly: false,
  };
  assert.deepEqual(channels(s, { emailReady: true, pushReady: true, devices: 1 }), {
    bills: { email: true, push: true },
    weekly: { email: false, push: false },
    cards: { push: true },
    category: { push: true },
    pace: { push: true },
    priceUp: { push: true },
    debt: { push: true },
    netWorth: { push: true },
    short: { push: true },
    recurringFound: { push: false },
    recap: { email: true, push: true },
  });
  assert.deepEqual(channels(s, { emailReady: false, pushReady: true, devices: 0 }), {
    bills: { email: false, push: false },
    weekly: { email: false, push: false },
    cards: { push: false },
    category: { push: false },
    pace: { push: false },
    priceUp: { push: false },
    debt: { push: false },
    netWorth: { push: false },
    short: { push: false },
    recurringFound: { push: false },
    recap: { email: false, push: false },
  });
  for (const [key, col] of [
    ["pace", "push_pace"],
    ["priceUp", "push_price_up"],
    ["debt", "push_debt"],
    ["netWorth", "push_net_worth"],
    ["short", "push_short"],
  ])
    assert.equal(
      channels({ ...s, [col]: false }, { emailReady: true, pushReady: true, devices: 1 })[key].push,
      false,
      col,
    );
  assert.equal(
    channels({ ...s, push_category_alerts: false }, { emailReady: true, pushReady: true, devices: 1 }).category.push,
    false,
  );
  assert.equal(
    channels({ ...s, push_cards: false }, { emailReady: true, pushReady: true, devices: 1 }).cards.push,
    false,
  );
  assert.equal(channels(s, { emailReady: true, pushReady: false, devices: 2 }).bills.push, false, "no VAPID keys");
  assert.equal(
    channels({ ...s, notify_due: false }, { emailReady: true, pushReady: true, devices: 1 }).bills.email,
    false,
  );
  assert.equal(
    channels({}, { emailReady: true, pushReady: true, devices: 1 }).weekly.push,
    true,
    "push kinds default on",
  );
  assert.equal(
    channels({}, { emailReady: true, pushReady: true, devices: 1 }).weekly.email,
    false,
    "email defaults off",
  );
});

test("push text for bills and the weekly summary (design handoff v3)", () => {
  const rent = { ref: "item:11111111-1111-1111-1111-111111111111:2026-11-25", name: "Rent", amount: 1200000 };
  assert.deepEqual(billPush(rent, 1, "2026-11-25"), {
    title: "Rent is due tomorrow",
    body: "₹12,000 · Tap to record it once it’s paid.",
    url: "/dashboard?record=11111111-1111-1111-1111-111111111111",
    tag: "bill-11111111-1111-1111-1111-111111111111-2026-11",
    actions: [{ action: "record", title: "Record it" }],
  });
  assert.equal(billPush(rent, 3, "2026-11-25").title, "Rent is due in 3 days");
  assert.equal(billPush(rent, 7, "2026-11-25").title, "Rent is due on 25 Nov");
  const bill = { ref: "bill:22222222-2222-2222-2222-222222222222:2026-12-01", name: "Insurance", amount: 300000 };
  assert.equal(billPush(bill, 1, "2026-12-01").url, "/dashboard?pay=22222222-2222-2222-2222-222222222222");
  assert.equal(weeklyPush(842000, 1430000, "2026-11-30").title, "Your week: ₹8,420 spent");
  assert.equal(
    weeklyPush(842000, 1430000, "2026-11-30").body,
    "₹14,300 is safe to spend until 30 Nov. Savings are already set aside.",
  );
  assert.equal(
    weeklyPush(842000, -5000, "2026-11-30").body,
    "Nothing is left to spend until 30 Nov. Savings are already set aside.",
  );
});

test("message amounts follow the user's base currency", () => {
  assert.equal(money(1200000), "₹12,000");
  assert.equal(money(150050, "USD"), "$1,501", "whole units");
  assert.equal(money(12000, "JPY"), "¥12,000", "yen have no minor unit");
  assert.equal(
    billPush({ ref: "bill:c1:2026-11-25", name: "Rent", amount: 150000 }, 3, "2026-11-25", "USD").body,
    "$1,500 · Tap to record it once it’s paid.",
  );
});

test("the weekly summary's safe to spend is the Dashboard's: pay minus savings, bills and spending", () => {
  const settings = {
    take_home_pay: 10000000,
    savings_pct: 20,
    month_start_day: 1,
    plan_changes: [
      { field: "payday", to_value: 1, applies: "start", effective_from: "2026-01-01" },
      { field: "salary", to_value: 10000000, applies: "start", effective_from: "2026-01-01" },
      { field: "save_pct", to_value: 20, applies: "start", effective_from: "2026-01-01" },
    ],
  };
  const categories = [
    { id: "rent", name: "Rent", type: "fixed", monthly_limit: 2800000, due_day: 3 },
    { id: "food", name: "Groceries", type: "flexible", monthly_limit: 1000000 },
  ];
  const transactions = [
    { id: "t1", type: "income", amount: 10000000, date: "2026-11-01" },
    { id: "t2", type: "savings_transfer", amount: 2000000, date: "2026-11-01" },
    { id: "t3", type: "expense", amount: 2800000, date: "2026-11-03", category_id: "rent" },
    { id: "t4", type: "expense", amount: 500000, date: "2026-11-20", category_id: "food" },
  ];
  const r = safeNow({ settings, categories, transactions, recurringItems: [], today: "2026-11-23" });
  assert.equal(r.cycleStart, "2026-11-01");
  assert.equal(r.cycleEnd, "2026-11-30");
  // 1,00,000 − 20,000 saved − 28,000 rent − 5,000 groceries
  assert.equal(r.safe, 4700000);
});

test("a week across a base switch: older entries in today's base, at the rate rows set in it carry", () => {
  const entries = [
    { amount: 200000, base_currency: "INR" }, // ₹2,000
    { amount: 2500, base_currency: "USD" },
    { amount: 9999, base_currency: "EUR" }, // no rate known: left out
  ];
  const rows = [
    { original_currency: "INR", fx_rate: 0.0125, fx_date: "2026-11-01" },
    { original_currency: "INR", fx_rate: 0.012, fx_date: "2026-12-01" },
  ];
  assert.deepEqual(
    inTodaysBase(entries, "USD", rows).map((t) => t.amount),
    [2400, 2500],
  );
});

test("card bill reminders: 3 days before and on the due day, per card, only while the bill is unpaid", () => {
  const cards = [
    { id: "c1", name: "HDFC Regalia", statement_day: 20, due_day: 18, opening_balance: 0, reminders: true },
    { id: "c2", name: "Axis Ace", statement_day: 20, due_day: 18, opening_balance: 0, reminders: false },
    { id: "c3", name: "Old", statement_day: 20, due_day: 18, opening_balance: 900000, archived_at: "2026-11-01" },
  ];
  const spend = [
    { type: "expense", payment_method: "credit_card", card_id: "c1", amount: 1800000, date: "2026-11-10" },
    { type: "expense", payment_method: "credit_card", card_id: "c2", amount: 500000, date: "2026-11-10" },
  ];
  const [r] = cardReminders(cards, spend, "2026-12-15");
  assert.deepEqual(r, {
    ref: "card:c1:2026-12-18:3",
    cardId: "c1",
    name: "HDFC Regalia",
    amount: 1800000,
    due: "2026-12-18",
    days: 3,
  });
  assert.equal(cardReminders(cards, spend, "2026-12-15").length, 1, "reminders off and archived cards left out");
  assert.equal(cardReminders(cards, spend, "2026-12-16").length, 0, "not 2 days before");
  assert.equal(cardReminders(cards, spend, "2026-12-18")[0].ref, "card:c1:2026-12-18:0", "on the day");
  const paid = [...spend, { type: "card_payment", card_id: "c1", amount: 1800000, date: "2026-12-14" }];
  assert.deepEqual(cardReminders(cards, paid, "2026-12-15"), [], "already paid");
  assert.deepEqual(cardPush(r, "INR"), {
    title: "Card bill due in 3 days",
    body: "₹18,000 on HDFC Regalia is due Fri, 18 Dec. Mark it paid once it’s done.",
    url: "/dashboard?modal=payCard&card=c1",
    tag: "card-c1-2026-12-18",
    actions: [{ action: "paid", title: "Mark paid" }],
  });
  assert.equal(cardPush({ ...r, days: 0 }, "INR").title, "Card bill due today");
  assert.match(cardPush({ ...r, days: 0 }, "INR").body, / is due today\./);
});

test("safeNow: a change to last cycle after its payday comes off this cycle (v5 0b)", async () => {
  const { safeNow } = await import("./logic.mjs");
  const settings = { month_start_day: 1, take_home_pay: 10000000, savings_pct: 0 };
  const october = [{ id: "o", type: "income", amount: 100, date: "2026-10-01" }];
  const transactions = [...october, { id: "n", type: "income", amount: 5000000, date: "2026-11-01" }];
  const plain = safeNow({
    settings,
    categories: [],
    transactions,
    recurringItems: [],
    today: "2026-11-23",
    earlierAtPayday: october,
  });
  const late = [...transactions, { id: "l", type: "expense", amount: 30000, date: "2026-10-30" }];
  const moved = safeNow({
    settings,
    categories: [],
    transactions: late,
    recurringItems: [],
    today: "2026-11-23",
    earlierAtPayday: october,
  });
  assert.equal(plain.safe - moved.safe, 30000);
});

test("withTripEntries: older trip bookings join the recent entries once", () => {
  const recent = [{ id: "a" }, { id: "b" }];
  assert.deepEqual(
    withTripEntries(recent, [{ id: "b" }, { id: "old" }]).map((t) => t.id),
    ["a", "b", "old"],
  );
});

test("late recurring shares: 7 days after they were added, then once a month until paid (v8 D7)", () => {
  const rule = "11111111-1111-4111-8111-111111111111";
  const elec = {
    id: "t1",
    type: "expense",
    amount: 120000,
    date: "2026-10-05",
    note: "Electricity",
    shares: { Rohan: 60000 },
    external_id: `recurring:${rule}:2026-10-01`,
    trip_id: null,
  };
  assert.deepEqual(lateReminders([elec], "2026-10-11"), []);
  assert.deepEqual(
    lateReminders([elec], "2026-10-12").map((r) => r.ref),
    ["late:t1|Rohan:0"],
  );
  assert.equal(lateReminders([elec], "2026-11-11")[0].ref, "late:t1|Rohan:0");
  assert.equal(lateReminders([elec], "2026-11-12")[0].ref, "late:t1|Rohan:1");
  const paid = {
    id: "p1",
    type: "repayment",
    amount: 60000,
    payee: "Rohan",
    repays: "t1",
    date: "2026-10-20",
    trip_id: null,
  };
  assert.deepEqual(lateReminders([elec, paid], "2026-11-12"), []);
  // An everyday split (not from a recurring item) is never late.
  assert.deepEqual(lateReminders([{ ...elec, external_id: null }], "2026-11-12"), []);

  const net = {
    ...elec,
    id: "t2",
    date: "2026-11-02",
    note: "ACT Fibernet",
    shares: null,
    paid_by: "Rohan",
    my_share: 60000,
  };
  const late = lateReminders([elec, net], "2026-11-20").map((r) => r.item);
  const msg = latePush(late);
  assert.equal(msg.title, "Rohan hasn’t paid for Electricity · Oct · 1 more late");
  assert.match(msg.body, /^₹600 still open\. Tap to settle up\.$/);
  assert.equal(msg.url, "/people?p=Rohan");
  assert.equal(latePush([late[1]]).title, "You haven’t paid Rohan for ACT Fibernet · Nov");
});

test("category alert push: what it says and where it opens", () => {
  assert.deepEqual(categoryPush({ categoryId: "c1", name: "Food", spent: 620000, usual: 410000, pct: 51 }, 12), {
    title: "Food is 51% above your usual pace",
    body: "₹6,200 so far this cycle, against a usual ₹4,100 by day 12.",
    url: "/reports",
    tag: "category:c1",
  });
});

test("the job's categoryAlerts is the shared Dashboard maths", () => {
  const r = categoryAlerts({ transactions: [], categories: [], settings: { month_start_day: 1 }, today: "2026-12-12" });
  assert.deepEqual(r, { cycleStart: "2026-12-01", day: 12, alerts: [] });
});

test("recaps: their own switch, email and push unless turned off", () => {
  const ctx = { emailReady: true, pushReady: true, devices: 1 };
  assert.deepEqual(channels({ weekly_summary: false }, ctx).recap, { email: true, push: true });
  assert.deepEqual(channels({ weekly_summary: true, recaps: false }, ctx).recap, { email: false, push: false });
});

test("monthly card reminders use the last day in a short month and report the unpaid portion", () => {
  const card = { id: "c1", name: "HDFC", statement_day: 20, due_day: 10, opening_balance: 10000, reminder_day: 31 };
  const partial = [{ type: "card_payment", card_id: "c1", amount: 3000, date: "2027-02-27" }];
  assert.deepEqual(cardReminders([card], partial, "2027-02-27"), []);
  const [reminder] = cardReminders([card], partial, "2027-02-28");
  assert.equal(reminder.ref, "card:c1:monthly:2027-02");
  assert.equal(reminder.amount, 7000);
  assert.equal(cardPush(reminder).title, "Card bill reminder");
  assert.deepEqual(cardReminders([{ ...card, opening_balance: 3000 }], partial, "2027-02-28"), []);
  assert.deepEqual(cardReminders([{ ...card, reminders: false }], partial, "2027-02-28"), []);
  assert.deepEqual(cardReminders([{ ...card, archived_at: "2027-02-26" }], partial, "2027-02-28"), []);
});

test("a custom day that overlaps an automatic card reminder uses the existing send key", () => {
  const card = { id: "c1", name: "HDFC", statement_day: 20, due_day: 10, opening_balance: 10000 };
  for (const day of [7, 10]) {
    const date = `2027-03-${String(day).padStart(2, "0")}`;
    const reminders = cardReminders([{ ...card, reminder_day: day }], [], date);
    assert.equal(reminders.length, 1);
    assert.deepEqual(reminders, cardReminders([card], [], date));
  }
});

test("recapsDue: the cycle that ended, for 3 days, and the year on 1-3 January", () => {
  const s = { month_start_day: 1, plan_changes: [] };
  assert.deepEqual(recapsDue(s, "2026-12-01"), ["cycle-2026-11-01"]);
  assert.deepEqual(recapsDue(s, "2026-12-03"), ["cycle-2026-11-01"]);
  assert.deepEqual(recapsDue(s, "2026-12-04"), []);
  assert.deepEqual(recapsDue(s, "2027-01-02"), ["cycle-2026-12-01", "year-2026"]);
  assert.deepEqual(recapsDue({ month_start_day: 25, plan_changes: [] }, "2027-01-02"), ["year-2026"]);
});

test("recapPush: saved, rate and no-spend days, opening the recap", () => {
  const msg = recapPush({
    key: "cycle-2026-11-01",
    label: "November 2026",
    saved: 2000000,
    savingsRate: 20,
    noSpendDays: 1,
  });
  assert.equal(msg.title, "Your November 2026 recap is ready");
  assert.match(msg.body, /^You saved .*20,000.* \(20% of income\) and had 1 no-spend day\.$/);
  assert.equal(msg.url, "/recap/cycle-2026-11-01");
  assert.doesNotMatch(
    recapPush({ key: "year-2026", label: "2026", saved: 0, savingsRate: null, noSpendDays: 3 }).body,
    /income/,
  );
});

/** A fake service client over an in-memory notification_log with a unique (user_id, kind, ref). */
const fakeLog = (existing = []) => {
  const rows = [...existing];
  const same = (a, b) => a.user_id === b.user_id && a.kind === b.kind && a.ref === b.ref;
  return {
    rows,
    from: () => ({
      insert: (row) => ({
        select: async () => {
          if (rows.some((r) => same(r, row))) return { error: { code: "23505" } };
          rows.push(row);
          return { error: null };
        },
      }),
      delete: () => ({
        match: async (row) => {
          rows.splice(
            rows.findIndex((r) => same(r, row)),
            1,
          );
          return { error: null };
        },
      }),
    }),
  };
};
const bill = (ref) => ({ user_id: "u1", kind: "bill", ref });

test("claimThenSend gives the claim back when sending fails, so the next run retries", async () => {
  const db = fakeLog();
  await assert.rejects(
    claimThenSend(db, [bill("rent")], async () => {
      throw new Error("Resend 503");
    }),
  );
  assert.deepEqual(db.rows, []);
  let sends = 0;
  assert.equal(await claimThenSend(db, [bill("rent")], async (went) => (sends++, went())), true);
  assert.equal(sends, 1);
  assert.deepEqual(db.rows, [bill("rent")]);
});

test("claimThenSend keeps the claim once something went out, so nothing is sent twice", async () => {
  const db = fakeLog();
  await assert.rejects(
    claimThenSend(db, [bill("rent")], async (went) => {
      went(); // the email went out
      throw new Error("push 500");
    }),
  );
  assert.deepEqual(db.rows, [bill("rent")]);
  let sends = 0;
  assert.equal(await claimThenSend(db, [bill("rent")], async () => sends++), false);
  assert.equal(sends, 0);
});

test("claimThenSend sends only for rows it claimed, and gives back only those", async () => {
  const db = fakeLog([bill("late:a:0")]);
  let got;
  await assert.rejects(
    claimThenSend(db, [bill("late:a:0"), bill("late:b:0")], async (_went, claimed) => {
      got = claimed.map((r) => r.ref);
      throw new Error("Resend down");
    }),
  );
  assert.deepEqual(got, ["late:b:0"]);
  assert.deepEqual(db.rows, [bill("late:a:0")]);
});

test("nudge push text (v12, Push States 3l)", () => {
  assert.deepEqual(pacePush({ over: 340000, daysLeft: 9, safe: 1430000 }), {
    title: "You're spending ahead of pace",
    body: "₹3,400 more than planned by today, with 9 days to payday. ₹14,300 is safe to spend.",
    url: "/dashboard?view=budgets",
    tag: "pace",
  });
  const up = priceUpPush({ itemId: "net", name: "Fibernet", was: 70000, now: 80000, date: "2026-12-10" });
  assert.equal(up.title, "Fibernet went up by ₹100");
  assert.equal(up.body, "It's ₹800 a month now, from 10 Dec. Check it in Bills & recurring.");
  assert.equal(up.url, "/dashboard?view=bills&rule=net");
  const base = { debtId: "l", name: "Car", left: 5000000, emi: 500000, endDate: "2027-03-10", debtFree: "2028-08-01" };
  const today = "2026-12-12";
  assert.deepEqual(debtPush({ ...base, key: "half" }, today), {
    title: "Car is half paid",
    body: "₹50,000 to go. Debt-free by Aug 2028 with your plan.",
    url: "/debts?loan=l",
    tag: "debt:l",
  });
  assert.equal(debtPush({ ...base, key: "half", debtFree: null }, today).body, "₹50,000 to go.");
  assert.equal(debtPush({ ...base, key: "three" }, today).title, "Car has 3 EMIs left");
  assert.equal(debtPush({ ...base, key: "three" }, today).body, "Last EMI 10 Mar 2027.");
  assert.equal(debtPush({ ...base, key: "done" }, today).title, "Car is paid off");
  assert.equal(
    debtPush({ ...base, key: "done" }, today).body,
    "That's ₹5,000 a month back in safe to spend from January.",
  );
  assert.deepEqual(netWorthPush({ month: "2026-11", now: 12300000, from: "2026-09", change: -450000 }), {
    title: "November net worth: ₹1,23,000",
    body: "Down ₹4,500 from September. Tap for the breakdown.",
    url: "/net-worth",
    tag: "net-worth",
  });
});

test("forecast pushes: likely short and monthly payment found (v13)", () => {
  assert.equal(
    channels({ push_recurring_found: true }, { emailReady: false, pushReady: true, devices: 1 }).recurringFound.push,
    true,
  );
  assert.deepEqual(shortPush({ cycleStart: "2026-11-01", date: "2026-11-30", shortBy: 70000, gapPerDay: 25000 }), {
    title: "You might run short before payday",
    body: "About ₹700 short around 30 Nov at this pace. ₹250 a day less gets you there.",
    url: "/dashboard?scroll=run",
    tag: "short-2026-11-01",
  });
  const r = recurringFoundPush({
    key: "cult fit",
    name: "Cult.fit",
    amount: 149900,
    dayOfMonth: 9,
    dates: ["a", "b", "c"],
  });
  assert.equal(r.title, "Cult.fit looks like a monthly payment");
  assert.equal(r.body, "₹1,499 around the 9th, three months running. Make it recurring?");
  assert.equal(r.url, "/dashboard?scroll=ins&mp=cult%20fit");
  assert.equal(r.tag, "found-cult fit");
  assert.deepEqual(
    r.actions.map((a) => a.action),
    ["make", "not"],
  );
  assert.ok(
    recurringFoundPush({
      ...r,
      key: "x",
      name: "X",
      amount: 1,
      dayOfMonth: 22,
      dates: ["a", "b", "c", "d"],
    }).body.includes("22nd, four months"),
  );
});

test("likelyShort: the most likely line below ₹0, not in the first cycle or the last 2 days", () => {
  const settings = { month_start_day: 1, take_home_pay: 3000000, savings_pct: 0, currency: "INR" };
  const categories = [{ id: "food", name: "Food", type: "flexible", monthly_limit: 2500000, is_active: true }];
  const entries = [];
  let n = 0;
  for (let m = 8; m <= 12; m++) {
    const mm = String(m).padStart(2, "0");
    entries.push({ id: `i${m}`, type: "income", amount: 3000000, date: `2026-${mm}-01`, category_id: null });
    for (let d = 1; d <= (m === 12 ? 10 : 28); d++)
      entries.push({
        id: `e${++n}`,
        type: "expense",
        amount: 150000,
        category_id: "food",
        date: `2026-${mm}-${String(d).padStart(2, "0")}`,
      });
  }
  const input = { settings, categories, transactions: entries, recurringItems: [], today: "2026-12-10" };
  const short = likelyShort(input);
  assert.ok(short, "₹1,500 a day with ₹15,000 left on day 10 runs out well before payday");
  assert.equal(short.cycleStart, "2026-12-01");
  assert.equal(short.payday, "2027-01-01");
  assert.ok(short.date > "2026-12-10" && short.date < "2027-01-01");
  assert.ok(short.shortBy > 0 && short.gapPerDay > 0);
  assert.equal(likelyShort({ ...input, today: "2026-12-30" }), null, "payday under 3 days away");
  const fresh = entries.filter((t) => t.date >= "2026-12-01");
  assert.equal(likelyShort({ ...input, transactions: fresh }), null, "first cycle: nothing learned yet");
});

test("safeNow applies one-cycle limits for this cycle only", () => {
  const settings = { month_start_day: 1, take_home_pay: 5000000, savings_pct: 20, currency: "INR" };
  const categories = [
    { id: "rent", name: "Rent", type: "fixed", monthly_limit: 1000000, is_active: true },
    { id: "food", name: "Food", type: "flexible", monthly_limit: 1000000, is_active: true },
  ];
  const input = {
    settings,
    categories,
    transactions: [
      { id: "i1", type: "income", amount: 5000000, date: "2026-12-01" },
      { id: "e1", type: "expense", amount: 500000, category_id: "food", date: "2026-12-05" },
    ],
    recurringItems: [],
    today: "2026-12-10",
  };
  const base = safeNow(input);
  const nextOnly = safeNow({
    ...input,
    cycleLimits: [
      { category_id: "rent", cycle_start: "2027-01-01", monthly_limit: 1500000 },
      { category_id: "food", cycle_start: "2027-01-01", monthly_limit: 100000 },
    ],
  });
  assert.equal(nextOnly.safe, base.safe);
  assert.equal(nextOnly.paceDiff, base.paceDiff);

  const thisOnly = safeNow({
    ...input,
    cycleLimits: [
      { category_id: "rent", cycle_start: "2026-12-01", monthly_limit: 1500000 },
      { category_id: "food", cycle_start: "2026-12-01", monthly_limit: 2000000 },
    ],
  });
  assert.equal(thisOnly.safe, base.safe - 500000, "fixed one-cycle limit reduces safe to spend");
  assert.ok(thisOnly.paceDiff > base.paceDiff, "flexible one-cycle limit raises pace headroom");
});
