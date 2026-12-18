// "Until payday" projection (design handoff, dashboard). Day 0 = start of the cycle's
// first day, day k = end of cycle day k, day N = end of the last day (payday is next).
// All amounts are integer paise.

import { addDaysStr, cycleDayOf, dueDateInCycle } from "./cycle.mjs";
import { parseLocalDate } from "./periods.mjs";
import { recurringStatus } from "./recurringStatus.mjs";
import { toMinor } from "./money.mjs";
import { categoryParts, counted } from "./split.mjs";
import { blendBurn, thirdOf } from "./forecast.mjs";

const HISTORY_DAYS = 90;
const isRecurringEntry = (/** @type {{ external_id?: string | null }} */ t) =>
  !!t.external_id?.startsWith("recurring:");
const weekdayOf = (/** @type {string} */ dateStr) => parseLocalDate(dateStr).getDay();

/**
 * @param {{
 *   model: ReturnType<typeof import("./cycleModel.mjs").buildCycleModel>,
 *   period: { startStr: string, totalDays: number, daysElapsed: number },
 *   today: string,
 *   transactions: Array<any>,
 *   recurringItems: Array<any>,
 *   dailySpend?: number | null,
 *   weekPattern?: boolean,
 *   learned?: ReturnType<typeof import("./forecast.mjs").learnForecast> | null,
 * }} input  transactions: all of the user's (history drives the weekday pattern);
 *   dailySpend: slider value in paise a day, null = the user's own pace; weekPattern: "My week" (true) or "Even";
 *   learned: what forecast.mjs learnForecast found in the user's finished cycles. With it, big buys stay
 *   out of the pace, the burn blends this cycle with the usual, the days follow the user's cycle profile
 *   and a range band is drawn. Without it (null), the pace is this cycle's alone.
 */
