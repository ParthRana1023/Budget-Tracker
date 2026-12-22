// Forecasting (v13): one "usual" for every place that compares against past spending, learned from
// the user's own finished cycles. Spending counts as in safe to spend: your share, by category part
// (categoryParts), trips and goal-reserve spending left out. Used by the Until payday projection,
// What if, category alerts, Reports and the hourly notification job (synced to
// server/supabase/functions/_shared/budget). Amounts are integer minor units, dates 'YYYY-MM-DD'.

import { addDaysStr, effectiveDate } from "./cycle.mjs";
import { cycleFor, paySchedule, parseLocalDate } from "./periods.mjs";
import { categoryParts, counted } from "./split.mjs";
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
  if (!counts(t) || isRecurringEntry(t) || t.debt_id) return [];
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
 *   bigTop: { name: string, amount: number, date: string } | null,
 * }} Cycle
 *   flex: everyday flexible spending without big buys; big: big buys; daily: flex by cycle day
 *   (index 0 = day 1); byCat: everything that counts, by category (fixed and recurring included);
 *   catDaily: byCat by cycle day; bigTop: the cycle's largest big buy (its note, else its category).
 */

/**
 * Up to `n` finished cycles before today's, oldest first, each started on or after the first
 * logged expense. Patchy cycles (7+ days in a row with no entry of any kind) are skipped while
 * there are others; when every cycle is patchy they are used as they are.
 * @param {{ entries: any[], settings: any, categories: Array<{ id: string, type: string }>, today: string, n?: number }} input
 * @returns {{ cycles: Cycle[], bigLine: number }}
 */
