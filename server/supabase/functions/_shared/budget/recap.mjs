// Recaps (v10): the story of a pay cycle or calendar year (finished, or so far). Amounts in minor units of
// the base currency; the caller passes entries already in today's base (Reports' rule).
// Shared with the send-notifications job (scripts/sync-shared.mjs).

import { addDaysStr, effectiveDate } from "./cycle.mjs";
import { cycleFor, parseLocalDate, paySchedule } from "./periods.mjs";
import { categoryParts, counted, othersOwe } from "./split.mjs";
import { flexAmount } from "./weekSpend.mjs";
import { noSpendStreaks, streakIn, weekStartOf } from "./streaks.mjs";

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

const diffDays = (/** @type {string} */ a, /** @type {string} */ b) =>
  Math.round((parseLocalDate(b).getTime() - parseLocalDate(a).getTime()) / 864e5);
/** 'October 2026' from a cycle's first day. */
const monthLabel = (/** @type {string} */ d) => `${MON_L[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

/**
 * @typedef {{ key: string, kind: "cycle" | "year", start: string, end: string, label: string,
 *   previous: { start: string, end: string, label: string } }} RecapPeriod
 */

/**
 * A recap's dates from its key: 'cycle-YYYY-MM-DD' (the cycle's first day) or 'year-YYYY'.
 * Null for a key that isn't one.
 * @param {string} key @param {any} settings @returns {RecapPeriod | null}
 */
export function recapPeriod(key, settings) {
  const y = /^year-(\d{4})$/.exec(key);
  if (y) {
    const n = Number(y[1]);
    return {
      key,
      kind: "year",
      start: `${n}-01-01`,
      end: `${n}-12-31`,
      label: String(n),
      previous: { start: `${n - 1}-01-01`, end: `${n - 1}-12-31`, label: String(n - 1) },
    };
  }
  const c = /^cycle-(\d{4}-\d{2}-\d{2})$/.exec(key);
  if (!c || Number.isNaN(parseLocalDate(c[1]).getTime())) return null;
  const schedule = paySchedule(settings);
  const p = cycleFor(parseLocalDate(c[1]), schedule);
  if (p.startStr !== c[1]) return null;
  const before = cycleFor(parseLocalDate(addDaysStr(p.startStr, -1)), schedule);
  return {
    key,
    kind: "cycle",
    start: p.startStr,
    end: p.endStr,
    label: monthLabel(p.startStr),
    previous: { start: before.startStr, end: before.endStr, label: monthLabel(before.startStr) },
  };
}

/**
 * Recaps to list, newest first: the running cycle and year (so far), then the last `count`
 * finished pay cycles, then every finished calendar year. A period shows once it has entries.
 * @param {{ transactions: any[], settings: any, today: string, count?: number }} input
 * @returns {Array<RecapPeriod & { running: boolean, saved: number }>}
 */
export function recapList({ transactions, settings, today, count = 12 }) {
  const dates = transactions.map(effectiveDate).sort();
  if (!dates.length) return [];
  const first = dates[0];
  const has = (/** @type {string} */ start, /** @type {string} */ end) => dates.some((d) => d >= start && d <= end);
  const out = [];
  const add = (/** @type {RecapPeriod | null} */ p, /** @type {boolean} */ running) => {
    if (!p) return;
    const end = running ? today : p.end;
    if (has(p.start, end)) out.push({ ...p, running, saved: totals(transactions, new Map(), p.start, end).saved });
  };
  const schedule = paySchedule(settings);
  const current = cycleFor(parseLocalDate(today), schedule).startStr;
  const year = Number(today.slice(0, 4));
  add(recapPeriod(`cycle-${current}`, settings), true);
  add(recapPeriod(`year-${year}`, settings), true);
  let ref = addDaysStr(current, -1);
  for (let n = 0; n < count && ref >= first; n++) {
    const p = cycleFor(parseLocalDate(ref), schedule);
    add(recapPeriod(`cycle-${p.startStr}`, settings), false);
    ref = addDaysStr(p.startStr, -1);
  }
  for (let y = year - 1; y >= Number(first.slice(0, 4)); y--) add(recapPeriod(`year-${y}`, settings), false);
  return out;
}

/** Income, savings and spending between two dates (inclusive), by counts_from ?? date. */
function totals(transactions, byId, start, end) {
  const t = { income: 0, saved: 0, spent: 0, count: 0, byCat: new Map(), entries: /** @type {any[]} */ ([]) };
  for (const e of transactions) {
    const d = effectiveDate(e);
    if (d < start || d > end) continue;
    t.entries.push(e);
    if (e.type === "income") t.income += amt(e);
    // Earlier savings (or a closed investment) moved to a goal isn't new saving (as Reports).
    else if (e.type === "savings_transfer" && e.source !== "held_savings" && e.source !== "investment_closed")
      t.saved += amt(e);
    else if (e.type === "expense" && !e.from_reserve) {
      t.spent += counted(e);
      if (counted(e) > 0) t.count++;
      if (e.trip_id) continue;
      for (const p of categoryParts(e)) {
        if (byId.get(p.category_id)?.type === "fixed") continue;
        const key = p.category_id ?? "none";
        t.byCat.set(key, (t.byCat.get(key) ?? 0) + p.amount);
      }
    }
  }
  return t;
}

/** A goal's saved amount by `end`: saved before tracking plus its contributions so far. */
const savedBy = (goal, contributions, end) =>
  Number(goal.saved_before ?? 0) +
  contributions.filter((c) => c.goal_id === goal.id && (!c.date || c.date <= end)).reduce((s, c) => s + amt(c), 0);

/**
 * The recap for a period from recapPeriod. A period still running counts up to yesterday, and
 * compares with the same number of days of the periods before ("this point in October").
 * - saved, savingsRate (% of income, null with no income), spent, count (expenses)
 * - vsPrevious: cycles compare what was spent, years what was saved (handoff §5.1 card 2);
 *   diff = this minus the period before; null when that period has no entries
 * - bestWeek: the full week (settings.week_start) inside the period with the least flexible spending
 * - topCategoryChange: the flexible category furthest from its usual: for a cycle the average of up
 *   to 3 earlier cycles since the first expense (as category alerts), for a year the year before
 * - noSpend: days with no flexible spending (as Safe to spend) and the best run with its dates
 * - biggestDay: the day with the most flexible spending and what it mostly went on
 * - topPayee: where the most went; closestGoal: the unfinished goal nearest its target, and what's left
 * - trips: trips that started in the period, your share and their total
 * @param {{ period: RecapPeriod, transactions: any[], categories: any[], settings: any, today: string,
 *   goals?: any[], contributions?: any[], trips?: any[] }} input
 */
export function recap({
  period,
  transactions,
  categories,
  settings,
  today,
  goals = [],
  contributions = [],
  trips = [],
}) {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const partial = period.end >= today;
  const end = partial ? addDaysStr(today, -1) : period.end;
  const days = diffDays(period.start, end) + 1;
  // The same stretch of an earlier period: all of it, or as many days as this one has had.
  const upTo = (/** @type {{ start: string, end: string }} */ p) => {
    const e = addDaysStr(p.start, days - 1);
    return partial && e < p.end ? e : p.end;
  };
  const now = totals(transactions, byId, period.start, end);
  const before = totals(transactions, byId, period.previous.start, upTo(period.previous));

  const vsPrevious = before.entries.length
    ? period.kind === "year"
      ? { field: "saved", diff: now.saved - before.saved, label: period.previous.label, samePoint: partial }
      : { field: "spent", diff: now.spent - before.spent, label: period.previous.label, samePoint: partial }
    : null;

  // Flexible spending per day and category, by the entry's real date (as the week chart and calendar).
  const daily = new Map();
  /** @type {Map<string, Map<string, number>>} */
  const dayCats = new Map();
  /** @type {Map<string, any[]>} */
  const dayEntries = new Map();
  for (const t of transactions) {
    if (t.date < period.start || t.date > end) continue;
    const f = flexAmount(t, byId);
    if (f <= 0) continue;
    daily.set(t.date, (daily.get(t.date) ?? 0) + f);
    dayEntries.set(t.date, [...(dayEntries.get(t.date) ?? []), t]);
    const cats = dayCats.get(t.date) ?? new Map();
    for (const p of categoryParts(t)) {
      if (byId.get(p.category_id)?.type === "fixed") continue;
      const name = byId.get(p.category_id)?.name ?? "Other";
      cats.set(name, (cats.get(name) ?? 0) + p.amount);
    }
    dayCats.set(t.date, cats);
  }
  let biggestDay = null;
  for (const [date, spent] of daily)
    if (!biggestDay || spent > biggestDay.spent) biggestDay = { date, spent, what: "" };
  if (biggestDay) {
    const one = dayEntries.get(biggestDay.date) ?? [];
    const top = [...(dayCats.get(biggestDay.date) ?? new Map())].sort((a, b) => b[1] - a[1]).map(([n]) => n);
    biggestDay.what =
      one.length === 1
        ? one[0].payee || (one[0].note ?? "").trim() || top[0] || "one big spend"
        : `mostly ${top.slice(0, 2).join(" and ").toLowerCase()}`;
  }

  let bestWeek = null;
  for (let w = weekStartOf(period.start, settings?.week_start ?? 1); addDaysStr(w, 6) <= end; w = addDaysStr(w, 7)) {
    if (w < period.start) continue;
    let spent = 0;
    for (let k = 0; k < 7; k++) spent += daily.get(addDaysStr(w, k)) ?? 0;
    if (!bestWeek || spent < bestWeek.spent) bestWeek = { start: w, end: addDaysStr(w, 6), spent };
  }

  // The usual for each flexible category: earlier cycles since the first expense (up to 3), or the year before.
  const firstExpense = transactions
    .filter((t) => t.type === "expense")
    .map((t) => t.date)
    .sort()[0];
  const earlier = [];
  if (period.kind === "year") earlier.push(period.previous);
  else {
    const schedule = paySchedule(settings);
    for (let p = period.previous; earlier.length < 3 && firstExpense && p.start >= firstExpense;) {
      earlier.push(p);
      const b = cycleFor(parseLocalDate(addDaysStr(p.start, -1)), schedule);
      p = { start: b.startStr, end: b.endStr, label: "" };
    }
  }
  const usual = new Map();
  for (const p of earlier)
    for (const [id, v] of totals(transactions, byId, p.start, upTo(p)).byCat)
      usual.set(id, (usual.get(id) ?? 0) + v / earlier.length);
  let topCategoryChange = null;
  for (const [id, u] of usual) {
    const a = now.byCat.get(id) ?? 0;
    if (!(u > 0) || id === "none") continue;
    const diff = a - Math.round(u);
    if (!topCategoryChange || Math.abs(diff) > Math.abs(topCategoryChange.diff))
      topCategoryChange = {
        categoryId: id,
        name: byId.get(id)?.name ?? "Other",
        amount: a,
        usual: Math.round(u),
        diff,
        deltaPct: Math.round((diff / u) * 100),
      };
  }

  // A goal with sub-goals takes its target from them, so the sub-goals are counted instead.
  let closestGoal = null;
  for (const g of goals) {
    if (goals.some((s) => s.parent_id === g.id) || !(Number(g.target_amount) > 0)) continue;
    const saved = savedBy(g, contributions, end);
    const pct = Math.floor((saved / Number(g.target_amount)) * 100);
    if (pct < 100 && (!closestGoal || pct > closestGoal.pct))
      closestGoal = { name: g.name, pct, toGo: Number(g.target_amount) - saved };
  }

  const noSpend = streakIn(
    noSpendStreaks({
      transactions,
      categories,
      today: addDaysStr(end, 1),
      cycleStart: period.start,
      weekStart: period.start,
    }).days,
    period.start,
    end,
  );

  const payees = new Map();
  for (const t of now.entries) {
    if (t.type !== "expense" || t.from_reserve || counted(t) <= 0) continue;
    const name = (t.payee || (t.note ?? "").split(/[,·]| - | at | from /i)[0] || "Other").trim().replace(/\s+/g, " ");
    const row = payees.get(name.toLowerCase()) ?? { name, amount: 0, count: 0 };
    row.amount += counted(t);
    row.count++;
    payees.set(name.toLowerCase(), row);
  }
  const topPayee = [...payees.values()].sort((a, b) => b.amount - a.amount)[0] ?? null;

  const taken = trips.filter((t) => t.start_date >= period.start && t.start_date <= end);
  const tripTx = transactions.filter((t) => t.type === "expense" && taken.some((x) => x.id === t.trip_id));
  const tripSummary = taken.length
    ? {
        count: taken.length,
        name: taken.length === 1 ? taken[0].name : `${taken.length} trips`,
        share: tripTx.reduce((s, t) => s + amt(t) - othersOwe(t), 0),
        total: tripTx.reduce((s, t) => s + amt(t), 0),
      }
    : null;

  return {
    ...period,
    partial,
    daysLeft: partial ? diffDays(today, period.end) + 1 : 0,
    income: now.income,
    spent: now.spent,
    count: now.count,
    saved: now.saved,
    savingsRate: now.income > 0 ? Math.round((now.saved / now.income) * 100) : null,
    vsPrevious,
    bestWeek,
    topCategoryChange,
    closestGoal,
    noSpendDays: noSpend.count,
    bestStreak: noSpend.best,
    bestStreakFrom: noSpend.bestFrom,
    bestStreakTo: noSpend.bestTo,
    biggestDay,
    topPayee,
    trips: tripSummary,
  };
}
