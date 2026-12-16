// Forecasting (v13): one "usual" for every place that compares against past spending, learned from
// the user's own finished cycles. Spending counts as in safe to spend: your share, by category part
// (categoryParts), trips and goal-reserve spending left out. Used by the Until payday projection,
// What if, category alerts, Reports and the hourly notification job (synced to
// server/supabase/functions/_shared/budget). Amounts are integer minor units, dates 'YYYY-MM-DD'.

import { addDaysStr } from "./cycle.mjs";
import { cycleFor, paySchedule, parseLocalDate } from "./periods.mjs";
import { categoryParts } from "./split.mjs";
import { toMinor } from "./money.mjs";

/** Finished cycles looked at. */
export const FULL_CYCLES = 6;
/** Finished cycles needed before the profile, calibration and range band are learned. */
export const MIN_CYCLES = 3;
/** Days in a row with nothing logged that make a cycle patchy (left out of "usual"). */
export const PATCHY_GAP = 7;
/** Window for the big-buy line. */
const BIG_DAYS = 180;
/** Expense parts needed in that window before anything counts as a big buy. */
const BIG_MIN_ITEMS = 20;

const periodOf = (/** @type {any} */ settings, /** @type {string} */ date) =>
  cycleFor(parseLocalDate(date), paySchedule(settings));
const daysBetween = (/** @type {string} */ a, /** @type {string} */ b) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** @param {any} t */
const isRecurringEntry = (t) => !!t.external_id?.startsWith("recurring:");
/** An expense that counts at all: not trip spending, not paid from a goal's reserve. @param {any} t */
const counts = (t) => t.type === "expense" && !t.trip_id && !t.from_reserve;

/**
 * The everyday flexible parts of an entry: flexible (or uncategorised) parts of an expense that
 * counts and isn't a recorded recurring payment. What the daily pace is made of.
 * @param {any} t @param {Map<string, { type: string }>} byId
 */
export function flexParts(t, byId) {
  if (!counts(t) || isRecurringEntry(t)) return [];
  return categoryParts(t).filter((p) => p.amount > 0 && byId.get(p.category_id ?? "")?.type !== "fixed");
}

/**
 * The q-quantile (0–1) of numbers, linear between ranks. NaN for none.
 * @param {number[]} values @param {number} q
 */
export function quantile(values, q) {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (pos - lo);
}

/**
 * The amount above which one everyday flexible part is a big buy: the larger of the user's
 * 90th-percentile part and 3 × their median spending day, over the 180 days before today.
 * Infinity (nothing is big) with fewer than 20 parts to go on.
 * @param {any[]} entries @param {Map<string, { type: string }>} byId @param {string} today
 */
export function bigBuyLine(entries, byId, today) {
  const from = addDaysStr(today, -BIG_DAYS);
  /** @type {number[]} */
  const parts = [];
  /** @type {Map<string, number>} */
  const days = new Map();
  for (const t of entries) {
    if (t.date < from || t.date >= today) continue;
    for (const p of flexParts(t, byId)) {
      parts.push(p.amount);
      days.set(t.date, (days.get(t.date) ?? 0) + p.amount);
    }
  }
  if (parts.length < BIG_MIN_ITEMS) return Infinity;
  return Math.max(quantile(parts, 0.9), 3 * quantile([...days.values()], 0.5));
}

/**
 * @typedef {{
 *   start: string, end: string, days: number, patchy: boolean,
 *   flex: number, big: number, daily: number[],
 *   byCat: Map<string, number>, catDaily: Map<string, number>[],
 * }} Cycle
 *   flex: everyday flexible spending without big buys; big: big buys; daily: flex by cycle day
 *   (index 0 = day 1); byCat: everything that counts, by category (fixed and recurring included);
 *   catDaily: byCat by cycle day.
 */

/**
 * Up to `n` finished cycles before today's, oldest first, each started on or after the first
 * logged expense. Patchy cycles (7+ days in a row with no entry of any kind) are skipped while
 * there are others; when every cycle is patchy they are used as they are.
 * @param {{ entries: any[], settings: any, categories: Array<{ id: string, type: string }>, today: string, n?: number }} input
 * @returns {{ cycles: Cycle[], bigLine: number }}
 */
