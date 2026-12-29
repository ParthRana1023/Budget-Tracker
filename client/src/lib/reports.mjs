// Reports numbers (design handoff, Reports), built from real transactions, one entry per
// pay-day cycle (same as calendar months when salary lands on the 1st). Amounts in paise.

import { cycleFor, parseLocalDate, toLocalDateString } from "./periods.mjs";
import { addDaysStr, cycleDayOf, cycleKey, effectiveDate } from "./cycle.mjs";
import { categoryParts, counted } from "./split.mjs";
import { planFor, saveFirstAmount } from "./plan.mjs";
import { flexParts, fullCycles, FULL_CYCLES, MIN_CYCLES, quantile, rankSuggestions, usual } from "./forecast.mjs";
import { cardsSummary } from "./cards.mjs";
import { cardSpendAllocation } from "./debtBreakdown.mjs";
import { schedule } from "./debts.mjs";
import { bankMoves } from "./investments.mjs";
import { netWorthOn } from "./netWorth.mjs";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MON_L = [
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
const amt = (t) => Number(t.amount);
const isExtraSavings = (t) => t.source === "windfall" || t.source === "rollover" || t.source === "interest";
export const isNewSavings = (t) =>
  t.type === "savings_transfer" && t.source !== "held_savings" && t.source !== "investment_closed";

/** Only the funded part of the plan that isn't already represented by regular transfers. */
const unloggedSetAside = (settings, start, income, saved) =>
  Math.max(0, Math.min(saveFirstAmount(planFor(settings, start)), income) - saved);

/** Calendar reports recognize a payday cycle's set-aside in the month that cycle closed. */
function calendarSetAside(transactions, schedule, settings, today) {
  const cycles = new Map();
  for (const entry of transactions) {
    if (entry.type !== "income" && (!isNewSavings(entry) || isExtraSavings(entry))) continue;
    const period = cycleFor(parseLocalDate(effectiveDate(entry)), schedule);
    if (period.endStr >= today) continue;
    const totals = cycles.get(period.startStr) ?? { end: period.endStr, income: 0, saved: 0 };
    if (entry.type === "income") totals.income += amt(entry);
    else totals.saved += amt(entry);
    cycles.set(period.startStr, totals);
  }
  const byMonth = new Map();
  for (const [start, { end, income, saved }] of cycles) {
    const month = end.slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0) + unloggedSetAside(settings, start, income, saved));
  }
  return byMonth;
}

/**
 * How Reports groups history: by pay-day cycle, or by calendar month (to match bank
 * statements).
 * @typedef {"cycle" | "month"} Grouping
 */

/** Calendar months are pay-day cycles with pay day 1 and no changes. */
const CALENDAR_MONTHS = [{ payDay: 1 }];

/**
 * The schedule Reports periods follow for a grouping.
 * @param {import("./periods.mjs").PayDayEntry[]} schedule @param {Grouping} [grouping]
 */
export const reportSchedule = (schedule, grouping = "cycle") => (grouping === "month" ? CALENDAR_MONTHS : schedule);

/**
 * The last `count` periods (pay-day cycles or calendar months), oldest first. Without a count,
 * start in the period of the earliest transaction. The last period
 * is the current (partial) period. In cycle mode an entry counts in the cycle of
 * counts_from ?? date (early income); in month mode by its real date, as on a bank statement.
 * Trip expenses always count in `trip` and `spent` (the cycle's total, v7 decision B); in flex,
 * fixed, daily and byCat (averages, categories, forecast) only with includeTrips (Reports' switch).
 * @param {{ transactions: any[], categories: any[], schedule: import("./periods.mjs").PayDayEntry[], settings?: Parameters<typeof planFor>[0], today: string, count?: number, grouping?: Grouping, includeTrips?: boolean }} input
 */
