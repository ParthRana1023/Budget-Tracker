// Recaps (v10): the story of a finished pay cycle or calendar year. Amounts in minor units of
// the base currency; the caller passes entries already in today's base (Reports' rule).
// Shared with the send-notifications job (scripts/sync-shared.mjs).

import { addDaysStr, effectiveDate } from "./cycle.mjs";
import { cycleFor, parseLocalDate, paySchedule } from "./periods.mjs";
import { categoryParts, counted } from "./split.mjs";
import { flexAmount } from "./weekSpend.mjs";
import { noSpendStreaks, weekStartOf } from "./streaks.mjs";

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

/**
 * @typedef {{ key: string, kind: "cycle" | "year", start: string, end: string, label: string,
 *   previous: { start: string, end: string } }} RecapPeriod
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
      previous: { start: `${n - 1}-01-01`, end: `${n - 1}-12-31` },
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
    label: `${MON_L[Number(p.startStr.slice(5, 7)) - 1]} ${p.startStr.slice(0, 4)}`,
    previous: { start: before.startStr, end: before.endStr },
  };
}

/**
 * Finished recaps, newest first: the last `count` pay cycles, then every calendar year since the
 * first entry. A period counts once it has ended and has entries.
 * @param {{ transactions: any[], settings: any, today: string, count?: number }} input
 * @returns {RecapPeriod[]}
 */
export function recapList({ transactions, settings, today, count = 12 }) {
  const dates = transactions.map(effectiveDate).sort();
  if (!dates.length) return [];
  const first = dates[0];
  const has = (start, end) => dates.some((d) => d >= start && d <= end);
  const out = [];
  const schedule = paySchedule(settings);
  let ref = addDaysStr(cycleFor(parseLocalDate(today), schedule).startStr, -1);
  for (let n = 0; n < count && ref >= first; n++) {
    const p = cycleFor(parseLocalDate(ref), schedule);
    if (has(p.startStr, p.endStr)) out.push(/** @type {RecapPeriod} */ (recapPeriod(`cycle-${p.startStr}`, settings)));
    ref = addDaysStr(p.startStr, -1);
  }
  for (let y = Number(today.slice(0, 4)) - 1; y >= Number(first.slice(0, 4)); y--) {
    if (has(`${y}-01-01`, `${y}-12-31`)) out.push(/** @type {RecapPeriod} */ (recapPeriod(`year-${y}`, settings)));
  }
  return out;
}

/** Income, savings and spending between two dates (inclusive), by counts_from ?? date. */
function totals(transactions, byId, start, end) {
  const t = { income: 0, saved: 0, spent: 0, byCat: new Map(), entries: /** @type {any[]} */ ([]) };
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
 * The recap for a period from recapPeriod. A period not over yet counts up to yesterday.
 * - saved, savingsRate (% of income, null with no income), vsPrevious (saved minus the period
 *   before's, null when that period has no entries)
 * - bestWeek: the full week (settings.week_start) inside the period with the least flexible spending
 * - topCategoryChange: the flexible category whose spending moved most against the period before
 * - closestGoal: the unfinished goal nearest its target at the period's end
 * - noSpendDays, bestStreak: days with no flexible spending (as Safe to spend), inside the period
 * - biggestDay: the day with the most flexible spending; topPayee: where the most went
 * - tripsTaken: trips that started in the period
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
  const end = period.end < today ? period.end : addDaysStr(today, -1);
  const now = totals(transactions, byId, period.start, end);
  const before = totals(transactions, byId, period.previous.start, period.previous.end);

  // Flexible spending per day, by the entry's real date (as the week chart and calendar).
  const daily = new Map();
  for (const t of transactions) {
    if (t.date < period.start || t.date > end) continue;
    const f = flexAmount(t, byId);
    if (f > 0) daily.set(t.date, (daily.get(t.date) ?? 0) + f);
  }
  let biggestDay = null;
  for (const [date, spent] of daily) if (!biggestDay || spent > biggestDay.spent) biggestDay = { date, spent };

  let bestWeek = null;
  for (let w = weekStartOf(period.start, settings?.week_start ?? 1); addDaysStr(w, 6) <= end; w = addDaysStr(w, 7)) {
    if (w < period.start) continue;
    let spent = 0;
    for (let k = 0; k < 7; k++) spent += daily.get(addDaysStr(w, k)) ?? 0;
    if (!bestWeek || spent < bestWeek.spent) bestWeek = { start: w, spent };
  }

  let topCategoryChange = null;
  for (const [id, b] of before.byCat) {
    const a = now.byCat.get(id) ?? 0;
    if (!b || id === "none") continue;
    if (!topCategoryChange || Math.abs(a - b) > Math.abs(topCategoryChange.amount - topCategoryChange.previous))
      topCategoryChange = {
        categoryId: id,
        name: byId.get(id)?.name ?? "Other",
        amount: a,
        previous: b,
        deltaPct: Math.round(((a - b) / b) * 100),
      };
  }

  // A goal with sub-goals takes its target from them, so the sub-goals are counted instead.
  let closestGoal = null;
  for (const g of goals) {
    if (goals.some((s) => s.parent_id === g.id) || !(Number(g.target_amount) > 0)) continue;
    const pct = Math.floor((savedBy(g, contributions, end) / Number(g.target_amount)) * 100);
    if (pct < 100 && (!closestGoal || pct > closestGoal.pct)) closestGoal = { name: g.name, pct };
  }

  const nsDays = noSpendStreaks({
    transactions,
    categories,
    today: addDaysStr(end, 1),
    cycleStart: period.start,
    weekStart: period.start,
  }).days.filter((d) => d >= period.start && d <= end);
  let bestStreak = 0;
  for (let i = 0, run = 0; i < nsDays.length; i++) {
    run = i > 0 && addDaysStr(nsDays[i - 1], 1) === nsDays[i] ? run + 1 : 1;
    if (run > bestStreak) bestStreak = run;
  }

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

  return {
    ...period,
    partial: period.end >= today,
    income: now.income,
    spent: now.spent,
    saved: now.saved,
    savingsRate: now.income > 0 ? Math.round((now.saved / now.income) * 100) : null,
    vsPrevious: before.entries.length ? now.saved - before.saved : null,
    bestWeek,
    topCategoryChange,
    closestGoal,
    noSpendDays: nsDays.length,
    bestStreak,
    biggestDay,
    topPayee,
    tripsTaken: trips.filter((t) => t.start_date >= period.start && t.start_date <= end).length,
  };
}