export function fullCycles({ entries, settings, categories, today, n = FULL_CYCLES }) {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const bigLine = bigBuyLine(entries, byId, today);
  const first = entries.reduce((m, t) => (t.type === "expense" && t.date < m ? t.date : m), "9999-12-31");
  /** @type {Map<string, any[]>} */
  const byDate = new Map();
  for (const t of entries) {
    const list = byDate.get(t.date);
    if (list) list.push(t);
    else byDate.set(t.date, [t]);
  }

  /** @type {Cycle[]} */
  const clean = [];
  /** @type {Cycle[]} */
  const patchy = [];
  let p = periodOf(settings, addDaysStr(periodOf(settings, today).startStr, -1));
  for (let k = 0; k < n * 2 && clean.length < n && p.startStr >= first; k++) {
    const days = daysBetween(p.startStr, p.endStr) + 1;
    /** @type {Cycle} */
    const cy = {
      start: p.startStr,
      end: p.endStr,
      days,
      patchy: false,
      flex: 0,
      big: 0,
      daily: Array(days).fill(0),
      byCat: new Map(),
      catDaily: Array.from({ length: days }, () => new Map()),
    };
    let gap = 0;
    for (let i = 0; i < days; i++) {
      const list = byDate.get(addDaysStr(p.startStr, i)) ?? [];
      gap = list.length ? 0 : gap + 1;
      if (gap >= PATCHY_GAP) cy.patchy = true;
      for (const t of list) {
        if (!counts(t)) continue;
        for (const part of categoryParts(t)) {
          if (!part.category_id || !part.amount) continue;
          cy.byCat.set(part.category_id, (cy.byCat.get(part.category_id) ?? 0) + part.amount);
          cy.catDaily[i].set(part.category_id, (cy.catDaily[i].get(part.category_id) ?? 0) + part.amount);
        }
        for (const part of flexParts(t, byId)) {
          if (part.amount > bigLine) cy.big += part.amount;
          else {
            cy.flex += part.amount;
            cy.daily[i] += part.amount;
          }
        }
      }
    }
    (cy.patchy ? patchy : clean).push(cy);
    p = periodOf(settings, addDaysStr(p.startStr, -1));
  }
  const cycles = (clean.length ? clean : patchy.slice(0, n)).reverse();
  return { cycles, bigLine };
}

/** @type {WeakMap<any[], Map<string, { settings: any, cycles: Cycle[] }>>} */
const cycleCache = new WeakMap();

/**
 * fullCycles' cycles for by-category use (no categories needed), remembered per entries array,
 * settings and day, so asking for many categories in a row scans the entries once.
 * @param {any[]} entries @param {any} settings @param {string} today
 */
export function cachedCycles(entries, settings, today) {
  let byDay = cycleCache.get(entries);
  if (!byDay) cycleCache.set(entries, (byDay = new Map()));
  const hit = byDay.get(today);
  if (hit && hit.settings === settings) return hit.cycles;
  const { cycles } = fullCycles({ entries, settings, categories: [], today });
  byDay.set(today, { settings, cycles });
  return cycles;
}

/**
 * The usual of values given oldest first: a recency-weighted mean (weights 1…n, newest highest);
 * with 5 or more, the highest and the lowest are dropped first so one odd cycle can't move it.
 * Null for none.
 * @param {number[]} values
 */
export function usual(values) {
  if (!values.length) return null;
  let v = values.map((x, i) => ({ x, w: i + 1 }));
  if (v.length >= 5) {
    const s = [...v].sort((a, b) => a.x - b.x);
    v = v.filter((o) => o !== s[0] && o !== s[s.length - 1]);
  }
  const w = v.reduce((a, o) => a + o.w, 0);
  return Math.round(v.reduce((a, o) => a + o.x * o.w, 0) / w);
}

/** Usual everyday flexible spending a cycle (big buys left out). @param {Cycle[]} cycles */
export const usualFlex = (cycles) => usual(cycles.map((c) => c.flex));

/** Usual everyday flexible spending a day (big buys left out). @param {Cycle[]} cycles */
export const usualDaily = (cycles) => usual(cycles.map((c) => c.flex / c.days));