export function cycleHistory({
  transactions,
  categories,
  schedule,
  settings,
  today,
  count,
  grouping = "cycle",
  includeTrips = false,
}) {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const placeOn = grouping === "month" ? (t) => t.date : effectiveDate;
  const periodSchedule = reportSchedule(schedule, grouping);
  const monthlySetAside =
    grouping === "month" && settings ? calendarSetAside(transactions, schedule, settings, today) : null;
  // Walk back one period at a time, so cycles keep their real dates across pay-day changes.
  const periods = [];
  const earliest =
    count === undefined
      ? transactions.reduce((first, t) => {
          const date = placeOn(t);
          return date < first ? date : first;
        }, today)
      : today;
  for (let ref = today; count === undefined ? ref >= earliest : periods.length < count;) {
    const [y, m, d] = ref.split("-").map(Number);
    const p = cycleFor(new Date(y, m - 1, d, 12), periodSchedule);
    periods.unshift(p);
    ref = addDaysStr(p.startStr, -1);
  }
  const out = [];
  for (const [i, period] of periods.entries()) {
    const [sy, sm] = period.startStr.split("-").map(Number);
    const cy = {
      key: period.startStr,
      label: MON[sm - 1],
      labelLong: MON_L[sm - 1],
      year: sy,
      period,
      partial: i === periods.length - 1,
      income: 0,
      fixed: 0,
      flex: 0,
      /** Trip expenses (your share); in flex, fixed, daily and byCat too only with includeTrips. */
      trip: 0,
      tripFixed: 0,
      /** Everything spent in the period: fixed + flex + trips. */
      spent: 0,
      saved: 0,
      extraSaved: 0,
      setAside: 0,
      totalSaved: 0,
      byCat: new Map(),
      daily: Array(period.totalDays).fill(0),
      entries: [],
      rate: /** @type {number | null} */ (null),
    };
    for (const t of transactions) {
      if (placeOn(t) < period.startStr || placeOn(t) > period.endStr) continue;
      cy.entries.push(t);
      if (t.type === "income") cy.income += amt(t);
      else if (isNewSavings(t)) {
        if (isExtraSavings(t)) cy.extraSaved += amt(t);
        else cy.saved += amt(t);
      } else if (t.type === "expense" && !t.from_reserve) {
        for (const p of categoryParts(t)) {
          const c = byId.get(p.category_id);
          if (t.trip_id) {
            cy.trip += p.amount;
            if (c?.type === "fixed") cy.tripFixed += p.amount;
          }
          if (t.trip_id && !includeTrips) continue;
          if (c?.type === "fixed") cy.fixed += p.amount;
          else {
            cy.flex += p.amount;
            cy.daily[cycleDayOf(placeOn(t), period) - 1] += p.amount;
            const key = c?.id ?? "none";
            cy.byCat.set(key, (cy.byCat.get(key) ?? 0) + p.amount);
          }
        }
      }
    }
    cy.spent = cy.fixed + cy.flex + (includeTrips ? 0 : cy.trip);
    cy.setAside = monthlySetAside
      ? (monthlySetAside.get(period.startStr.slice(0, 7)) ?? 0)
      : cy.partial
        ? 0
        : unloggedSetAside(settings, period.startStr, cy.income, cy.saved);
    cy.totalSaved = cy.saved + cy.extraSaved + cy.setAside;
    cy.rate = cy.income > 0 ? (cy.totalSaved / cy.income) * 100 : null;
    out.push(cy);
  }
  return out;
}

