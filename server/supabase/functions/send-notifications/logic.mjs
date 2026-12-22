// What the hourly email and push job sends, worked out from a user's settings and rows. Only plain
// relative imports (the Dashboard's own budget maths, copied into ../_shared/budget), so both the
// Edge Function (Deno) and node:test (logic.test.mjs) can load it. Amounts are minor units of the
// user's base currency.

import { buildCycleModel } from "../_shared/budget/cycleModel.mjs";
import { cardDebtCarry, cycleBefore, lastCycleChange } from "../_shared/budget/rollover.mjs";
import { cardStatus, DUE_SOON_DAYS, lastOn } from "../_shared/budget/cards.mjs";
import { cycleFor, paySchedule } from "../_shared/budget/periods.mjs";
import { label, LATE_DAYS, peopleItems, peopleLate } from "../_shared/budget/people.mjs";
export { categoryAlerts } from "../_shared/budget/categoryPace.mjs";
export { recap, recapPeriod } from "../_shared/budget/recap.mjs";
export { fetchAll } from "../_shared/budget/fetchAll.mjs";
export { debtMilestones, netWorthDue, overallPace, priceUps } from "../_shared/budget/nudges.mjs";
export { lastMonthChange } from "../_shared/budget/netWorth.mjs";
export { detectRecurring, hiddenKeys } from "../_shared/budget/forecast.mjs";
import { learnForecast, MIN_CYCLES } from "../_shared/budget/forecast.mjs";
import { projectUntilPayday } from "../_shared/budget/untilPayday.mjs";
import { addDaysStr } from "../_shared/budget/cycle.mjs";

/**
 * The user's local date ('YYYY-MM-DD'), hour (0-23) and weekday (0 Sunday) at `now`.
 * @param {Date} now @param {string} timeZone
 */
export function localParts(now, timeZone) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    })
      .formatToParts(now)
      .map((x) => [x.type, x.value]),
  );
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    hour: Number(p.hour),
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday),
  };
}

/**
 * Inside quiet hours? `from`-`to` may wrap past midnight (22 -> 8). from = to means all day.
 * @param {number} hour @param {{ quiet_hours_on: boolean, quiet_from: number, quiet_to: number }} s
 */