/** Average big buys a cycle; null with no cycles. @param {Cycle[]} cycles */
export const bigBuysPerCycle = (cycles) =>
  cycles.length ? Math.round(cycles.reduce((s, c) => s + c.big, 0) / cycles.length) : null;

/**
 * Usual spending in one category a cycle, or by cycle day `upToDay` (that cycle's last day when it
 * was shorter). Null with no cycles.
 * @param {Cycle[]} cycles @param {string} categoryId @param {number} [upToDay]
 */
export function usualInCategory(cycles, categoryId, upToDay) {
  return usual(
    cycles.map((c) =>
      upToDay == null
        ? (c.byCat.get(categoryId) ?? 0)
        : c.catDaily.slice(0, upToDay).reduce((s, m) => s + (m.get(categoryId) ?? 0), 0),
    ),
  );
}

/** Blend weights tried by calibration: days of history the usual counts as (Infinity = usual only). */
export const BLEND_KS = [0, 3, 7, 14, Infinity];
/** The weight used before there is enough history to calibrate. */
export const DEFAULT_K = 7;
const CHECK_DAYS = [7, 14, 21];

/**
 * Daily burn from this cycle's pace and the usual: early in a cycle it leans on the usual, later on
 * this cycle. `k` is how many days the usual counts as. Pace alone when there's no usual.
 * @param {number} paceNow @param {number | null} usualDay @param {number} day @param {number} k
 */
export function blendBurn(paceNow, usualDay, day, k) {
  if (usualDay == null) return paceNow;
  if (k === Infinity) return usualDay;
  return day + k > 0 ? (day * paceNow + k * usualDay) / (day + k) : usualDay;
}

/**
 * Self-calibration: replays each finished cycle at days 7, 14 and 21, predicts how it ended with each
 * blend weight (the usual taken from the other cycles), and keeps the weight with the lowest mean
 * absolute error. `accuracyPct` is that error as a percentage of the cycle's flex spending. `band`
 * holds the 25th and 75th percentiles of actual ÷ predicted spending for the rest of the cycle, the
 * range the future line can be scaled by. Needs 3 finished cycles; before that, the default weight
 * and no accuracy or band.
 * @param {Cycle[]} cycles
 * @returns {{ k: number, accuracyPct: number | null, band: { low: number, high: number } | null }}
 */
export function calibrate(cycles) {
  if (cycles.length < MIN_CYCLES) return { k: DEFAULT_K, accuracyPct: null, band: null };
  const errs = BLEND_KS.map(() => /** @type {number[]} */ ([]));
  const ratios = BLEND_KS.map(() => /** @type {number[]} */ ([]));
  cycles.forEach((c, i) => {
    const uDay = usualDaily(cycles.filter((_, j) => j !== i));
    for (const d of CHECK_DAYS) {
      if (d >= c.days) continue;
      const so = c.daily.slice(0, d).reduce((a, b) => a + b, 0);
      const rest = c.daily.slice(d).reduce((a, b) => a + b, 0);
      BLEND_KS.forEach((k, ki) => {
        const pred = blendBurn(so / d, uDay, d, k) * (c.days - d);
        if (so + rest > 0) errs[ki].push(Math.abs(so + pred - (so + rest)) / (so + rest));
        if (pred > 0) ratios[ki].push(rest / pred);
      });
    }
  });
  const mean = (/** @type {number[]} */ v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : Infinity);
  let best = BLEND_KS.indexOf(DEFAULT_K);
  BLEND_KS.forEach((_, ki) => {
    if (mean(errs[ki]) < mean(errs[best])) best = ki;
  });
  const r = ratios[best];
  return {
    k: BLEND_KS[best],
    accuracyPct: errs[best].length ? Math.round(mean(errs[best]) * 100) : null,
    band: r.length >= MIN_CYCLES ? { low: quantile(r, 0.25), high: quantile(r, 0.75) } : null,
  };
}

/** Which third of an N-day cycle day k (1-based) falls in: 0, 1 or 2. */
export const thirdOf = (/** @type {number} */ k, /** @type {number} */ N) => Math.min(2, Math.floor(((k - 1) * 3) / N));