/** Reconciled subtotals for the selected Reports range, with trips in their own spending line. */
export function overviewTotals(/** @type {ReturnType<typeof cycleHistory>} */ cycles, includeTrips = false) {
  const sum = (/** @type {(cycle: ReturnType<typeof cycleHistory>[number]) => number} */ value) =>
    cycles.reduce((total, cycle) => total + value(cycle), 0);
  const entries = cycles.flatMap((cycle) => cycle.entries);
  const entryTotal = (/** @type {(entry: any) => boolean} */ matches) =>
    entries.reduce((total, entry) => total + (matches(entry) ? amt(entry) : 0), 0);
  const income = sum((cycle) => cycle.income);
  const salary = entryTotal((entry) => entry.type === "income" && entry.income_type === "salary");
  const tripSpending = includeTrips ? sum((cycle) => cycle.trip) : 0;
  const fixedTripSpending = includeTrips ? sum((cycle) => cycle.tripFixed) : 0;
  const fixed = sum((cycle) => cycle.fixed) - fixedTripSpending;
  const flexible = sum((cycle) => cycle.flex) - (tripSpending - fixedTripSpending);
  const saved = sum((cycle) => cycle.totalSaved);
  const setAside = sum((cycle) => cycle.setAside);
  const savedRollover = entryTotal((entry) => isNewSavings(entry) && entry.source === "rollover");
  return {
    income,
    salary,
    otherIncome: income - salary,
    spent: fixed + flexible + tripSpending,
    fixed,
    flexible,
    tripSpending,
    saved,
    setAside,
    savedRollover,
    otherSaved: saved - setAside - savedRollover,
    cardPayments: entryTotal((entry) => entry.type === "card_payment"),
  };
}

/** Flexible spend up to and including cycle day `day`. */
export const flexByDay = (cy, day) => cy.daily.slice(0, day).reduce((a, b) => a + b, 0);

/**
 * Recorded flows for each period, and the outstanding debt balance at its end (or today).
 * @param {ReturnType<typeof cycleHistory>} cycles
 * @param {{ transactions: any[], categories: Array<{ id: string, type: string }>,
 * investments: Parameters<typeof bankMoves>[0],
 * cards: Array<import("./cards.mjs").Card & { created_at?: string }>,
 * debts: import("./debts.mjs").Debt[], payments: Array<{ transaction_id?: string | null }>, today: string }} input
 */
export function monthOverMonth(cycles, { transactions, categories, investments, cards, debts, payments, today }) {
  const fixed = new Set(categories.filter((c) => c.type === "fixed").map((c) => c.id));
  const loanItems = new Set(debts.map((debt) => debt.recurring_item_id).filter(Boolean));
  const loanEntries = new Set(payments.map((payment) => payment.transaction_id).filter(Boolean));
  const unpaidCardSpending = cardSpendAllocation(transactions);
  return cycles.map((cycle) => {
    const cutoff = cycle.partial ? today : cycle.period.endStr;
    const invested = Math.max(0, -bankMoves(investments, cycle.period.startStr, cutoff));
    const savings = Math.max(0, cycle.totalSaved - invested);
    let bills = 0;
    let spent = 0;
    const cardSpending = new Map();
    for (const entry of cycle.entries) {
      if (entry.type !== "expense" || entry.from_reserve || entry.date > cutoff) continue;
      const itemId = entry.external_id?.startsWith("recurring:") ? entry.external_id.split(":")[1] : null;
      if (entry.debt_id || loanEntries.has(entry.id) || loanItems.has(itemId)) continue;
      let entrySpent = 0;
      for (const { category_id, amount } of categoryParts(entry)) {
        if (!entry.trip_id && fixed.has(category_id)) bills += amount;
        else entrySpent += amount;
      }
      spent += entrySpent;
      if (entry.payment_method === "credit_card" && entry.card_id) cardSpending.set(entry, entrySpent);
    }
    const periodCards = cards.map((card) => ({
      ...card,
      opening_balance:
        card.created_at && toLocalDateString(new Date(card.created_at)) > cutoff ? 0 : card.opening_balance,
      archived_at:
        card.archived_at && toLocalDateString(new Date(card.archived_at)) <= cutoff ? card.archived_at : null,
    }));
    const debt = netWorthOn(
      { settings: null, entries: transactions, cards: periodCards, debts, payments },
      cutoff,
    ).liabilitiesTotal;
    const unpaidSpent = Math.min(spent, unpaidCardSpending(periodCards, cutoff, cardSpending));
    return {
      cycle,
      savings,
      invested,
      bills,
      debt,
      spent,
      unpaidSpent,
      otherSpent: spent - unpaidSpent,
      income: cycle.income,
    };
  });
}