export function projectUntilPayday({
  model,
  period,
  today,
  transactions,
  recurringItems,
  dailySpend = null,
  weekPattern = true,
  learned = null,
}) {
  const DAY = period.daysElapsed,
    N = period.totalDays;
  const amt = (t) => Number(t.amount);
  // The flexible part of an expense (all of it unless split with a fixed bill); uncategorised counts as everyday spending.
  const flexAmt = (t) =>
    categoryParts(t)
      .filter((p) => model.byId.get(p.category_id)?.type !== "fixed")
      .reduce((s, p) => s + p.amount, 0);
  const everyday = (t) => t.type === "expense" && !t.from_reserve && !isRecurringEntry(t);
  // Without big buys (forecast.mjs bigBuyLine): what the pace is made of once history is learned.
  const bigLine = learned?.bigLine ?? Infinity;
  const baseAmt = (t) =>
    categoryParts(t)
      .filter((p) => model.byId.get(p.category_id)?.type !== "fixed" && p.amount <= bigLine)
      .reduce((s, p) => s + p.amount, 0);

  // Pace: everyday spending so far this cycle. Recurring items are left out of the
  // average because they show up as their own drop on their due day.
  const spentSoFar = model.cycleTransactions
    .filter((t) => t.date <= today && everyday(t))
    .reduce((s, t) => s + baseAmt(t), 0);
  const pace = spentSoFar / Math.max(1, DAY);
  /** The user's own daily burn: this cycle's pace, blended with the usual once history is learned. */
  const ownBurn = learned ? blendBurn(pace, learned.usualDaily, DAY, learned.k) : pace;
  const burn = dailySpend ?? ownBurn;

  // Payments still to come, by cycle day. Overdue ones come off tomorrow.
  /** @type {Map<number, Array<{ name: string, amount: number, overdue: boolean, recurring: boolean }>>} */
  const bills = new Map();
  const put = (dueDate, item) => {
    const k = dueDate ? cycleDayOf(dueDate, period) : 0;
    const day = k > DAY ? k : DAY + 1;
    bills.set(day, [...(bills.get(day) ?? []), { ...item, overdue: !!dueDate && k <= DAY }]);
  };
  for (const c of model.fixed) {
    const owe = model.skippedCats.has(c.id)
      ? 0
      : Math.max(0, Number(c.monthly_limit) - (model.spentByCat.get(c.id) ?? 0));
    if (owe) put(c.due_day ? dueDateInCycle(c.due_day, period) : null, { name: c.name, amount: owe, recurring: false });
  }
  const statusCtx = { cycleTransactions: model.cycleTransactions, period, today };
  for (const r of recurringItems) {
    if (r.type !== "expense" || !r.active || !r.day_of_month) continue;
    if (model.byId.get(r.category_id)?.type === "fixed") continue; // its fixed bill is already counted
    const st = recurringStatus(r, statusCtx);
    if (st.key === "due" || st.key === "upcoming")
      put(st.dueDate, { name: r.name, amount: Number(r.amount), recurring: true });
  }

  // What actually happened, day by day.
  /** @type {Map<number, number>} */
  const delta = new Map();
  /** @type {Map<number, { flex: number, items: Array<{ label: string, amount: number }> }>} */
  const past = new Map();
  for (const t of model.cycleTransactions) {
    if (t.date > today) continue;
    const day = cycleDayOf(t.date, period);
    let dv = 0;
    if (t.type === "expense" && !t.from_reserve) dv = -counted(t);
    else if ((t.type === "income" || (t.type === "money_move" && !t.dest)) && day > 1)
      dv = amt(t); // pay on day 1 is part of the opening amount
    else if (
      (t.type === "savings_transfer" && (t.source === "windfall" || t.source === "interest")) ||
      t.type === "reserve_transfer"
    )
      dv = -amt(t);
    if (!dv) continue;
    delta.set(day, (delta.get(day) ?? 0) + dv);
    const p = past.get(day) ?? { flex: 0, items: [] };
    const flex = t.type === "expense" && !isRecurringEntry(t) ? flexAmt(t) : 0;
    p.flex += flex;
    if (dv + flex) p.items.push({ label: t.note || model.byId.get(t.category_id)?.name || "Entry", amount: dv + flex });
    past.set(day, p);
  }

  const todayValue = model.safe + model.unpaidBills;
  const openValue = todayValue - [...delta.values()].reduce((s, v) => s + v, 0);

  // Weekday pattern from the last 90 days of everyday spending (not just this cycle).
  const sum = Array(7).fill(0),
    cnt = Array(7).fill(0);
  const from = addDaysStr(today, -HISTORY_DAYS);
  for (let d = from; d < today; d = addDaysStr(d, 1)) cnt[weekdayOf(d)]++;
  for (const t of transactions)
    if (t.date >= from && t.date < today && everyday(t)) sum[weekdayOf(t.date)] += flexAmt(t);
  const avg = sum.map((s, i) => (cnt[i] ? s / cnt[i] : 0));
  const mean = avg.reduce((a, b) => a + b, 0) / 7;
  const weight = avg.map((a) => (weekPattern && mean > 0 ? 0.35 + 0.65 * (a / mean) : 1));
  const dowOfDay = (k) => weekdayOf(addDaysStr(period.startStr, k - 1));
  // "My week" also follows where in the cycle the user spends (payday splurge, tight last days).
  const profile = weekPattern ? (learned?.profile ?? null) : null;
  const dayWeight = (k) => (profile ? 0.5 * weight[dowOfDay(k)] + 0.5 * profile[thirdOf(k, N)] : weight[dowOfDay(k)]);
  const future = [];
  for (let k = DAY + 1; k <= N; k++) future.push(k);
  const wMean = future.length ? future.reduce((s, k) => s + dayWeight(k), 0) / future.length : 1;
  /** Estimated everyday spending on a future day; the future days add up to burn × days left. */
  const spendOn = (k) => burn * (dayWeight(k) / (wMean || 1));

  /** @type {Array<[number, number]>} */
  const pastPoints = [[0, openValue]];
  /** @type {Map<number, number>} end-of-day balance */
  const eod = new Map();
  let v = openValue;
  for (let k = 1; k <= DAY; k++) {
    v += delta.get(k) ?? 0;
    eod.set(k, v);
    pastPoints.push([k, v]);
  }
  /** @type {Array<[number, number]>} */
  const futurePoints = [[DAY, todayValue]];
  const dots = [];
  v = todayValue;
  for (const k of future) {
    v -= spendOn(k);
    for (const b of bills.get(k) ?? []) v -= b.amount;
    eod.set(k, v);
    futurePoints.push([k, v]);
    for (const b of bills.get(k) ?? []) dots.push({ day: k, value: v, bill: b });
  }

  // Range band: the future spending scaled by how far off the forecast has been for this user
  // (forecast.mjs calibrate). Not drawn while the slider sets the pace.
  const band = dailySpend == null ? (learned?.band ?? null) : null;
  /** @param {number} ratio */
  const scaled = (ratio) => {
    /** @type {Array<[number, number]>} */
    const pts = [[DAY, todayValue]];
    let b = todayValue;
    for (const k of future) {
      b -= spendOn(k) * ratio;
      for (const bill of bills.get(k) ?? []) b -= bill.amount;
      pts.push([k, b]);
    }
    return pts;
  };
  /** Less spending than forecast (10th percentile) and more (90th): the likely range, 8 in 10. */
  // The band always holds the most likely line, even when past forecasts leaned one way.
  const bestPoints = band ? scaled(Math.min(band.low, 1)) : null;
  const worstPoints = band ? scaled(Math.max(band.high, 1)) : null;

  const finalValue = eod.get(N) ?? todayValue;
  const shortDay = future.find((k) => (eod.get(k) ?? 0) < 0) ?? null;
  const tightDay = worstPoints ? (worstPoints.slice(1).find(([, v]) => v < 0)?.[0] ?? null) : null;
  return {
    pace,
    ownBurn,
    burn,
    /** Slider range: 0 to twice the user's pace, at least 500 whole units (₹500), in steps of 500. */
    sliderMax: Math.max(toMinor(500), Math.ceil((Math.max(pace, ownBurn) * 2) / toMinor(500)) * toMinor(500)),
    openValue,
    todayValue,
    pastPoints,
    futurePoints,
    eod,
    bills,
    past,
    dots,
    spendOn,
    finalValue,
    /** First future day the balance goes below ₹0, or null. */
    shortDay,
    bestPoints,
    worstPoints,
    /** Payday amount at the edges of the band. */
    bestFinal: bestPoints ? bestPoints[bestPoints.length - 1][1] : null,
    worstFinal: worstPoints ? worstPoints[worstPoints.length - 1][1] : null,
    bigBuysPerCycle: learned?.bigBuysPerCycle ?? null,
    accuracyPct: learned?.accuracyPct ?? null,
    bigExample: learned?.bigExample ?? null,
    cycleNumber: learned?.cycleNumber ?? null,
    /** First future day the more-spending edge of the band goes below ₹0 ("Could get tight from"). */
    tightDay,
    /** new: no range yet; short: the most likely line goes below ₹0; tight: only the band's low end does; fine. */
    state: /** @type {"new" | "short" | "tight" | "fine"} */ (
      !band ? "new" : shortDay !== null ? "short" : tightDay !== null ? "tight" : "fine"
    ),
    /** How much less a day, from tomorrow, ends the cycle at ₹0 (0 when it already does). */
    gapPerDay:
      finalValue < 0 && future.length && finalValue + burn * future.length >= -1e-8
        ? Math.ceil(-finalValue / future.length)
        : 0,
  };
}