/**
 * How the user's flex spending spreads over a cycle: each third's share × 3 (1 = even). A payday
 * splurge shows as a first third above 1. Null under 3 finished cycles or with no spending.
 * @param {Cycle[]} cycles
 * @returns {[number, number, number] | null}
 */
export function cycleProfile(cycles) {
  if (cycles.length < MIN_CYCLES) return null;
  const s = [0, 0, 0];
  for (const c of cycles) c.daily.forEach((v, i) => (s[thirdOf(i + 1, c.days)] += v));
  const total = s[0] + s[1] + s[2];
  return total > 0 ? /** @type {[number, number, number]} */ (s.map((x) => (x / total) * 3)) : null;
}

/**
 * Everything the projection learns from the user's own history, in one pass.
 * @param {{ entries: any[], settings: any, categories: Array<{ id: string, type: string }>, today: string }} input
 */
export function learnForecast(input) {
  const { cycles, bigLine } = fullCycles(input);
  return {
    cycles,
    bigLine,
    usualDaily: usualDaily(cycles),
    usualFlex: usualFlex(cycles),
    bigBuysPerCycle: bigBuysPerCycle(cycles),
    profile: cycleProfile(cycles),
    ...calibrate(cycles),
  };
}

/** Round up to the next 250 whole units (₹250), in minor units. */
const roundLimit = (/** @type {number} */ minor) => Math.ceil(minor / toMinor(250)) * toMinor(250);
/** Cycles a suggestion looks back over. */
const SUGGEST_CYCLES = 6;
/** Share of past cycles a suggested limit should hold in: the user's own 70th percentile. */
export const LIMIT_PCTILE = 0.7;
/** A cut is suggested to the higher of the user's best cycle and 85% of usual. */
const CUT_TO = 0.85;
/** Smallest monthly change worth suggesting. */
const MIN_CHANGE = toMinor(250);

/**
 * @typedef {{
 *   categoryId: string, name: string, kind: "limit" | "cut",
 *   tag: "Raise" | "Lower" | "Set a limit" | "Cut",
 *   from: number, to: number, average: number, high: number, best: number,
 *   overCount: number, cycles: number, holds: number, rising: boolean, score: number,
 * }} Suggestion
 *   average: the usual (forecast.mjs usual); holds: cycles at or under `to`; score: rupee change a
 *   month × the share of cycles that held, the order they're shown in.
 */

/**
 * Limit and cut suggestions from up to 6 finished cycles, best first.
 * - Raise / Lower / Set a limit: to the user's own 70th percentile ("under this 7 cycles in 10").
 * - Cut: a category rising 3 cycles in a row, to the higher of its best cycle and 85% of usual, so
 *   it's never below what the user has actually managed.
 * Keys in `hidden` ('limit:<id>' / 'cut:<id>', from hiddenKeys) are left out.
 * @param {Array<{ id: string, name: string, monthly_limit: number | string }>} flexCategories
 * @param {Array<{ byCat: Map<string, number> }>} cycles finished cycles, oldest first
 * @param {Set<string>} [hidden]
 * @returns {Suggestion[]}
 */
export function rankSuggestions(flexCategories, cycles, hidden = new Set()) {
  const last = cycles.slice(-SUGGEST_CYCLES);
  if (!last.length) return [];
  /** @type {Suggestion[]} */
  const out = [];
  for (const c of flexCategories) {
    const v = last.map((cy) => cy.byCat.get(c.id) ?? 0);
    const lim = Number(c.monthly_limit) || 0;
    const average = /** @type {number} */ (usual(v));
    const best = Math.min(...v);
    const rising = v.length >= 3 && v[v.length - 3] < v[v.length - 2] && v[v.length - 2] < v[v.length - 1];
    const base = {
      categoryId: c.id,
      name: c.name,
      from: lim,
      average,
      high: Math.max(...v),
      best,
      overCount: v.filter((x) => lim && x > lim).length,
      cycles: v.length,
      rising,
    };
    /** @param {"limit" | "cut"} kind @param {Suggestion["tag"]} tag @param {number} to */
    const add = (kind, tag, to) => {
      if (hidden.has(`${kind}:${c.id}`)) return;
      const holds = v.filter((x) => x <= to).length;
      const change = Math.abs(to - (lim || average));
      if (change < MIN_CHANGE && tag !== "Set a limit") return;
      out.push({ ...base, kind, tag, to, holds, score: change * (holds / v.length) });
    };
    const target = roundLimit(quantile(v, LIMIT_PCTILE));
    if (rising && average > 0) {
      const to = roundLimit(Math.max(best, average * CUT_TO));
      if (to < (lim || average)) add("cut", "Cut", to);
    }
    if (out.some((s) => s.categoryId === c.id)) continue;
    if (lim && target > lim * 1.05) add("limit", "Raise", target);
    else if (lim && target < lim * 0.9 && target < lim) add("limit", "Lower", target);
    else if (!lim && target > 0) add("limit", "Set a limit", target);
  }
  return out.sort((a, b) => b.score - a.score);
}