/** Use the chosen number of prior periods, skipping months before tracking began. */
/** @template {{ entries: any[] }} T @param {T[]} history @param {number} range */
export function comparisonPeriods(history, range) {
  const first = history.findIndex((cycle) => cycle.entries.length > 0);
  return first < 0 ? [] : history.slice(Math.max(first, history.length - 1 - range), -1);
}

/** Biggest payees this cycle, compared with each prior cycle through the same day. */
export function topPayees(current, previous, limit = 5, includeTrips = false, grouping = "cycle") {
  const group = (cy) => {
    const g = new Map();
    const cutoff = addDaysStr(cy.period.startStr, Math.min(current.period.daysElapsed, cy.period.totalDays) - 1);
    for (const t of cy.entries) {
      if (t.type !== "expense" || t.from_reserve || (t.trip_id && !includeTrips) || counted(t) <= 0) continue;
      if ((grouping === "month" ? t.date : effectiveDate(t)) > cutoff) continue;
      const name = (t.payee || (t.note ?? "").split(/[,·]| - | at | from /i)[0] || "Other").trim().replace(/\s+/g, " ");
      const key = name.toLowerCase();
      const row = g.get(key) ?? { name, amount: 0, count: 0, entries: [] };
      row.amount += counted(t);
      row.count++;
      row.entries.push(t);
      g.set(key, row);
    }
    return g;
  };
  const now = group(current);
  const before = previous.map(group);
  return [...now.entries()]
    .map(([key, r]) => ({
      ...r,
      previous: before.length ? before.reduce((sum, g) => sum + (g.get(key)?.amount ?? 0), 0) / before.length : null,
    }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, limit);
}

/** Average flexible spend per weekday (Mon..Sun) over the given cycles, up to `today`. */
export function weekdayAverages(cycles, today) {
  const sum = Array(7).fill(0),
    cnt = Array(7).fill(0);
  for (const cy of cycles) {
    for (let k = 1; k <= cy.period.totalDays; k++) {
      const date = addDaysStr(cy.period.startStr, k - 1);
      if (date > today) break;
      const [y, m, d] = date.split("-").map(Number);
      const wd = (new Date(y, m - 1, d).getDay() + 6) % 7; // Monday = 0
      sum[wd] += cy.daily[k - 1];
      cnt[wd]++;
    }
  }
  return sum.map((s, i) => (cnt[i] ? s / cnt[i] : 0));
}

/**
 * Low, moderate, or high spend relative to the daily budget or the largest value in this chart.
 * @param {number} amount @param {{ highest: number, dailyBudget?: number }} scale
 */
export function spendingTier(amount, { highest, dailyBudget = 0 }) {
  if (!(amount > 0)) return null;
  const lowCap = dailyBudget > 0 ? dailyBudget * 0.8 : highest / 3;
  const moderateCap = dailyBudget > 0 ? dailyBudget : (highest * 2) / 3;
  return amount < lowCap ? 0 : amount <= moderateCap ? 1 : 2;
}

/**
 * Suggested limits and cuts (design handoff, Plan ahead; v13 ranking): forecast.mjs rankSuggestions
 * best first. `hidden` = dismissals in force (forecast.mjs hiddenKeys).
 * @param {any[]} flexCategories @param {any[]} fullCycles @param {Map<string, number>} [hidden]
 */
export const suggestLimits = (flexCategories, fullCycles, hidden) =>
  rankSuggestions(flexCategories, fullCycles, hidden);

/**
 * Pay seen in the most recent three finished cycles with salary entries. Other income such as
 * reimbursements and gifts cannot establish next cycle's pay.
 * @param {any[]} transactions
 * @param {{ startStr: string, endStr: string }[]} periods
 */
export function recentSalary(transactions, periods) {
  const salary = transactions.filter((t) => t.type === "income" && t.income_type === "salary");
  const pay = periods
    .map((period) =>
      salary.reduce((total, t) => {
        const date = effectiveDate(t);
        return date >= period.startStr && date <= period.endStr ? total + amt(t) : total;
      }, 0),
    )
    .filter((amount) => amount > 0)
    .slice(-3);
  return pay.length ? Math.round(quantile(pay, 0.5)) : 0;
}

/** Spending evidence for next cycle, using Until Payday's cycle coverage and big-buy rules. */
export function planAheadHistory({
  transactions,
  settings,
  categories,
  recurringItems,
  today,
  next,
  range = FULL_CYCLES,
  since = "",
}) {
  const { cycles, bigLine } = fullCycles({ entries: transactions, settings, categories, today, n: range });
  const usable = cycles.filter((cycle) => !cycle.patchy && cycle.start >= since);
  if (usable.length < (range === 1 ? 1 : MIN_CYCLES)) return { cycles: [], typical: null, observed: new Set() };

  const byId = new Map(categories.map((category) => [category.id, category]));
  const samples = usable.map((cycle) => ({ ...cycle, everyday: new Map(), large: new Map() }));
  for (const entry of transactions) {
    if (entry.date > today) continue;
    const day = effectiveDate(entry);
    const sample = samples.find((cycle) => day >= cycle.start && day <= cycle.end);
    if (!sample) continue;
    for (const part of flexParts(entry, byId)) {
      const group = part.amount > bigLine ? sample.large : sample.everyday;
      group.set(part.category_id, (group.get(part.category_id) ?? 0) + part.amount);
    }
  }

  const largeFrequency = new Map();
  for (const sample of samples) {
    for (const id of sample.large.keys()) largeFrequency.set(id, (largeFrequency.get(id) ?? 0) + 1);
  }
  const recurring = new Map();
  for (const item of recurringItems) {
    if (item.type !== "expense" || !item.active || !item.category_id || item.skip_month === cycleKey(next)) continue;
    recurring.set(item.category_id, (recurring.get(item.category_id) ?? 0) + Number(item.amount));
  }

  const observedCycles = new Map();
  const comparable = samples.map(({ days, everyday, large }) => {
    const byCat = new Map([...everyday].map(([id, amount]) => [id, Math.round((amount * next.totalDays) / days)]));
    for (const [id, amount] of large) {
      if (largeFrequency.get(id) >= Math.ceil(samples.length / 2)) {
        byCat.set(id, (byCat.get(id) ?? 0) + amount);
      }
    }
    for (const id of byCat.keys()) observedCycles.set(id, (observedCycles.get(id) ?? 0) + 1);
    const spend = [...byCat.values()].reduce((total, amount) => total + amount, 0);
    for (const [id, amount] of recurring) byCat.set(id, (byCat.get(id) ?? 0) + amount);
    return { byCat, spend };
  });
  const observed = new Set(
    [...observedCycles]
      .filter(([, count]) => samples.length >= MIN_CYCLES && count >= Math.ceil(samples.length / 2))
      .map(([id]) => id),
  );
  return { cycles: comparable, typical: usual(comparable.map((cycle) => cycle.spend)), observed };
}

/** Prioritize meaningful changes and keep increases within the room left after typical spending. */
export function suggestPlanLimits(categories, history, hidden, available) {
  let room = Math.max(0, available - (history.typical ?? 0));
  const observedCategories = categories.filter((category) => history.observed.has(category.id));
  return suggestLimits(observedCategories, history.cycles, hidden).filter((suggestion) => {
    if (suggestion.tag === "Cut" && suggestion.rise && suggestion.rise[1] < suggestion.rise[0] * 1.15) return false;
    if (suggestion.tag !== "Raise") return true;
    const increase = suggestion.to - suggestion.from;
    if (suggestion.overCount < Math.ceil(suggestion.cycles / 2) || increase > room) return false;
    room -= increase;
    return true;
  });
}

/**
 * Next cycle's forecast: pay less savings, bills, recurring payments and debt commitments.
 * @param {{ settings: any, fixed: any[], recurringItems: any[], flex: any[], fullCycles: any[], lastIncome: number,
 *   next?: { startStr: string, endStr: string }, today?: string, cards?: import("./cards.mjs").Card[],
 *   transactions?: import("./cards.mjs").Entry[], debts?: import("./debts.mjs").Debt[],
 *   payments?: import("./debts.mjs").Payment[], typicalSpending?: number | null }} input
 */
export function forecastNext({
  settings,
  fixed,
  recurringItems,
  flex,
  fullCycles,
  lastIncome,
  next,
  today = "",
  cards = [],
  transactions = [],
  debts = [],
  payments = [],
  typicalSpending,
}) {
  const income = Number(settings?.take_home_pay ?? 0) || lastIncome;
  const savings = saveFirstAmount({ ...settings, take_home_pay: income });
  const fixedIds = new Set(fixed.map((c) => c.id));
  const loanItems = new Set(debts.map((debt) => debt.recurring_item_id).filter(Boolean));
  const loansByCategory = new Map();
  const debtRows = cardsSummary(
    cards,
    transactions.filter((t) => t.date <= today),
    today,
  )
    .cards.filter((card) => card.owed > 0)
    .map((card) => ({ name: card.name, note: "Unpaid card balance at today’s date", amount: card.owed }));
  if (next) {
    const recorded = payments.filter((p) => p.date <= today);
    for (const loan of debts) {
      const amount = schedule(loan, recorded)
        .filter(
          (row) =>
            !row.logged &&
            row.date >= next.startStr &&
            row.date <= next.endStr &&
            (!loan.closed_on || row.date < loan.closed_on),
        )
        .reduce((total, row) => total + row.emi, 0);
      if (!amount) continue;
      debtRows.push({ name: loan.name, note: "Scheduled loan payments", amount });
      const item = recurringItems.find((r) => r.id === loan.recurring_item_id);
      if (item?.category_id && fixedIds.has(item.category_id)) {
        loansByCategory.set(item.category_id, (loansByCategory.get(item.category_id) ?? 0) + amount);
      }
    }
  }
  const skippedFixed = new Set(
    next
      ? recurringItems
          .filter((r) => r.active && r.type === "expense" && r.skip_month === cycleKey(next) && !loanItems.has(r.id))
          .map((r) => r.category_id)
      : [],
  );
  const plannedRecurring = recurringItems.filter(
    (r) => r.active && r.type === "expense" && !loanItems.has(r.id) && (!next || r.skip_month !== cycleKey(next)),
  );
  const recurringFixed = new Map();
  for (const r of plannedRecurring) {
    if (fixedIds.has(r.category_id)) {
      recurringFixed.set(r.category_id, (recurringFixed.get(r.category_id) ?? 0) + Number(r.amount));
    }
  }
  const fixedBills = fixed.map((c) => ({
    ...c,
    amount: Math.max(
      recurringFixed.get(c.id) ?? 0,
      skippedFixed.has(c.id) ? 0 : Number(c.monthly_limit) - (loansByCategory.get(c.id) ?? 0),
    ),
  }));
  const fixedTotal = fixedBills.reduce((s, c) => s + c.amount, 0);
  const subs = plannedRecurring.filter((r) => !fixedIds.has(r.category_id));
  const subsTotal = subs.reduce((s, r) => s + Number(r.amount), 0);
  const debtTotal = debtRows.reduce((s, r) => s + r.amount, 0);
  const left = income - savings - fixedTotal - subsTotal - debtTotal;
  const typical =
    typicalSpending === undefined ? (usual(fullCycles.slice(-6).map((cy) => cy.flex)) ?? 0) : typicalSpending;
  const plan = flex.reduce((s, c) => s + Number(c.monthly_limit), 0);
  return {
    income,
    savings,
    fixedBills,
    fixedTotal,
    subs,
    subsTotal,
    debtRows,
    debtTotal,
    left,
    typical,
    plan,
    gap: typical === null ? null : left - typical,
  };
}