export function fullCycles({ entries, settings, categories, today, n = FULL_CYCLES }) {
  const byId = /** @type {Map<string, any>} */ (new Map(categories.map((c) => [c.id, c])));
  const bigLine = bigBuyLine(entries, byId, today);
  let first = "9999-12-31";
  /** @type {Map<string, any[]>} */
  const byDate = new Map();
  for (const t of entries) {
    if (t.date > today) continue;
    const day = effectiveDate(t);
    if (t.type === "expense" && day < first) first = day;
    const list = byDate.get(day);
    if (list) list.push(t);
    else byDate.set(day, [t]);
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
      bigTop: null,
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
          if (part.amount > bigLine) {
            cy.big += part.amount;
            if (!cy.bigTop || part.amount > cy.bigTop.amount)
              cy.bigTop = {
                name: (t.note ?? "").trim() || byId.get(part.category_id ?? "")?.name || "",
                amount: part.amount,
                date: t.date,
              };
          } else {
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
/** The likely range: 8 in 10 replayed checks land between these percentiles. */
export const BAND_LOW = 0.1;
export const BAND_HIGH = 0.9;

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
 * absolute error. `accuracyPct` is that median error as a percentage of the cycle's flex spending
 * ("Forecasts within ±N% for you"). `band` holds the 10th and 90th percentiles of actual ÷ predicted
 * spending for the rest of the cycle: the range 8 in 10 replayed checks landed in, which the future
 * line is scaled by. Needs 3 finished cycles; before that, the default weight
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
  const median = (/** @type {number[]} */ v) => (v.length ? quantile(v, 0.5) : Infinity);
  let best = BLEND_KS.indexOf(DEFAULT_K);
  BLEND_KS.forEach((_, ki) => {
    if (median(errs[ki]) < median(errs[best])) best = ki;
  });
  const r = ratios[best];
  return {
    k: BLEND_KS[best],
    accuracyPct: errs[best].length ? Math.round(median(errs[best]) * 100) : null,
    band: r.length >= MIN_CYCLES ? { low: quantile(r, BAND_LOW), high: quantile(r, BAND_HIGH) } : null,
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
  const reliable = cycles.filter((cycle) => !cycle.patchy);
  return {
    cycles: reliable,
    bigLine,
    usualDaily: usualDaily(reliable),
    usualFlex: usualFlex(reliable),
    bigBuysPerCycle: bigBuysPerCycle(reliable),
    profile: cycleProfile(reliable),
    /** The largest big buy in these cycles, for the note's example ("like the Decathlon run in August"). */
    bigExample: reliable.reduce(
      (m, c) => (c.bigTop && (!m || c.bigTop.amount > m.amount) ? c.bigTop : m),
      /** @type {Cycle["bigTop"]} */ (null),
    ),
    /** Which cycle of the user's history this is ("Learning your pattern · cycle N"). */
    cycleNumber: cycles.length + 1,
    ...calibrate(reliable),
  };
}

/**
 * Estimate the remaining everyday spending. Past one-offs remain in actual spending, but are
 * excluded from the daily rate. A few scattered entries alone are too little to estimate a pace.
 * @param {{ entries: any[], byId: Map<string, { type: string }>, period: { startStr: string, daysElapsed: number, totalDays: number },
 *   today: string, learned?: ReturnType<typeof learnForecast> | null }} input
 */
export function everydayPace({ entries, byId, period, today, learned }) {
  let spend = 0;
  const spendingDays = new Set();
  for (const entry of entries) {
    const day = effectiveDate(entry);
    if (entry.date > today || day < period.startStr || day > today) continue;
    for (const part of flexParts(entry, byId)) {
      if (part.amount > (learned?.bigLine ?? Infinity)) continue;
      spend += part.amount;
      spendingDays.add(day);
    }
  }
  const elapsed = period.daysElapsed;
  const pace = spend / Math.max(1, elapsed);
  const burn = blendBurn(pace, learned?.usualDaily ?? null, elapsed, learned?.k ?? DEFAULT_K);
  const remainingDays = Math.max(0, period.totalDays - elapsed);
  const hasEstimate = !remainingDays || learned?.usualDaily != null || (elapsed >= 7 && spendingDays.size >= 3);
  return { pace, burn, hasEstimate, remaining: hasEstimate ? Math.round(burn * remainingDays) : null };
}

/** Remaining category spending at the same point in comparable completed cycles. */
export function remainingCategorySpend(
  /** @type {Cycle[]} */ cycles,
  /** @type {string} */ categoryId,
  /** @type {{ daysElapsed: number, totalDays: number }} */ period,
) {
  if (period.daysElapsed >= period.totalDays) return 0;
  if (cycles.length < MIN_CYCLES) return null;
  return usual(
    cycles.map((cycle) => {
      const elapsed = Math.round((period.daysElapsed * cycle.days) / period.totalDays);
      return cycle.catDaily.slice(elapsed).reduce((sum, day) => sum + (day.get(categoryId) ?? 0), 0);
    }),
  );
}

/** Round up to the next 250 whole units (₹250), in minor units. */
const roundLimit = (/** @type {number} */ minor) => Math.ceil(minor / toMinor(250)) * toMinor(250);
/** Cycles a suggestion looks back over (the 10-bar strip). */
export const SUGGEST_CYCLES = 10;
/** Share of past cycles a suggested limit should hold in: the user's own 70th percentile. */
export const LIMIT_PCTILE = 0.7;
/** Smallest monthly change worth suggesting. */
const MIN_CHANGE = toMinor(250);

/**
 * @typedef {{
 *   categoryId: string, name: string, kind: "limit" | "cut",
 *   tag: "Raise" | "Lower" | "Set a limit" | "Cut",
 *   from: number, to: number, average: number, high: number, best: number,
 *   overCount: number, cycles: number, holds: number, rising: boolean, score: number,
 *   values: number[], rise: [number, number] | null,
 * }} Suggestion
 *   average: the usual (forecast.mjs usual); overCount: cycles over the current limit; holds: cycles
 *   at or under `to`; values: spending per cycle, oldest first (the bar strip); rise: first and last
 *   of the 3 rising cycles (Cut); score: rupee change a month × the share of cycles that held, the
 *   order they're shown in.
 */

/**
 * Limit and cut suggestions from up to 10 finished cycles, best first.
 * - Raise / Lower / Set a limit: to the user's own 70th percentile ("under this 7 cycles in 10").
 * - Cut: rising 3 cycles in a row (and over the limit, when there is one), to the usual of the
 *   cycles before the rise ("Before that it sat near ₹X"), never below the user's best cycle.
 * A suggestion whose key ('limit:<id>' / 'cut:<id>') is in `hidden` (hiddenKeys) shows only when its
 * score is now above the one it was dismissed at.
 * @param {Array<{ id: string, name: string, monthly_limit: number | string }>} flexCategories
 * @param {Array<{ byCat: Map<string, number> }>} cycles finished cycles, oldest first
 * @param {Map<string, number>} [hidden]
 * @returns {Suggestion[]}
 */
export function rankSuggestions(flexCategories, cycles, hidden = new Map()) {
  const last = cycles.slice(-SUGGEST_CYCLES);
  if (!last.length) return [];
  /** @type {Suggestion[]} */
  const out = [];
  for (const c of flexCategories) {
    const v = last.map((cy) => cy.byCat.get(c.id) ?? 0);
    const lim = Number(c.monthly_limit) || 0;
    const average = /** @type {number} */ (usual(v));
    const best = Math.min(...v);
    const n = v.length;
    const rising = n >= 3 && v[n - 3] < v[n - 2] && v[n - 2] < v[n - 1];
    const base = {
      categoryId: c.id,
      name: c.name,
      from: lim,
      average,
      high: Math.max(...v),
      best,
      overCount: v.filter((x) => lim && x > lim).length,
      cycles: n,
      rising,
      values: v,
      rise: /** @type {[number, number] | null} */ (rising ? [v[n - 3], v[n - 1]] : null),
    };
    /** @param {"limit" | "cut"} kind @param {Suggestion["tag"]} tag @param {number} to */
    const add = (kind, tag, to) => {
      const holds = v.filter((x) => x <= to).length;
      const change = Math.abs(to - (lim || average));
      if (change < MIN_CHANGE && tag !== "Set a limit") return false;
      const score = Math.round(change * (holds / n));
      const was = hidden.get(`${kind}:${c.id}`);
      if (was !== undefined && score <= was) return true;
      out.push({ ...base, kind, tag, to, holds, score });
      return true;
    };
    if (rising && (!lim || v[n - 1] > lim)) {
      const before = n > 3 ? usual(v.slice(0, n - 3)) : null;
      const to = roundLimit(Math.max(best, before ?? best));
      // A cut brings spending (and the limit, if any) down; one that would lift the limit is a Raise.
      if (to < v[n - 1] && (!lim || to < lim) && add("cut", "Cut", to)) continue;
    }
    const target = roundLimit(quantile(v, LIMIT_PCTILE));
    if (lim && target > lim * 1.05) add("limit", "Raise", target);
    else if (lim && target < lim * 0.9) add("limit", "Lower", target);
    else if (!lim && target > 0) add("limit", "Set a limit", target);
  }
  return out.sort((a, b) => b.score - a.score);
}

/** How long a dismissal hides its card: seasons ~a year, recurring for good. */
const SEASON_HIDE_DAYS = 300;
/** Older dismissals saved without a score hide for this many cycles. */
const UNSCORED_CYCLES = 3;

/**
 * Dismissals still in force on `today`, as '<kind>:<ref>' → the score a suggestion has to beat to
 * show again (Infinity = hidden whatever its score).
 * - limit / cut: hidden for the rest of the cycle it was dismissed in; after that, back only when its
 *   score went up. One saved without a score hides for 3 cycles.
 * - season: about a year (300 days). recurring: for good.
 * @param {Array<{ kind: string, ref: string, dismissed_on: string, score?: number | null }>} dismissals
 * @param {any} settings @param {string} today
 * @returns {Map<string, number>}
 */
export function hiddenKeys(dismissals, settings, today) {
  const cycleStart = periodOf(settings, today).startStr;
  let p = periodOf(settings, today);
  for (let i = 0; i < UNSCORED_CYCLES; i++) p = periodOf(settings, addDaysStr(p.startStr, -1));
  const seasonFrom = addDaysStr(today, -SEASON_HIDE_DAYS);
  /** @type {Map<string, number>} */
  const out = new Map();
  for (const d of dismissals) {
    const key = `${d.kind}:${d.ref}`;
    if (d.kind === "recurring") out.set(key, Infinity);
    else if (d.kind === "season") {
      if (d.dismissed_on >= seasonFrom) out.set(key, Infinity);
    } else if (d.dismissed_on >= cycleStart) out.set(key, Infinity);
    else if (d.score != null) out.set(key, Number(d.score));
    else if (d.dismissed_on >= p.startStr) out.set(key, Infinity);
  }
  return out;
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

/** Recurring detection: times seen and how far the amount may move. */
export const RECUR_MIN = 3;
const RECUR_SLACK = 0.1;
/** The last one must be this recent for the payment to still be going. */
const RECUR_RECENT_DAYS = 40;
const near = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) <= b * RECUR_SLACK;
/** Day of month within ±3, across a month end (30th and 2nd are 3 apart). */
const RECUR_DAYS = 3;
const dayNear = (/** @type {string} */ a, /** @type {string} */ b) => {
  const diff = Math.abs(Number(a.slice(8)) - Number(b.slice(8)));
  return Math.min(diff, 31 - diff) <= RECUR_DAYS;
};

/**
 * @typedef {{ key: string, name: string, amount: number, dayOfMonth: number, categoryId: string | null,
 *   dates: string[] }} RecurringCandidate
 */

/**
 * Payments that look monthly but aren't recurring items: the same payee (else the same note), an
 * amount within 10%, on a day of the month within ±3, 3 or more consecutive calendar months.
 * Already-recurring payments are left out: recorded recurring entries, and anything matching an
 * active item by name, or by category and amount. `hidden` keys are 'recurring:<key>'.
 * @param {any[]} entries
 * @param {Array<{ name: string, type: string, active: boolean, category_id?: string | null, amount: number | string }>} recurringItems
 * @param {string} today @param {Map<string, number> | Set<string>} [hidden]
 * @returns {RecurringCandidate[]}
 */
export function detectRecurring(entries, recurringItems, today, hidden = new Map()) {
  const from = addDaysStr(today, -400);
  /** @type {Map<string, any[]>} */
  const groups = new Map();
  for (const t of entries) {
    if (!counts(t) || isRecurringEntry(t) || t.date < from || t.date > today) continue;
    if (t.debt_id || t.split?.length || counted(t) !== Number(t.amount) || Number(t.amount) <= 0) continue;
    const key = noteKey(t.payee) || noteKey(t.note);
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
    let chain = [];
    for (let i = list.length - 1; i >= 0; i--) {
      const latest = list[i];
      if (daysBetween(latest.date, today) > RECUR_RECENT_DAYS) break;
      const matches = [latest];
      let month = addDaysStr(`${latest.date.slice(0, 7)}-01`, -1).slice(0, 7);
      for (let j = i - 1; j >= 0; j--) {
        const candidate = list[j];
        const candidateMonth = candidate.date.slice(0, 7);
        if (candidateMonth < month) break;
        if (
          candidateMonth > month ||
          (candidate.category_id ?? null) !== (latest.category_id ?? null) ||
          !near(Number(candidate.amount), Number(latest.amount)) ||
          !dayNear(candidate.date, latest.date)
        )
          continue;
        matches.push(candidate);
        month = addDaysStr(`${month}-01`, -1).slice(0, 7);
      }
      if (matches.length >= RECUR_MIN) {
        chain = matches;
        break;
      }
    }
    if (chain.length < RECUR_MIN) continue;
    const last = chain[0];
    // Several similar purchases every month are weak evidence for one scheduled payment.
    const hasRepeatedPayments = chain.some((matched) =>
      list.some(
        (entry) =>
          entry !== matched &&
          entry.date.slice(0, 7) === matched.date.slice(0, 7) &&
          (entry.category_id ?? null) === (matched.category_id ?? null) &&
          near(Number(entry.amount), Number(matched.amount)),
      ),
    );
    if (hasRepeatedPayments) continue;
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
      name: (last.payee ?? "").trim() || (last.note ?? "").trim() || key,
      amount,
      dayOfMonth: Math.round(
        quantile(
          chain.map((entry) => Number(entry.date.slice(8))),
          0.5,
        ),
      ),
      categoryId,
      dates: chain.map((t) => t.date).reverse(),
    });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

/** Seasonality: months of history needed, and how far above usual last year's month must have been. */
const SEASON_HISTORY_DAYS = 365;
export const SEASON_RATIO = 1.5;
const SEASON_MIN = toMinor(2000);
/** Bars in the card's strip: the cycles before last year's one, then that one. */
const SEASON_BARS = 6;

/**
 * @typedef {{ categoryId: string, name: string, month: string, lastYear: number, usual: number,
 *   extra: number, ref: string, bars: number[], saveBy: string }} SeasonNote
 *   month: 'YYYY-MM' of the coming cycle; bars: the 5 cycles before last year's one and that one.
 */

/**
 * Per category, last year's spending in the cycle a year before the one starting on `start`,
 * against that category's usual then; flagged at 1.5× usual and ₹2,000 or more above.
 * @param {any[]} entries @param {any} settings @param {any[]} categories @param {string} start @param {string} first
 * @returns {SeasonNote[]}
 */
function seasonFor(entries, settings, categories, start, first) {
  const [y, m] = start.split("-");
  const historicalMonth = `${Number(y) - 1}-${m}`;
  const containing = periodOf(settings, `${historicalMonth}-01`);
  const then = containing.startStr.startsWith(historicalMonth)
    ? containing
    : periodOf(settings, addDaysStr(containing.endStr, 1));
  if (then.startStr < first) return [];
  const { cycles: history } = fullCycles({ entries, settings, categories, today: then.startStr });
  const cycles = history.filter((cycle) => !cycle.patchy);
  if (cycles.length < MIN_CYCLES) return [];
  /** @type {Map<string, number>} */
  const spent = new Map();
  /** @type {Map<string, Map<string, number>>} */
  const spendingDays = new Map();
  for (const t of entries) {
    const day = effectiveDate(t);
    if (!counts(t) || t.date > then.endStr || day < then.startStr || day > then.endStr) continue;
    for (const p of categoryParts(t)) {
      if (!p.category_id || !p.amount) continue;
      spent.set(p.category_id, (spent.get(p.category_id) ?? 0) + p.amount);
      const days = spendingDays.get(p.category_id) ?? new Map();
      days.set(day, (days.get(day) ?? 0) + p.amount);
      spendingDays.set(p.category_id, days);
    }
  }
  const month = start.slice(0, 7);
  /** @type {SeasonNote[]} */
  const out = [];
  for (const c of categories) {
    if (c.type === "fixed" || c.is_active === false) continue;
    const lastYear = spent.get(c.id) ?? 0;
    const was = usualInCategory(cycles, c.id) ?? 0;
    const extra = lastYear - was;
    if (extra >= SEASON_MIN && lastYear >= was * SEASON_RATIO) {
      const bars = [...cycles.slice(-(SEASON_BARS - 1)).map((cy) => cy.byCat.get(c.id) ?? 0), lastYear];
      const busiest =
        [...(spendingDays.get(c.id) ?? [])].sort(
          ([aDate, a], [bDate, b]) => b - a || aDate.localeCompare(bDate),
        )[0]?.[0] ?? then.startStr;
      const daysToSave = Math.max(0, daysBetween(then.startStr, busiest) - 1);
      const end = periodOf(settings, start).endStr;
      const saveBy = addDaysStr(start, Math.min(daysToSave, daysBetween(start, end)));
      out.push({
        categoryId: c.id,
        name: c.name,
        month,
        lastYear,
        usual: was,
        extra,
        ref: `${c.id}:${month}`,
        bars,
        saveBy,
      });
    }
  }
  return out;
}

/**
 * Heads-ups for the coming cycle from the same time last year (fixed categories left out). Shown
 * from the payday before that month. When the month after also looks seasonal for a category, only
 * the bigger gap shows (that one waits for its own cycle). Needs 12 months logged. `hidden` keys are
 * 'season:<category id>:<YYYY-MM of the coming cycle>'.
 * @param {{ entries: any[], settings: any, categories: Array<{ id: string, name: string, type: string, is_active?: boolean }>,
 *   today: string, hidden?: Map<string, number> | Set<string> }} input
 * @returns {SeasonNote[]}
 */
export function seasonNotes({ entries, settings, categories, today, hidden = new Map() }) {
  const first = entries.reduce((m, t) => (t.type === "expense" && t.date < m ? t.date : m), "9999-12-31");
  if (first > addDaysStr(today, -SEASON_HISTORY_DAYS)) return [];
  const next = periodOf(settings, addDaysStr(periodOf(settings, today).endStr, 1));
  const previous = periodOf(settings, addDaysStr(next.startStr, -1));
  const after = periodOf(settings, addDaysStr(next.endStr, 1));
  const later = new Map(
    seasonFor(entries, settings, categories, after.startStr, first).map((n) => [n.categoryId, n.extra]),
  );
  const earlier = new Map(
    seasonFor(entries, settings, categories, previous.startStr, first).map((n) => [n.categoryId, n.extra]),
  );
  return seasonFor(entries, settings, categories, next.startStr, first)
    .filter(
      (n) =>
        !hidden.has(`season:${n.ref}`) &&
        (later.get(n.categoryId) ?? 0) <= n.extra &&
        (earlier.get(n.categoryId) ?? 0) < n.extra,
    )
    .sort((a, b) => b.extra - a.extra);
}