/** How long a dismissal hides its card: limits and cuts 3 cycles, seasons ~a year, recurring for good. */
const SEASON_HIDE_DAYS = 300;

/**
 * Keys ('<kind>:<ref>') of dismissals still in force on `today`. Limit and cut dismissals last 3
 * cycles (from the start of the cycle 3 before today's), season ones 300 days, recurring ones for good.
 * @param {Array<{ kind: string, ref: string, dismissed_on: string }>} dismissals
 * @param {any} settings @param {string} today
 */
export function hiddenKeys(dismissals, settings, today) {
  let p = periodOf(settings, today);
  for (let i = 0; i < 3; i++) p = periodOf(settings, addDaysStr(p.startStr, -1));
  const seasonFrom = addDaysStr(today, -SEASON_HIDE_DAYS);
  return new Set(
    dismissals
      .filter((d) =>
        d.kind === "recurring"
          ? true
          : d.kind === "season"
            ? d.dismissed_on >= seasonFrom
            : d.dismissed_on >= p.startStr,
      )
      .map((d) => `${d.kind}:${d.ref}`),
  );
}

const MONTH_WORDS =
  /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)\b/g;

/**
 * A note reduced to what stays the same each month: lower case, no digits, punctuation or month
 * names ("November rent" and "Dec rent" are both "rent"). Empty when nothing is left.
 * @param {string | null | undefined} note
 */