export function isQuiet(hour, s) {
  if (!s.quiet_hours_on) return false;
  const { quiet_from: from, quiet_to: to } = s;
  if (from === to) return true;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** 'YYYY-MM-DD' plus n days (calendar dates, no time zone). @param {string} date @param {number} n */
export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Bills due on `due` ('YYYY-MM-DD'): active recurring expenses with that day of month (not
 * skipped that month), and fixed bills with that due day that have no recurring item of their own.
 * Each has a `ref` that stays the same for that bill and date, so it is only emailed once.
 * @param {{ id: string, name: string, amount: number, type: string, category_id: string | null, day_of_month: number | null, active: boolean, skip_month?: string | null }[]} items
 * @param {{ id: string, name: string, type: string, monthly_limit: number, due_day: number | null, is_active?: boolean }[]} categories
 * @param {string} due
 */
export function billsDueOn(items, categories, due) {
  const day = Number(due.slice(8)),
    month = due.slice(0, 7);
  const recurring = items.filter(
    (r) => r.active && r.type === "expense" && r.day_of_month === day && r.skip_month !== month,
  );
  const covered = new Set(items.filter((r) => r.active).map((r) => r.category_id));
  const fixed = categories.filter(
    (c) => c.type === "fixed" && c.is_active !== false && c.due_day === day && !covered.has(c.id),
  );
  return [
    ...recurring.map((r) => ({ ref: `item:${r.id}:${due}`, name: r.name, amount: Number(r.amount) })),
    ...fixed.map((c) => ({ ref: `bill:${c.id}:${due}`, name: c.name, amount: Number(c.monthly_limit) })),
  ];
}

/**
 * An amount in the user's base currency with its own decimals, for message text (design handoff
 * v3: "₹12,000.00", "$1,500.50", "¥3,200").
 * @param {number} minor amount in minor units (paise, cents; whole yen) @param {string} [currency]
 */
export function money(minor, currency = "INR") {
  // Whole units, like every amount on screen (handoff v4 §12); a rounded zero has no minus.
  const whole = Math.round(minor / 10 ** digitsOf(currency)) || 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(whole);
}

const digitsOf = (/** @type {string} */ currency) =>
  new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;

/**
 * Entries in today's base (like the Dashboard, lib/baseSwitch.mjs). A week or the reserve can
 * straddle a base switch: entries from an older base convert at today's rate, which bills, limits
 * and goals set in that base carry (re-priced each cycle). Entries in a base with no known rate
 * are left out rather than mixed in.
 * @template {{ amount: number, base_currency?: string | null, my_share?: number | null }} T
 * @param {T[]} entries @param {string} base
 * @param {Array<{ original_currency?: string | null, fx_rate?: number | null, fx_date?: string | null }>} rateRows
 * @returns {T[]}
 */
export function inTodaysBase(entries, base, rateRows) {
  /** @type {Map<string, { rate: number, date: string }>} */
  const rates = new Map();
  for (const r of rateRows) {
    const c = r.original_currency,
      rate = Number(r.fx_rate);
    if (c && rate > 0 && (!rates.has(c) || (r.fx_date ?? "") > /** @type {any} */ (rates.get(c)).date))
      rates.set(c, { rate, date: r.fx_date ?? "" });
  }
  return entries.flatMap((t) => {
    const c = t.base_currency ?? base;
    if (c === base) return [t];
    const r = rates.get(c);
    if (!r) return [];
    const minor = (amount) => Math.round((Number(amount) / 10 ** digitsOf(c)) * r.rate * 10 ** digitsOf(base));
    return [
      {
        ...t,
        amount: minor(t.amount),
        recorded_amount: Number(t.amount),
        ...(t.my_share != null && { my_share: minor(t.my_share) }),
      },
    ];
  });
}

/** The weekly summary goes out on Monday from this local hour. */
export const WEEKLY_HOUR = 9;

/**
 * Which channels each kind goes out on this run. Email needs the user's switch and a configured
 * sender; push needs the user's per-kind switch and at least one subscribed device.
 * Card bills are push only (handoff v4).
 * Recaps (v10) go out by email and to every device unless turned off (their own switch since v11).
 * @param {{ email_notifications?: boolean, weekly_summary?: boolean, notify_due?: boolean, push_bills?: boolean, push_weekly?: boolean, push_cards?: boolean, push_category_alerts?: boolean, recaps?: boolean }} s
 * @param {{ emailReady: boolean, pushReady: boolean, devices: number }} ctx
 */
export function channels(s, { emailReady, pushReady, devices }) {
  const push = pushReady && devices > 0;
  return {
    bills: { email: emailReady && !!s.email_notifications && !!s.notify_due, push: push && s.push_bills !== false },
    weekly: { email: emailReady && !!s.weekly_summary, push: push && s.push_weekly !== false },
    cards: { push: push && s.push_cards !== false },
    category: { push: push && s.push_category_alerts !== false },
    // Nudges (v12): push only, each on its own switch.
    pace: { push: push && s.push_pace !== false },
    priceUp: { push: push && s.push_price_up !== false },
    debt: { push: push && s.push_debt !== false },
    netWorth: { push: push && s.push_net_worth !== false },
    // Forecast (v13): likely short before payday (on by default), monthly payment found (off).
    short: { push: push && s.push_short !== false },
    recurringFound: { push: push && s.push_recurring_found === true },
    recap: {
      email: emailReady && s.recaps !== false,
      push: push && s.recaps !== false,
    },
  };
}

/**
 * Recaps due on `today` (local): the cycle that just ended, on the new cycle's first 3 days (a
 * missed hourly run catches up), and the year before, on 1–3 January. Each is claimed once.
 * @param {any} settings @param {string} today YYYY-MM-DD @returns {string[]} recap keys
 */
export function recapsDue(settings, today) {
  const keys = [];
  const start = cycleOf(settings, today).startStr;
  if (today <= addDays(start, 2)) keys.push(`cycle-${cycleOf(settings, addDays(start, -1)).startStr}`);
  if (today.slice(5) <= "01-03") keys.push(`year-${Number(today.slice(0, 4)) - 1}`);
  return keys;
}

/**
 * Lock-screen text (and email subject and body) for a finished recap. Opens its page.
 * @param {{ key: string, label: string, saved: number, savingsRate: number | null, noSpendDays: number }} r
 * @param {string} [currency]
 */
export const recapPush = (r, currency = "INR") => ({
  title: `Your ${r.label} recap is ready`,
  body: `You saved ${money(r.saved, currency)}${r.savingsRate != null ? ` (${r.savingsRate}% of income)` : ""} and had ${r.noSpendDays} no-spend ${r.noSpendDays === 1 ? "day" : "days"}.`,
  url: `/recap/${r.key}`,
  tag: `recap:${r.key}`,
});

/** Category alerts go out once a day, from this local hour (the day's spending mostly logged). */
export const ALERT_HOUR = 18;

/**
 * Lock-screen text for a category running above its usual pace (v10). Opens Reports; the tag
 * makes a newer alert for the same category replace the older one.
 * @param {{ categoryId: string, name: string, spent: number, usual: number, pct: number }} a
 * @param {number} day day of the cycle @param {string} [currency]
 */
export const categoryPush = (a, day, currency = "INR") => ({
  title: `${a.name} is ${a.pct}% above your usual pace`,
  body: `${money(a.spent, currency)} so far this cycle, against a usual ${money(a.usual, currency)} by day ${day}.`,
  url: "/reports",
  tag: `category:${a.categoryId}`,
});

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
/** 'Mar 2027' from a date or a 'YYYY-MM' month. */
const monthYear = (/** @type {string} */ d) => `${MON[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
/** 'March' from a date or a 'YYYY-MM' month. */
const monthName = (/** @type {string} */ d) => MONTH[Number(d.slice(5, 7)) - 1];

// v12 nudges: lock-screen copy and taps from the design handoff (Push States 3l).

/**
 * Spending ahead of an even pace through the flexible budget. Opens Budgets.
 * @param {{ over: number, daysLeft: number, safe: number }} p @param {string} [currency]
 */
export const pacePush = (p, currency = "INR") => ({
  title: "You're spending ahead of pace",
  body: `${money(p.over, currency)} more than planned by today, with ${p.daysLeft} days to payday. ${money(p.safe, currency)} is safe to spend.`,
  url: "/dashboard?view=budgets",
  tag: "pace",
});

/**
 * Might run short before payday (v13 handoff, Push States 3m). Opens Until payday.
 * @param {{ cycleStart: string, date: string, shortBy: number, gapPerDay: number }} x @param {string} [currency]
 */
export const shortPush = (x, currency = "INR") => ({
  title: "You might run short before payday",
  body: `About ${money(x.shortBy, currency)} short around ${dayMonth(x.date)} at this pace. ${x.gapPerDay ? `${money(x.gapPerDay, currency)} a day less gets you there.` : "Check what’s still due before payday."}`,
  url: "/dashboard?scroll=run",
  tag: `short-${x.cycleStart}`,
});

/**
 * A payment that looks monthly but isn't a recurring item yet (v13 handoff, Push States 3m). Opens
 * its card on Home; the two buttons open it with that action ready to confirm (sw.js).
 * @param {{ key: string, name: string, amount: number, dayOfMonth: number, dates: string[] }} c @param {string} [currency]
 */
export const recurringFoundPush = (c, currency = "INR") => ({
  title: `${c.name} looks like a monthly payment`,
  body: `${money(c.amount, currency)} around the ${ordinal(c.dayOfMonth)}, ${COUNT[c.dates.length] ?? c.dates.length} months running. Make it recurring?`,
  url: `/dashboard?scroll=ins&mp=${encodeURIComponent(c.key)}`,
  tag: `found-${c.key}`,
  actions: [
    { action: "make", title: "Make recurring" },
    { action: "not", title: "Not recurring" },
  ],
});

const COUNT = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/** "9th", "1st", "22nd". @param {number} n */
const ordinal = (n) =>
  `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/**
 * A recurring bill charged more than last time. Opens that rule in Bills & recurring.
 * @param {{ itemId: string, name: string, was: number, now: number, date: string }} x @param {string} [currency]
 */
export const priceUpPush = (x, currency = "INR") => ({
  title: `${x.name} went up by ${money(x.now - x.was, currency)}`,
  body: `It's ${money(x.now, currency)} a month now, from ${dayMonth(x.date)}. Check it in Bills & recurring.`,
  url: `/dashboard?view=bills&rule=${x.itemId}`,
  tag: `price:${x.itemId}`,
});

/**
 * A loan milestone: half paid, 3 EMIs left or paid off. Opens the loan. `today` dates the month
 * a paid-off EMI is back in safe to spend.
 * @param {{ debtId: string, name: string, key: string, left: number, emi: number, endDate: string | null, debtFree: string | null }} m
 * @param {string} today @param {string} [currency]
 */
export function debtPush(m, today, currency = "INR") {
  const title =
    m.key === "done"
      ? `${m.name} is paid off`
      : m.key === "three"
        ? `${m.name} has 3 EMIs left`
        : `${m.name} is half paid`;
  const body =
    m.key === "done"
      ? `That's ${money(m.emi, currency)} a month back in safe to spend from ${monthName(addDays(`${today.slice(0, 7)}-01`, 31))}.`
      : m.key === "three"
        ? m.endDate
          ? `Last EMI ${dayMonth(m.endDate)} ${m.endDate.slice(0, 4)}.`
          : `${money(m.left, currency)} to go.`
        : `${money(m.left, currency)} to go.${m.debtFree ? ` Debt-free by ${monthYear(m.debtFree)} with your plan.` : ""}`;
  return { title, body, url: `/debts?loan=${m.debtId}`, tag: `debt:${m.debtId}` };
}

/**
 * Last month's net worth against the last tracked month before it. Opens Net worth.
 * @param {{ month: string, now: number, from: string, change: number }} c @param {string} [currency]
 */
export const netWorthPush = (c, currency = "INR") => ({
  title: `${monthName(c.month)} net worth: ${money(c.now, currency)}`,
  body: `${c.change >= 0 ? "Up" : "Down"} ${money(Math.abs(c.change), currency)} from ${monthName(c.from)}. Tap for the breakdown.`,
  url: "/net-worth",
  tag: "net-worth",
});

/**
 * Lock-screen text for a bill reminder (design handoff v3, Push). Tapping opens Log expense filled
 * in for that bill; Android also shows a "Record it" action. The tag makes a newer reminder for the
 * same bill and month replace the older one.
 * @param {{ ref: string, name: string, amount: number }} bill from billsDueOn
 * @param {number} days how far ahead @param {string} due YYYY-MM-DD @param {string} [currency]
 */
export function billPush(bill, days, due, currency = "INR") {
  const [kind, id] = bill.ref.split(":");
  const when =
    days === 1
      ? "tomorrow"
      : days === 3
        ? "in 3 days"
        : `on ${Number(due.slice(8))} ${MON[Number(due.slice(5, 7)) - 1]}`;
  return {
    title: `${bill.name} is due ${when}`,
    body: `${money(bill.amount, currency)} · Tap to record it once it’s paid.`,
    url: kind === "item" ? `/dashboard?record=${id}` : `/dashboard?pay=${id}`,
    tag: `bill-${id}-${due.slice(0, 7)}`,
    actions: [{ action: "record", title: "Record it" }],
  };
}

/**
 * Card bill reminders due today (handoff v4, Push States): one per card in use with reminders on,
 * Three days before, on the due date, and on an optional local day of the month while a statement
 * is unpaid. If the custom day overlaps, send the automatic reminder.
 * @param {import("../_shared/budget/cards.mjs").Card[]} cards
 * @param {import("../_shared/budget/cards.mjs").Entry[]} entries card spend and payments, in today's base
 * @param {string} today 'YYYY-MM-DD' (user's local date)
 * @returns {Array<{ ref: string, cardId: string, name: string, amount: number, due: string, days: number, custom?: true }>}
 */
export function cardReminders(cards, entries, today) {
  return cards
    .filter((c) => !c.archived_at && c.reminders !== false)
    .flatMap((card) => {
      const s = cardStatus(card, entries, today);
      if (s.statement <= 0) return [];
      const automatic = s.daysToDue === DUE_SOON_DAYS || s.daysToDue === 0;
      const day = card.reminder_day;
      if (!automatic && (!day || lastOn(today, day) !== today)) return [];
      return [
        {
          ref: automatic ? `card:${s.id}:${s.dueDate}:${s.daysToDue}` : `card:${s.id}:monthly:${today.slice(0, 7)}`,
          cardId: s.id,
          name: s.name,
          amount: s.statement,
          due: s.dueDate,
          days: s.daysToDue,
          ...(automatic ? {} : { custom: /** @type {const} */ (true) }),
        },
      ];
    });
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Lock-screen text for a card bill reminder (handoff v4, Push States). Tapping opens the "Card
 * bill paid" sheet filled in for that card; Android also shows "Mark paid", which does the same.
 * The tag makes the on-the-day reminder replace the 3-day one.
 * @param {{ cardId: string, name: string, amount: number, due: string, days: number, custom?: true }} r from cardReminders
 * @param {string} [currency]
 */
export const cardPush = (r, currency = "INR") => ({
  title: r.custom ? "Card bill reminder" : `Card bill due ${r.days === 0 ? "today" : `in ${r.days} days`}`,
  body: r.custom
    ? `${money(r.amount, currency)} left to pay on ${r.name}.`
    : `${money(r.amount, currency)} on ${r.name} is due ${
        r.days === 0 ? "today" : `${WEEKDAY[new Date(`${r.due}T00:00:00Z`).getUTCDay()]}, ${dayMonth(r.due)}`
      }. Mark it paid once it’s done.`,
  url: `/dashboard?modal=payCard&card=${r.cardId}`,
  tag: `card-${r.cardId}-${r.due}`,
  actions: [{ action: "paid", title: "Mark paid" }],
});

/**
 * Recent entries plus trip expenses from further back (a trip's earlier bookings, for its hold),
 * each once. @template {{ id: string }} T @param {T[]} recent @param {T[]} tripEntries @returns {T[]}
 */
export function withTripEntries(recent, tripEntries) {
  const has = new Set(recent.map((t) => t.id));
  return [...recent, ...tripEntries.filter((t) => !has.has(t.id))];
}

/** The cycle `today` ('YYYY-MM-DD') falls in. @param {any} settings @param {string} today */
export function cycleOf(settings, today) {
  const [y, m, d] = today.split("-").map(Number);
  return cycleFor(new Date(y, m - 1, d, 12), paySchedule(settings));
}

/**
 * This cycle's safe to spend for the weekly summary, the same way the Dashboard works it out:
 * with what changed in the cycle before since its payday (`earlierAtPayday`: that cycle's
 * cycle_rollovers.entries, or null).
 * @param {{ settings: any, categories: any[], transactions: any[], recurringItems: any[], today: string,
 *   earlierAtPayday?: any[] | null, trips?: any[], cards?: any[], cycleLimits?: any[] }} input trips: as in buildCycleModel
 * @returns {{ safe: number, cycleEnd: string, cycleStart: string, flexSpent: number, paceDiff: number, daysRemaining: number }}
 */
export function safeNow(input) {
  const { model, period } = modelNow(input);
  return {
    safe: model.safe,
    cycleEnd: period.endStr,
    cycleStart: period.startStr,
    // For the spending pace nudge (nudges.mjs overallPace).
    flexSpent: model.flexSpent,
    paceDiff: model.paceDiff,
    daysRemaining: period.daysRemaining,
  };
}

/** Likely short (v13 handoff): daily check at 7:00 pm, at least 3 days before payday. */
export const SHORT_HOUR = 19;
export const SHORT_MIN_DAYS_LEFT = 3;

/**
 * Whether the user might run short before payday: the Dashboard's Until payday projection with
 * what forecast.mjs learned, where the most likely line goes below ₹0 before payday. Needs three
 * regularly logged cycles and at least three days left before payday.
 * shortBy: how far below ₹0 payday lands; gapPerDay: how much less a day gets there.
 * @param {Parameters<typeof safeNow>[0]} input
 * @returns {{ cycleStart: string, date: string, payday: string, shortBy: number, gapPerDay: number } | null}
 */
export function likelyShort(input) {
  const { model, period } = modelNow(input);
  if (period.daysRemaining < SHORT_MIN_DAYS_LEFT) return null;
  const { settings, categories, transactions, recurringItems, today } = input;
  const learned = learnForecast({ entries: transactions, settings, categories, today });
  if (learned.cycles.length < MIN_CYCLES) return null;
  const p = projectUntilPayday({ model, period, today, transactions, recurringItems, learned });
  if (p.shortDay == null) return null;
  return {
    cycleStart: period.startStr,
    date: addDaysStr(period.startStr, p.shortDay - 1),
    payday: addDaysStr(period.endStr, 1),
    shortBy: Math.max(0, Math.round(-p.finalValue)),
    gapPerDay: p.gapPerDay,
  };
}

/**
 * This cycle's model, worked out as on the Dashboard (see safeNow).
 * @param {{ settings: any, categories: any[], transactions: any[], recurringItems: any[], today: string,
 *   earlierAtPayday?: any[] | null, trips?: any[], cards?: any[], cycleLimits?: any[] }} input cycleLimits: one-cycle limits (v13)
 */
function modelNow({
  settings,
  categories,
  transactions,
  recurringItems,
  today,
  earlierAtPayday = null,
  trips = [],
  cards = [],
  cycleLimits = [],
}) {
  const period = cycleOf(settings, today);
  const change = lastCycleChange({
    settings,
    categories,
    recurringItems,
    period: cycleBefore(period, settings),
    transactions,
    atPayday: earlierAtPayday,
    trips,
  });
  const model = buildCycleModel({
    settings,
    categories,
    transactions,
    recurringItems,
    period,
    today,
    lastCycleChange: change,
    cardDebtCarry: cardDebtCarry({ cards, transactions, period, settings, atPayday: earlierAtPayday }),
    trips,
    cycleLimits,
  });
  return { model, period };
}

/** "30 Nov" from 'YYYY-MM-DD'. @param {string} date */
const dayMonth = (date) => `${Number(date.slice(8))} ${MON[Number(date.slice(5, 7)) - 1]}`;

/**
 * Lock-screen text for the weekly summary (design handoff v3, Push).
 * @param {number} spent last week's spending @param {number} safe safe to spend now
 * @param {string} cycleEnd 'YYYY-MM-DD' @param {string} [currency]
 */
export const weeklyPush = (spent, safe, cycleEnd, currency = "INR") => ({
  title: `Your week: ${money(spent, currency)} spent`,
  body: `${safe > 0 ? `${money(safe, currency)} is safe to spend` : "Nothing is left to spend"} until ${dayMonth(cycleEnd)}. Savings are already set aside.`,
  url: "/dashboard?view=reports",
  tag: "weekly",
});

/** Whole months from a to b ('YYYY-MM-DD', b ≥ a), counting a month once its day comes round. */
const monthsSince = (/** @type {string} */ a, /** @type {string} */ b) => {
  const [y1, m1, d1] = a.split("-").map(Number),
    [y2, m2, d2] = b.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
};

/**
 * Late recurring-share reminders (v8 D7, handoff §7): a share still open LATE_DAYS (7) after it was
 * added, then once a month until it's paid. `ref` names the share and which month of lateness, so
 * each goes out once (notification_log, kind "bill").
 * @param {any[]} entries the user's expenses and payments @param {string} today 'YYYY-MM-DD' (local)
 * @returns {Array<{ ref: string, item: import("../_shared/budget/people.mjs").Item }>} oldest first
 */
export const lateReminders = (entries, today) =>
  peopleLate(peopleItems(entries), today).map((item) => ({
    ref: `late:${item.id}:${monthsSince(addDays(item.date, LATE_DAYS), today)}`,
    item,
  }));

/**
 * Claims reminders (one notification_log row each), then sends them, so a second run (or a retry)
 * can't send the same reminder again. `send` calls `went()` after each message that went out. If
 * it throws before anything went out, the claims are given back and the next run tries again; once
 * something went out they stay, so nothing is sent twice.
 * @param {any} db service client
 * @param {Array<{ user_id: string, kind: string, ref: string }>} rows
 * @param {(went: () => void, claimed: typeof rows) => Promise<unknown>} send
 * @returns {Promise<boolean>} false when every row was already claimed (nothing sent)
 */
export async function claimThenSend(db, rows, send) {
  const claimed = [];
  for (const row of rows)
    if ((await db.from("notification_log").insert(row).select()).error === null) claimed.push(row);
  if (!claimed.length) return false;
  let sentAny = false;
  try {
    await send(() => (sentAny = true), claimed);
  } catch (e) {
    if (!sentAny) for (const row of claimed) await db.from("notification_log").delete().match(row);
    throw e;
  }
  return true;
}

/**
 * Lock-screen text for late shares: the title is the People tile's late line for the oldest one
 * ("Rohan hasn’t paid for Electricity · Oct · 1 more late"). Tapping opens that person on People.
 * @param {import("../_shared/budget/people.mjs").Item[]} late oldest first, at least one
 * @param {string} [currency]
 */
export function latePush(late, currency = "INR") {
  const i = late[0];
  const when = MON[Number(i.date.slice(5, 7)) - 1];
  const more = late.length > 1 ? ` · ${late.length - 1} more late` : "";
  return {
    title:
      (i.kind === "owed"
        ? `${i.name} hasn’t paid for ${label(i)} · ${when}`
        : `You haven’t paid ${i.name} for ${label(i)} · ${when}`) + more,
    body: `${money(i.left, currency)} still open. Tap to settle up.`,
    url: `/people?p=${encodeURIComponent(i.name)}`,
    tag: "people-late",
  };
}