/**
 * Smooth SVG path through points (already in chart coordinates) using monotone cubic
 * interpolation (Fritsch–Carlson): no overshoot past neighbouring points, flat where
 * the data is flat, so a bill shows as a steeper slope, never a bump.
 * @param {Array<[number, number]>} pts
 */
export function monotonePath(pts) {
  const n = pts.length;
  if (n === 0) return "";
  const f = (x) => +x.toFixed(2);
  if (n === 1) return `M${f(pts[0][0])} ${f(pts[0][1])}`;
  const slope = pts.slice(0, -1).map((p, i) => (pts[i + 1][1] - p[1]) / (pts[i + 1][0] - p[0] || 1));
  const tan = pts.map((_, i) =>
    i === 0 ? slope[0] : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2,
  );
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      tan[i] = tan[i + 1] = 0;
      continue;
    }
    const a = tan[i] / slope[i],
      b = tan[i + 1] / slope[i],
      q = a * a + b * b;
    if (q > 9) {
      const t = 3 / Math.sqrt(q);
      tan[i] = t * a * slope[i];
      tan[i + 1] = t * b * slope[i];
    }
  }
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i],
      [x1, y1] = pts[i + 1],
      h = (x1 - x0) / 3;
    d += ` C${f(x0 + h)} ${f(y0 + tan[i] * h)} ${f(x1 - h)} ${f(y1 - tan[i + 1] * h)} ${f(x1)} ${f(y1)}`;
  }
  return d;
}