export const noteKey = (note) =>
  (note ?? "")
    .toLowerCase()
    .replace(/[0-9]/g, " ")
    .replace(MONTH_WORDS, " ")
    .replace(/[^\p{L} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Recurring detection: times seen, gap between them in days, how far the amount may move. */
export const RECUR_MIN = 3;
const RECUR_GAP = [25, 35];
const RECUR_SLACK = 0.1;
/** The last one must be this recent for the payment to still be going. */
const RECUR_RECENT_DAYS = 40;
const near = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) <= b * RECUR_SLACK;

/**
 * @typedef {{ key: string, name: string, amount: number, dayOfMonth: number, categoryId: string | null,
 *   dates: string[] }} RecurringCandidate
 */

/**
 * Payments that look monthly but aren't recurring items: the same note (or, with no note, the same
 * category), an amount within 10%, 3 or more times, 25–35 days apart, the last within 40 days.
 * Already-recurring payments are left out: recorded recurring entries, and anything matching an
 * active item by name, or by category and amount. `hidden` keys are 'recurring:<key>'.
 * @param {any[]} entries
 * @param {Array<{ name: string, type: string, active: boolean, category_id?: string | null, amount: number | string }>} recurringItems
 * @param {string} today @param {Set<string>} [hidden]
 * @returns {RecurringCandidate[]}
 */
export function detectRecurring(entries, recurringItems, today, hidden = new Set()) {
  const from = addDaysStr(today, -400);
  /** @type {Map<string, any[]>} */
  const groups = new Map();
  for (const t of entries) {
    if (!counts(t) || isRecurringEntry(t) || t.date < from || t.date > today) continue;
    const key = noteKey(t.note) || (t.category_id ? `category:${t.category_id}` : "");
    if (!key) continue;
    const list = groups.get(key);
    if (list) list.push(t);
    else groups.set(key, [t]);
  }
  const items = recurringItems.filter((r) => r.type === "expense" && r.active);
  /** @type {RecurringCandidate[]} */
  const out = [];
  for (const [key, list] of groups) {
    if (list.length < RECUR_MIN || hidden.has(`recurring:${key}`)) continue;
    list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const last = list[list.length - 1];
    if (daysBetween(last.date, today) > RECUR_RECENT_DAYS) continue;
    // Walk back from the latest: each step one earlier payment 25–35 days before, at a similar amount.
    const chain = [last];
    for (let i = list.length - 2; i >= 0; i--) {
      const gap = daysBetween(list[i].date, chain[chain.length - 1].date);
      if (gap < RECUR_GAP[0]) continue;
      if (gap > RECUR_GAP[1]) break;
      if (near(Number(list[i].amount), Number(last.amount))) chain.push(list[i]);
      else break;
    }
    if (chain.length < RECUR_MIN) continue;
    const amount = Math.round(
      quantile(
        chain.map((t) => Number(t.amount)),
        0.5,
      ),
    );
    const categoryId = last.category_id ?? null;
    const known = items.some(
      (r) => noteKey(r.name) === key || (categoryId && r.category_id === categoryId && near(Number(r.amount), amount)),
    );
    if (known) continue;
    out.push({
      key,
      name: (last.note ?? "").trim() || key,
      amount,
      dayOfMonth: Number(last.date.slice(8)),
      categoryId,
      dates: chain.map((t) => t.date).reverse(),
    });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

/** Seasonality: months of history needed, and how far above usual last year's month must have been. */
const SEASON_HISTORY_DAYS = 365;
const SEASON_PCT = 25;
const SEASON_MIN = toMinor(2000);

/**
 * Heads-ups for the coming cycle from the same time last year: per category (fixed ones left out),
 * last year's spending in the cycle a year before the next one against that category's usual
 * then; flagged when 25% and ₹2,000 or more above. Needs 12 months logged. `hidden` keys are
 * 'season:<category id>:<YYYY-MM of the next cycle>'.
 * @param {{ entries: any[], settings: any, categories: Array<{ id: string, name: string, type: string, is_active?: boolean }>,
 *   today: string, hidden?: Set<string> }} input
 * @returns {Array<{ categoryId: string, name: string, month: string, lastYear: number, usual: number, extra: number, ref: string }>}
 */
export function seasonNotes({ entries, settings, categories, today, hidden = new Set() }) {
  const first = entries.reduce((m, t) => (t.type === "expense" && t.date < m ? t.date : m), "9999-12-31");
  if (first > addDaysStr(today, -SEASON_HISTORY_DAYS)) return [];
  const next = periodOf(settings, addDaysStr(periodOf(settings, today).endStr, 1));
  const [y, m, d] = next.startStr.split("-");
  const then = periodOf(settings, `${Number(y) - 1}-${m}-${d > "28" ? "28" : d}`);
  if (then.startStr < first) return [];
  const { cycles } = fullCycles({ entries, settings, categories, today: then.startStr });
  if (cycles.length < MIN_CYCLES) return [];
  /** @type {Map<string, number>} */
  const spent = new Map();
  for (const t of entries) {
    if (!counts(t) || t.date < then.startStr || t.date > then.endStr) continue;
    for (const p of categoryParts(t))
      if (p.category_id && p.amount) spent.set(p.category_id, (spent.get(p.category_id) ?? 0) + p.amount);
  }
  const month = next.startStr.slice(0, 7);
  const out = [];
  for (const c of categories) {
    if (c.type === "fixed" || c.is_active === false) continue;
    const ref = `${c.id}:${month}`;
    if (hidden.has(`season:${ref}`)) continue;
    const lastYear = spent.get(c.id) ?? 0;
    const was = usualInCategory(cycles, c.id) ?? 0;
    const extra = lastYear - was;
    if (extra >= SEASON_MIN && lastYear * 100 >= was * (100 + SEASON_PCT))
      out.push({ categoryId: c.id, name: c.name, month, lastYear, usual: was, extra, ref });
  }
  return out.sort((a, b) => b.extra - a.extra);
}
