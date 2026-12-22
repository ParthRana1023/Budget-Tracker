// Investments (handoff v5 §5, §6; decisions D1–D3 in plans/v5-handoff-plan.md). Amounts are minor
// units, dates 'YYYY-MM-DD'. Kept apart from safe to spend: money put in comes out of savings and
// the bank balance (worked out here from the investment rows, not stored as entries); interest
// paid out is income, split like leftover money; kept interest grows the investment.
import { addDaysStr } from "./cycle.mjs";

/**
 * @typedef {{ id: string, kind: string, name: string, amount: number, rate?: number | null,
 *   compound?: boolean | null, payout?: string | null, start_date: string, maturity_date?: string | null,
 *   closed_on?: string | null, closed_amount?: number | null, closed_gain?: number | null }} Investment
 * @typedef {{ id: string, investment_id: string, amount: number, date: string, kept: boolean }} Interest
 */

/** The 17 types, in the handoff's three groups. */
export const KINDS = /** @type {const} */ ([
  { k: "fd", tag: "FD", label: "Fixed deposit", group: "interest" },
  { k: "rd", tag: "RD", label: "Recurring deposit", group: "interest" },
  { k: "savings", tag: "SAV", label: "Savings account", group: "interest" },
  { k: "ppf", tag: "PPF", label: "PPF", group: "interest" },
  { k: "porc", tag: "PORD", label: "Post Office RD", group: "interest" },
  { k: "pomis", tag: "MIS", label: "Post Office MIS", group: "interest" },
  { k: "sfbrd", tag: "SFB", label: "Small Finance Bank RD", group: "interest" },
  { k: "flexrd", tag: "FRD", label: "Flexible bank RD", group: "interest" },
  { k: "frsb", tag: "FRSB", label: "RBI Floating Rate Bond", group: "interest" },
  { k: "mf", tag: "MF", label: "Mutual fund", group: "market" },
  { k: "sip", tag: "SIP", label: "Mutual fund SIP", group: "market" },
  { k: "stock", tag: "STK", label: "Stocks", group: "market" },
  { k: "gold", tag: "AU", label: "Gold", group: "market" },
  { k: "reit", tag: "REIT", label: "Listed REITs & InvITs", group: "market" },
  { k: "eqsav", tag: "ESF", label: "Equity savings fund", group: "market" },
  { k: "baf", tag: "BAF", label: "Balanced advantage fund", group: "market" },
  { k: "other", tag: "···", label: "Other", group: "other" },
]);
export const kindOf = (/** @type {string} */ k) => KINDS.find((x) => x.k === k) ?? KINDS[KINDS.length - 1];
const MONTHLY = new Set(["rd", "sip", "porc", "sfbrd", "flexrd"]);
/** Paid in every month (RD, SIP…): the amount is the instalment. */
export const isMonthly = (/** @type {string} */ k) => MONTHLY.has(k);
/** No fixed rate: SaveFirst tracks what was put in, not the market value. */
export const isMarket = (/** @type {string} */ k) => kindOf(k).group === "market";
/** Savings accounts and market-linked types run with no end date. */
export const hasMaturity = (/** @type {string} */ k) => !isMarket(k) && k !== "savings";

export const PAYOUTS = /** @type {const} */ ([
  ["maturity", "At maturity"],
  ["monthly", "Every month"],
  ["quarterly", "Every quarter"],
  ["halfyearly", "Every 6 months"],
  ["yearly", "Every year"],
]);
const STEP = /** @type {Record<string, number>} */ ({ monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12 });

