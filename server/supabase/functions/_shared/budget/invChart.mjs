// Investment charts (handoff v8 §3; plans/v8-handoff-plan.md D6). Ported from the handoff's
// inv-chart.js, on the real rows through chartItem. Months are 'YYYY-MM', amounts minor units.
// Values are estimates for the charts: fixed-rate items from their rate, market-linked ones from
// the values entered ("Update value"), drawn straight between entries.
// D6: only items with a rate grow in the projection. Market-linked ones hold their last value
// (future SIP instalments are added at cost, so nothing grows).

import { daysBetween, expectedInterest, isMarket, paidIn, payoutDates } from "./investments.mjs";
import { addDaysStr } from "./cycle.mjs";

/**
 * @typedef {{ id: string, kind: string, name: string, amount: number, rate: number | null, start: string,
 *   maturity: string | null, closed: string | null, payout: string, compound?: boolean, onMature: "payout" | "renew",
 *   contrib: number, interest: Array<{ date: string, amount: number }>, kept: Array<{ date: string, amount: number }>,
 *   values: Array<{ date: string, value: number }> }} ChartItem
 */

export const MS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
/** 'YYYY-MM' of a date. */
export const ymOf = (/** @type {string} */ d) => d.slice(0, 7);
/** Months from a to b. */
export const mi = (/** @type {string} */ a, /** @type {string} */ b) => {
  const [y1, m1] = a.split("-").map(Number),
    [y2, m2] = b.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
};
/** The month n on from a. */
export const mAdd = (/** @type {string} */ a, /** @type {number} */ n) => {
  const [y, m] = a.split("-").map(Number),
    t = y * 12 + m - 1 + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
};
/** Every month from a to b, both included. */
export const monthsFrom = (/** @type {string} */ from, /** @type {string} */ to) => {
  const out = [];
  for (let m = from; m <= to; m = mAdd(m, 1)) out.push(m);
  return out;
};
/** "Feb", with the year when it isn't `yr` ("Dec 25"); long ranges always show it ("Oct 2027"). */
export const mlab = (/** @type {string} */ m, /** @type {string} */ yr, long = false) =>
  long
    ? `${MS[+m.slice(5) - 1]} ${m.slice(0, 4)}`
    : MS[+m.slice(5) - 1] + (m.slice(0, 4) !== yr ? ` ${m.slice(2, 4)}` : "");

/** The five type groups (§3.4), in order: key, label, colour. */
export const GROUPS = /** @type {const} */ ([
  ["dep", "FD & RD", "var(--lime)"],
  ["ppf", "PPF", "var(--flex)"],
  ["sav", "Savings", "#a7a7a0"],
  ["mkt", "Funds & stocks", "var(--warn)"],
  ["oth", "Other", "#6f6f78"],
]);
export const groupOf = (/** @type {string} */ k) =>
  isMarket(k) ? "mkt" : k === "ppf" ? "ppf" : k === "savings" ? "sav" : k === "other" ? "oth" : "dep";

/**
 * An investment row (with its interest and values) as the charts read it.
 * @param {import("./investments.mjs").Investment & { on_mature?: string | null, contrib?: number | null }} v
 * @param {import("./investments.mjs").Interest[]} interest all interest rows (this one's are picked out)
 * @param {Array<{ investment_id: string, date: string, value: number }>} values all value rows
 * @returns {ChartItem}
 */
export function chartItem(v, interest, values) {
  const mine = interest.filter((i) => i.investment_id === v.id);
  return {
    id: v.id,
    kind: v.kind,
    name: v.name,
    amount: Number(v.amount),
    rate: v.rate ? Number(v.rate) : null,
    start: v.start_date,
    maturity: v.maturity_date ?? null,
    closed: v.closed_on ?? null,
    compound: !!v.compound,
    payout: !v.payout || v.payout === "maturity" ? "maturity" : v.payout,
    onMature: v.on_mature === "renew" ? "renew" : "payout",
    contrib: Number(v.contrib ?? 0),
    interest: mine.filter((i) => !i.kept).map((i) => ({ date: i.date, amount: Number(i.amount) })),
    kept: mine.filter((i) => i.kept).map((i) => ({ date: i.date, amount: Number(i.amount) })),
    values: values
      .filter((x) => x.investment_id === v.id)
      .map((x) => ({ date: x.date, value: Number(x.value) }))
      .sort((a, b) => (a.date < b.date ? -1 : 1)),
  };
}

const sm = (/** @type {ChartItem} */ v) => ymOf(v.start);
const live = (/** @type {ChartItem} */ v, /** @type {string} */ m) => sm(v) <= m && !(v.closed && ymOf(v.closed) < m);
const monthEnd = (/** @type {string} */ m) => addDaysStr(`${mAdd(m, 1)}-01`, -1);

/** Investment terms used by both the charts and the interest notices. */
const terms = (/** @type {ChartItem} */ v) => ({
  ...v,
  start_date: v.start,
  maturity_date: v.maturity,
  closed_on: v.closed,
});

