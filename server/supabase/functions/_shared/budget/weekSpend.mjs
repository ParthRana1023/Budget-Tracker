// Safe to spend tile (handoff v9 §3): "This week vs your usual week" and the "Log again" chips.
// Amounts are integer minor units, dates 'YYYY-MM-DD' (local).

import { addDaysStr } from "./cycle.mjs";
import { parseLocalDate } from "./periods.mjs";
import { categoryParts } from "./split.mjs";

const LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HISTORY_WEEKS = 8;
const CHIP_DAYS = 60;
const MAX_CHIPS = 5;
const isRecurringEntry = (/** @type {{ external_id?: string | null }} */ t) =>
  !!t.external_id?.startsWith("recurring:");
/** 0 = Monday … 6 = Sunday. */
const dayIndex = (/** @type {string} */ d) => (parseLocalDate(d).getDay() + 6) % 7;

/**
 * The flexible spending an entry counts for (your share, flexible parts only, uncategorised
 * included); 0 for anything that isn't an everyday expense (income, card bill payments, spending
 * from a goal's reserve, trip spending).
 * @param {any} t @param {Map<string, { type: string }>} byId categories by id
 */
export function flexAmount(t, byId) {
  if (t.type !== "expense" || t.from_reserve || t.trip_id) return 0;
  return categoryParts(t)
    .filter((p) => byId.get(p.category_id ?? "")?.type !== "fixed")
    .reduce((s, p) => s + p.amount, 0);
}

/**
 * Flexible spending this week (Mon–Sun around today) against the usual for each weekday.
 * Counts what safe to spend counts as flexible: your share of everyday expenses (categoryParts:
 * less what others owe and what a goal paid), only the flexible parts of a split, uncategorised
 * spending included; reserve and trip spending left out.
 * Usual = that weekday's average over the previous 8 weeks, from the first logged expense on;
 * a weekday with no such days falls back to flexible budget ÷ cycle length. Each day lists its top 3
 * expenses this week (top) and the top 3 behind its usual (usualTop), with how many more.
 * @param {{ transactions: Array<any>, categories: Array<{ id: string, name: string, type: string }>,
 *   today: string, flexBudget: number, cycleDays: number }} input
 */
export function weekVsUsual({ transactions, categories, today, flexBudget, cycleDays }) {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const label = (/** @type {any} */ t) => t.note?.trim() || byId.get(t.category_id)?.name || "Expense";

  const monday = addDaysStr(today, -dayIndex(today));
  const from = addDaysStr(monday, -7 * HISTORY_WEEKS);
  const sunday = addDaysStr(monday, 6);
  const expenses = transactions.filter((t) => t.type === "expense");
  const first = expenses.reduce((m, t) => (t.date < m ? t.date : m), "9999-12-31");

  /** @type {Map<string, { total: number, items: Array<{ label: string, amount: number }> }>} */
  const byDay = new Map();
  for (const t of expenses) {
    if (t.date < from || t.date > sunday) continue;
    const amount = flexAmount(t, byId);
    if (!amount) continue;
    const d = byDay.get(t.date) ?? { total: 0, items: [] };
    d.total += amount;
    d.items.push({ label: label(t), amount });
    byDay.set(t.date, d);
  }

  const sum = Array(7).fill(0),
    cnt = Array(7).fill(0);
  /** @type {Array<Array<{ label: string, amount: number }>>} the expenses behind each weekday's usual */
  const behind = LABELS.map(() => []);
  for (let date = from > first ? from : first; date < monday; date = addDaysStr(date, 1)) {
    const i = dayIndex(date);
    sum[i] += byDay.get(date)?.total ?? 0;
    cnt[i]++;
    behind[i].push(...(byDay.get(date)?.items ?? []));
  }
  const byAmount = (/** @type {Array<{ label: string, amount: number }>} */ list) =>
    [...list].sort((a, b) => b.amount - a.amount);
  const fallback = flexBudget / Math.max(1, cycleDays);

  const todayIndex = dayIndex(today);
  const days = LABELS.map((lbl, i) => {
    const date = addDaysStr(monday, i);
    const past = i <= todayIndex;
    const items = past ? byAmount(byDay.get(date)?.items ?? []) : [];
    const usualItems = byAmount(behind[i]);
    const usual = Math.round(cnt[i] ? sum[i] / cnt[i] : fallback);
    const spent = past ? (byDay.get(date)?.total ?? 0) : null;
    // Treat amounts within 5% of the usual as roughly equal, in any currency.
    /** @type {"near" | "below" | "above" | null} */
    const comparison =
      spent === null ? null : Math.abs(spent - usual) <= usual * 0.05 ? "near" : spent < usual ? "below" : "above";
    return {
      date,
      label: lbl,
      usual,
      spent,
      comparison,
      top: items.slice(0, 3),
      more: Math.max(0, items.length - 3),
      usualTop: usualItems.slice(0, 3),
      usualMore: Math.max(0, usualItems.length - 3),
    };
  });
  const thisWeek = days.reduce((s, d) => s + (d.spent ?? 0), 0);
  const usualToDate = days.slice(0, todayIndex + 1).reduce((s, d) => s + d.usual, 0);
  return { days, todayIndex, thisWeek, usualToDate, diff: usualToDate - thisWeek };
}

/** a was logged after b: later date, then later created_at. */
const newer = (/** @type {any} */ a, /** @type {any} */ b) =>
  a.date !== b.date ? a.date > b.date : (a.created_at ?? "") > (b.created_at ?? "");

/**
 * Up to 5 "Log again" chips from the last 60 days: group by payee, note and category,
 * repeats (2+) first by count then recency, then recent one-offs. Skips recurring payments,
 * multi-category splits and goal or reserve spends. Name = note, payee or category; amount = the
 * group's latest.
 * @param {{ transactions: Array<any>, categories: Array<{ id: string, name: string }>, today: string }} input
 * @returns {Array<{ key: string, name: string, note: string, payee: string, category_id: string | null, amount: number, count: number }>}
 */
export function quickLogChips({ transactions, categories, today }) {
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const from = addDaysStr(today, -CHIP_DAYS);
  /** @type {Map<string, { latest: any, count: number }>} */
  const groups = new Map();
  for (const t of transactions) {
    if (t.type !== "expense" || t.date < from || t.date > today) continue;
    if (isRecurringEntry(t) || t.from_goal || t.from_reserve || (t.split?.length ?? 0) > 1) continue;
    const key = JSON.stringify([
      (t.payee ?? "").trim().toLowerCase(),
      (t.note ?? "").trim().toLowerCase(),
      t.category_id ?? null,
    ]);
    const g = groups.get(key);
    if (!g) groups.set(key, { latest: t, count: 1 });
    else {
      g.count++;
      if (newer(t, g.latest)) g.latest = t;
    }
  }
  const all = [...groups.entries()].map(([key, { latest, count }]) => {
    const note = (latest.note ?? "").trim();
    const payee = (latest.payee ?? "").trim();
    return {
      key,
      name: note || payee || names.get(latest.category_id) || "Expense",
      note,
      payee,
      category_id: latest.category_id ?? null,
      amount: Number(latest.amount),
      count,
      latest,
    };
  });
  const recent = (/** @type {any} */ a, /** @type {any} */ b) => (newer(a.latest, b.latest) ? -1 : 1);
  const repeats = all.filter((c) => c.count >= 2).sort((a, b) => b.count - a.count || recent(a, b));
  const oneOffs = all.filter((c) => c.count < 2).sort(recent);
  return [...repeats, ...oneOffs].slice(0, MAX_CHIPS).map(({ latest, ...c }) => c);
}