const parts = (/** @type {string} */ s) => s.split("-").map(Number);
const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
/** The same day `n` months on (the last day when the month is shorter). */
export function addMonths(/** @type {string} */ s, /** @type {number} */ n) {
  const [y, m, d] = parts(s);
  const t = new Date(y, m - 1 + n, 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(Math.min(d, last))}`;
}
/** Whole months from a to b (b ≥ a), counting a month once its day comes round. */
export function monthsBetween(/** @type {string} */ a, /** @type {string} */ b) {
  const [y1, m1] = parts(a),
    [y2, m2] = parts(b);
  const months = (y2 - y1) * 12 + (m2 - m1);
  return months - (b < addMonths(a, months) ? 1 : 0);
}
/** Days from a to b. */
export const daysBetween = (/** @type {string} */ a, /** @type {string} */ b) => {
  const [y1, m1, d1] = parts(a),
    [y2, m2, d2] = parts(b);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
};

/** The earliest of the dates given (nulls skipped). */
const earliest = (/** @type {Array<string | null | undefined>} */ ds) =>
  /** @type {string} */ (
    ds.filter(Boolean).reduce((a, b) => (/** @type {string} */ (b) < /** @type {string} */ (a) ? b : a))
  );

/** Monthly types: instalments paid by `on` (whole months since the start + 1). Others: 1. */
export function instalments(/** @type {Investment} */ v, /** @type {string} */ on) {
  if (!isMonthly(v.kind)) return 1;
  const end = earliest([on, v.closed_on, v.maturity_date]);
  return end < v.start_date ? 0 : monthsBetween(v.start_date, end) + 1;
}

/** What's been put in by `on`. */
export const paidIn = (/** @type {Investment} */ v, /** @type {string} */ on) =>
  isMonthly(v.kind) ? Number(v.amount) * instalments(v, on) : on < v.start_date ? 0 : Number(v.amount);

/** Value: what's been put in, plus interest kept in it. */
export function valueOf(/** @type {Investment} */ v, /** @type {Interest[]} */ interest, /** @type {string} */ on) {
  const kept = interest.filter((i) => i.investment_id === v.id && i.kept).reduce((s, i) => s + Number(i.amount), 0);
  return paidIn(v, on) + kept;
}

/** Interest recorded on one investment (or all, with no id), kept or paid out. */
export const interestTotal = (/** @type {Interest[]} */ interest, /** @type {string} */ id = "") =>
  interest.filter((i) => !id || i.investment_id === id).reduce((s, i) => s + Number(i.amount), 0);

/**
 * Money that left or came back to the bank between `from` and `to` (both included) through
 * investments: − each lump sum on its start day, − each monthly instalment on its day, + what a
 * close brought back apart from any gain (the gain is recorded as income).
 * @param {Array<Investment & { created_at?: string, closed_logged_at?: string | null }>} list
 * @param {string} from @param {string} to @param {string | null} [checkedAt] cutoff for moves logged on `to`
 */
export function bankMoves(list, from, to, checkedAt) {
  const cutoff = checkedAt ? Date.parse(checkedAt) : Infinity;
  const afterCheck = (/** @type {string | null | undefined} */ at) => !!at && Date.parse(at) > cutoff;
  let net = 0;
  for (const v of list) {
    const loggedLater = v.start_date === to && afterCheck(v.created_at);
    if (isMonthly(v.kind)) {
      const n = instalments(v, to);
      for (let k = 0; k < n; k++) {
        const d = addMonths(v.start_date, k);
        if (d >= from && d <= to && !loggedLater) net -= Number(v.amount);
      }
    } else if (v.start_date >= from && v.start_date <= to && !loggedLater) net -= Number(v.amount);
    if (
      v.closed_on &&
      v.closed_on >= from &&
      v.closed_on <= to &&
      (v.closed_on !== to || !afterCheck(v.closed_logged_at))
    )
      net += Number(v.closed_amount ?? 0) - Number(v.closed_gain ?? 0);
  }
  return net;
}

/**
 * What goes into each open investment between `from` and `to` (both included): monthly instalments
 * due then and lump sums starting then. Paid from savings, so it never lowers safe to spend.
 * @template {Investment} T
 * @param {T[]} list @param {string} from @param {string} to
 * @returns {Array<{ inv: T, amount: number }>}
 */
export const dueBetween = (list, from, to) =>
  list
    .filter((v) => !v.closed_on)
    .map((inv) => ({ inv, amount: -bankMoves([inv], from, to) }))
    .filter((x) => x.amount > 0);

/**
 * The open investment maturing soonest, when that's within 45 days (days ≤ 0: matured and not
 * closed yet). Null otherwise.
 * @template {Investment} T
 * @param {T[]} list @param {string} today
 * @returns {{ inv: T, days: number } | null}
 */
export function maturityNotice(list, today) {
  let best = /** @type {{ inv: T, days: number } | null} */ (null);
  for (const v of list) {
    if (v.closed_on || !v.maturity_date) continue;
    const days = daysBetween(today, v.maturity_date);
    if (days > 45) continue;
    if (!best || days < best.days) best = { inv: v, days };
  }
  return best;
}

/** Payout days from the start, up to `until` (and the maturity date). @param {Investment} v @param {string} until */
export function payoutDates(v, until) {
  if (isMarket(v.kind) || !v.rate) return [];
  const end = earliest([until, v.maturity_date, v.closed_on]);
  if (!v.payout || v.payout === "maturity") return v.maturity_date && v.maturity_date <= end ? [v.maturity_date] : [];
  const step = STEP[v.payout];
  const out = [];
  for (let k = 1; k < 1200; k++) {
    const d = addMonths(v.start_date, k * step);
    if (d > end) break;
    out.push(d);
  }
  return out;
}

/**
 * Interest expected on a payout day (D2): simple interest for the period since the last payout;
 * paid at maturity, quarterly compounding when `compound` is on. Monthly types earn on each
 * instalment for the months it was in. Rate is % a year.
 * @param {Investment} v @param {string} date a payout day
 */
export function expectedInterest(v, date) {
  const r = Number(v.rate ?? 0) / 100;
  if (!(r > 0)) return 0;
  const atMaturity = !v.payout || v.payout === "maturity";
  const grow = (/** @type {number} */ p, /** @type {number} */ months) =>
    v.compound && atMaturity ? p * (Math.pow(1 + r / 4, months / 3) - 1) : (p * r * months) / 12;
  if (isMonthly(v.kind)) {
    const from = atMaturity ? v.start_date : addMonths(date, -STEP[v.payout ?? ""]);
    let total = 0;
    const n = instalments(v, date);
    for (let k = 0; k < n; k++) {
      const d = addMonths(v.start_date, k);
      if (d > date) break;
      total += grow(Number(v.amount), monthsBetween(d < from ? from : d, date));
    }
    return Math.round(total);
  }
  const months = atMaturity ? monthsBetween(v.start_date, date) : STEP[v.payout ?? ""];
  return Math.round(grow(Number(v.amount), months));
}

/** Interest expected over the whole term (paid at maturity) or for one payout period. */
export function projectedReturn(/** @type {Investment} */ v) {
  if (isMarket(v.kind) || !v.rate) return null;
  if (!v.payout || v.payout === "maturity")
    return v.maturity_date ? { each: false, amount: expectedInterest(v, v.maturity_date) } : null;
  return { each: true, amount: expectedInterest(v, addMonths(v.start_date, STEP[v.payout])) };
}

/**
 * Interest due (D2): the latest payout day of each open fixed-rate investment, in the last 45
 * days, with nothing recorded for it on or after that day. Paid-at-maturity interest comes with
 * the maturity notice instead.
 * @template {Investment} T
 * @param {T[]} list @param {Interest[]} interest @param {string} today
 * @returns {Array<{ inv: T, date: string, expected: number }>}
 */
export function interestDue(list, interest, today) {
  const since = addDaysStr(today, -45);
  /** @type {Array<{ inv: T, date: string, expected: number }>} */
  const out = [];
  for (const v of list) {
    if (v.closed_on || !v.payout || v.payout === "maturity") continue;
    const days = payoutDates(v, today);
    const last = days[days.length - 1];
    if (!last || last < since) continue;
    if (interest.some((i) => i.investment_id === v.id && i.date >= last)) continue;
    out.push({ inv: v, date: last, expected: expectedInterest(v, last) });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** 1 April of the financial year `today` is in. */
export const fyStart = (/** @type {string} */ today) => {
  const [y, m] = parts(today);
  return `${m >= 4 ? y : y - 1}-04-01`;
};

/** Interest recorded in each of the last `n` months, oldest first: [{ key: 'YYYY-MM', amount }]. */
export function interestByMonth(/** @type {Interest[]} */ interest, /** @type {string} */ today, n = 6) {
  const [y, m] = parts(today);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const t = new Date(y, m - 1 - i, 1);
    const key = `${t.getFullYear()}-${pad(t.getMonth() + 1)}`;
    out.push({ key, amount: interest.filter((r) => r.date.startsWith(key)).reduce((s, r) => s + Number(r.amount), 0) });
  }
  return out;
}

/** Money Split place keys for interest and closing (handoff v6 §8). Goals are "g:<id>". */
export const KEEP = "keep",
  TO_SAVINGS = "savings",
  TO_SPEND = "spend";

/** @typedef {{ goal_id: string, amount: number }} GoalPart */
/** @param {Record<string, number>} p @returns {GoalPart[]} */
const goalParts = (p) =>
  Object.keys(p)
    .filter((k) => k.startsWith("g:") && p[k] > 0)
    .map((k) => ({ goal_id: k.slice(2), amount: p[k] }));

/**
 * Interest placed with Money Split -> record_interest's p_to: the part kept in the investment, and
 * where the rest (income) goes.
 * @param {Record<string, number>} p a plan (lib/moneySplit.mjs exact)
 * @returns {{ kept: number, spend: number, savings: number, goals: GoalPart[] }}
 */
export const interestTo = (p) => ({
  kept: p[KEEP] ?? 0,
  spend: p[TO_SPEND] ?? 0,
  savings: p[TO_SAVINGS] ?? 0,
  goals: goalParts(p),
});

/**
 * What came back on closing, placed with Money Split -> close_investment's p_to and p_moves. The gain
 * (income) fills safe to spend first, then goals, then savings, since income lands in safe to spend
 * anyway. What was put in returns to savings by itself; any of it that goes to safe to spend or a
 * goal is moved on (p_moves).
 * @param {Record<string, number>} p a plan of the whole amount (lib/moneySplit.mjs exact)
 * @param {number} gain
 * @returns {{ to: { spend: number, savings: number, goals: GoalPart[] }, moves: { spend: number, goals: GoalPart[] } }}
 */
export function closeTo(p, gain) {
  let left = Math.max(0, gain);
  const take = (/** @type {number} */ want) => {
    const x = Math.min(left, Math.max(0, want));
    left -= x;
    return x;
  };
  const spend = p[TO_SPEND] ?? 0;
  const gainSpend = take(spend);
  const goals = goalParts(p).map((g) => ({ ...g, gain: take(g.amount) }));
  const gainSavings = left;
  return {
    to: {
      spend: gainSpend,
      savings: gainSavings,
      goals: goals.filter((g) => g.gain > 0).map((g) => ({ goal_id: g.goal_id, amount: g.gain })),
    },
    moves: {
      spend: spend - gainSpend,
      goals: goals.filter((g) => g.amount > g.gain).map((g) => ({ goal_id: g.goal_id, amount: g.amount - g.gain })),
    },
  };
}