/** What's been put in by the end of month m. @param {ChartItem} v @param {string} m */
export function putAt(v, m) {
  if (!live(v, m)) return 0;
  return paidIn(terms(v), monthEnd(m));
}

/** Market-linked: put in times the gain ratio from the values entered, straight between entries. */
function ratioAt(/** @type {ChartItem} */ v, /** @type {string} */ m) {
  const pts = [{ m: sm(v), r: 1 }].concat(
    v.values.map((x) => {
      const p = putAt(v, ymOf(x.date));
      return { m: ymOf(x.date), r: p ? x.value / p : 1 };
    }),
  );
  let r = 1;
  for (let i = 0; i < pts.length; i++) {
    if (m >= pts[i].m) r = pts[i].r;
    const n = pts[i + 1];
    if (n && m > pts[i].m && m < n.m) return pts[i].r + (n.r - pts[i].r) * (mi(pts[i].m, m) / mi(pts[i].m, n.m));
  }
  return r;
}

/** Interest kept in it (grows the value) by the end of month m. */
const keptAt = (/** @type {ChartItem} */ v, /** @type {string} */ m) =>
  v.kept.filter((i) => ymOf(i.date) <= m).reduce((a, i) => a + i.amount, 0);

/** What it's worth at the end of month m. @param {ChartItem} v @param {string} m */
export function valueAt(v, m) {
  const p = putAt(v, m);
  if (!p) return 0;
  if (isMarket(v.kind)) return Math.round(p * ratioAt(v, m));
  if (!v.rate || v.payout !== "maturity") return p + keptAt(v, m);
  const end = monthEnd(m);
  return p + expectedInterest(terms(v), v.maturity && v.maturity < end ? v.maturity : end);
}

/** Interest paid out to you by month m (all of it with no m). @param {ChartItem} v @param {string} [m] */
export const paidOut = (v, m) => v.interest.filter((i) => !m || ymOf(i.date) <= m).reduce((a, i) => a + i.amount, 0);

const futurePayouts = (/** @type {ChartItem} */ v, /** @type {string} */ from, /** @type {string} */ to) => {
  const investment = terms(v);
  const after = monthEnd(from);
  return payoutDates(investment, monthEnd(to))
    .filter((date) => date > after)
    .reduce((sum, date) => sum + expectedInterest(investment, date), 0);
};

/**
 * Per month: value and put-in, in total and per group (o[group], o[`p_${group}`]).
 * @param {ChartItem[]} list @param {string[]} months
 */
export const series = (list, months) =>
  months.map((m) => {
    /** @type {Record<string, any>} */
    const o = { m, put: 0, tot: 0 };
    for (const [g] of GROUPS) {
      o[g] = 0;
      o[`p_${g}`] = 0;
    }
    for (const v of list) {
      const g = groupOf(v.kind),
        val = valueAt(v, m),
        p = putAt(v, m);
      o[g] += val;
      o[`p_${g}`] += p;
      o.put += p;
      o.tot += val;
    }
    return o;
  });

/**
 * Interest earned in month m (§3.4): built up inside deposits paid at maturity ("grey"), and paid
 * into your account ("lime"). Fixed-rate only.
 * @param {ChartItem[]} list @param {string} m
 */
export function interestIn(list, m) {
  let grey = 0,
    lime = 0;
  for (const v of list) {
    if (isMarket(v.kind)) continue;
    if (v.rate && v.payout === "maturity") {
      const prev = mAdd(m, -1);
      grey += Math.max(0, valueAt(v, m) - putAt(v, m) - (valueAt(v, prev) - putAt(v, prev)));
    }
    lime += v.interest.filter((i) => ymOf(i.date) === m).reduce((b, i) => b + i.amount, 0);
  }
  return { grey, lime, total: grey + lime };
}

/** Interest still to come over the next n months (fixed-rate only, §3.2). @param {ChartItem} v @param {string} cur @param {number} n */
export function projected(v, cur, n) {
  if (isMarket(v.kind) || !v.rate || v.closed) return 0;
  const end = mAdd(cur, n),
    stop = v.maturity && ymOf(v.maturity) < end ? ymOf(v.maturity) : end;
  if (stop <= cur) return 0;
  if (v.payout === "maturity")
    return Math.max(0, valueAt(v, stop) - putAt(v, stop) - (valueAt(v, cur) - putAt(v, cur)));
  return futurePayouts(v, cur, stop);
}

/** PPF to month m: monthly contributions, interest added each April. */
function ppfSim(/** @type {ChartItem} */ v, /** @type {string} */ cur, /** @type {string} */ m) {
  const start = sm(v) > cur ? sm(v) : cur;
  let bal = valueAt(v, start),
    put = putAt(v, start);
  for (let x = mAdd(start, 1); x <= m; x = mAdd(x, 1)) {
    bal += v.contrib;
    put += v.contrib;
    if (x.endsWith("-04")) bal *= 1 + (v.rate ?? 0) / 100;
  }
  return { val: Math.round(bal), put };
}

/**
 * Projection for a future month m (after cur, §3.3). Fixed-rate grows from its rate; market-linked
 * holds today's value, plus future SIP instalments at cost (D6: no growth without a rate). At
 * maturity it pays out (leaves the chart) unless it renews at the same rate.
 * @param {ChartItem} v @param {string} cur @param {string} m
 * @returns {{ val: number, put: number, paid: number }} paid: interest paid out by then
 */
export function projectAt(v, cur, m) {
  if (v.closed || sm(v) > m) return { val: 0, put: 0, paid: 0 };
  const mat = v.maturity ? ymOf(v.maturity) : null,
    after = !!mat && m > mat,
    renew = v.onMature === "renew";
  if (mat && after && !renew) return { val: 0, put: 0, paid: 0 };
  const r = (v.rate ?? 0) / 100,
    paid0 = paidOut(v, cur);
  if (isMarket(v.kind) || !r) {
    const now = valueAt(v, cur),
      add = putAt(v, m) - putAt(v, cur);
    return { val: now + Math.max(0, add), put: putAt(v, m), paid: paid0 };
  }
  if (v.kind === "ppf") {
    const s = ppfSim(v, cur, after && mat ? mat : m);
    if (!after || !mat) return { ...s, paid: paid0 };
    return { val: Math.round(s.val * (1 + (r * mi(mat, m)) / 12)), put: s.put, paid: paid0 };
  }
  if (after && mat) {
    const base = v.payout === "maturity" ? valueAt(v, mat) : putAt(v, mat);
    return {
      val: Math.round(base * (1 + (r * mi(mat, m)) / 12)),
      put: putAt(v, mat),
      paid: paid0 + (v.payout === "maturity" ? 0 : futurePayouts(v, cur, mat)),
    };
  }
  if (v.payout === "maturity") return { val: valueAt(v, m), put: putAt(v, m), paid: paid0 };
  if (v.kind === "savings")
    return {
      val: Math.round(valueAt(v, sm(v) > cur ? sm(v) : cur) * (1 + (r * mi(sm(v) > cur ? sm(v) : cur, m)) / 12)),
      put: putAt(v, m),
      paid: paid0,
    };
  return { val: putAt(v, m), put: putAt(v, m), paid: paid0 + futurePayouts(v, cur, m) };
}

/**
 * The Value over time numbers (§3.2): month-end worth, put in and interest paid out, for the last
 * 12 months ('1Y', and before '+1Y' / '+5Y') or since the first start ('All'), then the projection.
 * @param {ChartItem[]} list @param {string} cur this month @param {"1Y" | "All" | "+1Y" | "+5Y"} range
 */
export function valueSeries(list, cur, range) {
  const first = list.reduce((a, v) => (sm(v) < a ? sm(v) : a), cur);
  const all = monthsFrom(first, cur);
  const hist = range === "All" ? all : all.slice(-12);
  const n = range === "+1Y" ? 12 : range === "+5Y" ? 60 : 0;
  const fut = n ? monthsFrom(mAdd(cur, 1), mAdd(cur, n)) : [];
  const ser = series(list, hist);
  const pj = fut.map((m) =>
    list.reduce(
      (a, v) => {
        const p = projectAt(v, cur, m);
        return { val: a.val + p.val, put: a.put + p.put, paid: a.paid + p.paid };
      },
      { val: 0, put: 0, paid: 0 },
    ),
  );
  return {
    ms: hist.concat(fut),
    /** Index of this month: past it is projection. */
    now: hist.length - 1,
    tot: ser.map((p) => p.tot).concat(pj.map((p) => p.val)),
    put: ser.map((p) => p.put).concat(pj.map((p) => p.put)),
    paid: hist.map((m) => list.reduce((a, v) => a + paidOut(v, m), 0)).concat(pj.map((p) => p.paid)),
  };
}

/** The last maturity month of the open investments, or null. @param {ChartItem[]} list */
export const lastMaturity = (list) =>
  list
    .filter((v) => v.maturity && !v.closed)
    .map((v) => ymOf(/** @type {string} */ (v.maturity)))
    .sort()
    .pop() ?? null;

/**
 * Y gridlines (§3.2): the smallest step from ₹500 … ₹10L giving 5 lines or fewer between lo and hi.
 * @param {number} lo @param {number} hi minor units @param {number} unit minor units per major (100 for ₹)
 */
export function yGrid(lo, hi, unit) {
  const step =
    ([500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 200000, 250000, 500000, 1000000].find(
      (x) => (hi - lo) / (x * unit) <= 5,
    ) ?? 1000000) * unit;
  const out = [];
  for (let y = Math.ceil(lo / step) * step; y <= hi; y += step) out.push(y);
  return out;
}

/**
 * The Dashboard's stale-value nudge (§1.2): market-linked items whose latest value is more than 30
 * days old (or never entered). Returns the last update date ("" when none), or null when fresh.
 * @param {ChartItem[]} list @param {string} today
 */
export function staleValues(list, today) {
  const mk = list.filter((v) => isMarket(v.kind) && !v.closed);
  if (!mk.length) return null;
  const last =
    mk
      .flatMap((v) => v.values.map((x) => x.date))
      .sort()
      .pop() ?? "";
  return !last || daysBetween(last, today) > 30 ? last : null;
}
