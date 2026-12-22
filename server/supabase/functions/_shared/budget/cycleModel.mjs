// The dashboard's money model for one pay-day cycle (design handoff, "pay yourself first"):
// savings come off the top, fixed bills are reserved next, whatever is left is safe to spend.
// All amounts are integer paise. Dates are local 'YYYY-MM-DD'.

import { withCycleLimits } from "./cycleLimits.mjs";
import { recurringStatus } from "./recurringStatus.mjs";
import { addDaysStr, effectiveDate } from "./cycle.mjs";
import { cycleFor, paySchedule, toLocalDateString } from "./periods.mjs";
import { planFor, saveFirstAmount } from "./plan.mjs";
import { categoryParts, counted } from "./split.mjs";

/**
 * @typedef {{ id: string, name: string, type: "fixed" | "flexible", monthly_limit: number, due_day?: number | null, is_active?: boolean }} Category
 * @typedef {{ id: string, type: string, amount: number, date: string, category_id?: string | null,
 *   from_reserve?: boolean, from_goal?: string | null, source?: string | null, external_id?: string | null,
 *   split?: Array<{ category_id: string, amount: number }> | null, shares?: Record<string, number> | null,
 *   goal_cover?: number | null, dest?: string | null, trip_id?: string | null, paid_by?: string | null,
 *   my_share?: number | null, counts_from?: string | null }} Tx
 * @typedef {{ id: string, start_date: string, fund: string, trip_limit?: number | null, ended_at?: string | null }} TripRow
 */

/**
 * What a safe-to-spend trip takes from one cycle (v7 decision C). Its limit is set aside in the
 * cycle the trip starts in, less the bookings counted in earlier cycles (those cost their own
 * cycles). Later cycles of the same trip take only spending past what was set aside. Once the trip
 * is ended, it holds only what was spent, so the unused part comes back in the cycle it ended.
 * Cycles before its start cycle take its bookings as they happen.
 * @param {TripRow} trip @param {Tx[]} transactions every entry of the trip (older ones too)
 * @param {{ startStr: string, endStr: string }} period @param {string} from the trip's start cycle's first day
 */
export function tripCharge(trip, transactions, period, from) {
  const spend = transactions.filter((t) => t.trip_id === trip.id && t.type === "expense" && !t.from_reserve);
  const sum = (/** @type {string} */ lo, /** @type {string} */ hi) =>
    spend.reduce((s, t) => s + (effectiveDate(t) >= lo && effectiveDate(t) <= hi ? counted(t) : 0), 0);
  if (period.endStr < from) return sum(period.startStr, period.endStr);
  const before = spend.reduce((s, t) => s + (effectiveDate(t) < from ? counted(t) : 0), 0);
  const hold = Math.max(0, Number(trip.trip_limit ?? 0) - before);
  const ended = trip.ended_at ? toLocalDateString(new Date(trip.ended_at)) : null;
  // What the trip has taken from its start cycle through day x.
  const taken = (/** @type {string} */ x) => {
    const s = sum(from, x);
    return ended && ended <= x ? s : Math.max(hold, s);
  };
  return taken(period.endStr) - (period.startStr > from ? taken(addDaysStr(period.startStr, -1)) : 0);
}

/**
 * @param {{
 *   settings: { take_home_pay?: number | null, savings_pct?: number | null, savings_amount?: number | null, plan_changes?: import("./periods.mjs").PlanChange[] | null } | null,
 *   categories: Category[], transactions: Tx[],
 *   recurringItems: Array<{ id: string, type: string, amount: number, category_id: string | null, day_of_month: number | null, active: boolean, skip_month?: string | null }>,
 *   period: { startStr: string, endStr: string, totalDays: number, daysElapsed: number, daysRemaining: number },
 *   today: string,
 *   lastCycleChange?: number,
 *   cardDebtCarry?: number,
 *   trips?: TripRow[],
 *   cycleLimits?: Array<{ category_id: string, cycle_start: string, monthly_limit: number | string }>
 * }} input lastCycleChange: what changed in the previous cycle after its payday (rollover.mjs
 *   lastCycleChange); it comes off (or onto) this cycle's safe to spend (v5 Phase 0b, approach A).
 *   trips: for the safe-to-spend trip hold (tripCharge); `transactions` must then hold every entry of
 *   those trips, older ones included. Without trips, trip spending counts as it happens.
 *   cycleLimits: category_cycle_limits rows; the ones for this period replace those limits.
 */
export function buildCycleModel({
  settings,
  categories,
  transactions,
  recurringItems,
  period,
  today,
  lastCycleChange = 0,
  cardDebtCarry = 0,
  trips = [],
  cycleLimits = [],
}) {
  const amt = (/** @type {Tx} */ t) => Number(t.amount);
  // A one-cycle limit (cycleLimits.mjs) replaces the category's limit in its own cycle.
  categories = withCycleLimits(categories, cycleLimits, period.startStr);
  const active = categories.filter((c) => c.is_active !== false);
  const byId = new Map(active.map((c) => [c.id, c]));
  const flex = active.filter((c) => c.type === "flexible");
  const fixed = active.filter((c) => c.type === "fixed");

  const cycleTransactions = transactions.filter(
    (t) => effectiveDate(t) >= period.startStr && effectiveDate(t) <= period.endStr,
  );
  const spentByCat = new Map(active.map((c) => [c.id, 0]));
  let income = 0,
    regularSaved = 0,
    windfallSaved = 0,
    reservedThisCycle = 0,
    flexSpent = 0,
    // Trip expenses still cost this cycle's money but stay out of category budgets and the pace.
    tripSpent = 0,
    carryIn = 0,
    // Savings moved into this cycle's safe to spend (money_move, e.g. a closed investment).
    movedIn = 0;
  for (const t of cycleTransactions) {
    // Paid from the reserve: outside safe to spend. What a goal paid, or others owe you, doesn't
    // count either (categoryParts gives only what counts, v6 D7, D8).
    if (t.type === "expense" && !t.from_reserve && t.trip_id) {
      for (const p of categoryParts(t)) tripSpent += p.amount;
    } else if (t.type === "expense" && !t.from_reserve) {
      // A split expense counts each part in its own category.
      for (const p of categoryParts(t)) {
        const c = p.category_id ? byId.get(p.category_id) : undefined;
        if (c) spentByCat.set(c.id, (spentByCat.get(c.id) ?? 0) + p.amount);
        // Uncategorised or switched-off categories still cost money: count them as everyday spending.
        if (!c || c.type === "flexible") flexSpent += p.amount;
      }
    } else if (t.type === "income") income += amt(t);
    // Last cycle's leftover carried in (handoff v4 §8): it counts from this cycle's first day.
    else if (t.type === "carry_over") carryIn += amt(t);
    // A trip leftover sent to savings or a goal (dest) moves no cycle money.
    else if (t.type === "money_move" && !t.dest) movedIn += amt(t);
    else if (t.type === "savings_transfer") {
      // Leftover moved to savings at payday counts outside the target, like windfall savings.
      // Interest split into savings or goals counts outside the target too.
      if (t.source === "windfall" || t.source === "rollover" || t.source === "interest") windfallSaved += amt(t);
      // Savings from earlier cycles (or a closed investment) moved into a goal: not this cycle's money.
      else if (t.source !== "held_savings" && t.source !== "investment_closed") regularSaved += amt(t);
    } else if (t.type === "reserve_transfer") reservedThisCycle += amt(t);
  }

  // Safe-to-spend trips: their limit set aside in their start cycle (tripCharge) instead of what
  // was spent. tripHeld is the part not spent yet (below 0 when an ended trip gives some back).
  let tripHeld = 0;
  const schedule = paySchedule(settings);
  for (const tr of trips) {
    if (tr.fund !== "safe" || !tr.trip_limit) continue;
    const [y, m, d] = tr.start_date.split("-").map(Number);
    const from = cycleFor(new Date(y, m - 1, d, 12), schedule).startStr;
    if (period.endStr < from) continue;
    const spent = cycleTransactions.reduce(
      (s, t) => s + (t.trip_id === tr.id && t.type === "expense" && !t.from_reserve ? counted(t) : 0),
      0,
    );
    tripHeld += tripCharge(tr, transactions, period, from) - spent;
  }

  // This cycle's leftover carried on to the next: dated this cycle's last day, it leaves it.
  const carryOut = transactions
    .filter((t) => t.type === "carry_over" && t.date >= period.startStr && t.date <= period.endStr)
    .reduce((s, t) => s + amt(t), 0);

  // The reserve is a running balance across cycles.
  let reserveIn = 0,
    reserveOut = 0;
  for (const t of transactions) {
    if (t.type === "reserve_transfer") reserveIn += amt(t);
    else if (t.type === "expense" && t.from_reserve) reserveOut += amt(t);
  }

  // A fixed bill whose recurring item was skipped this month is not owed this cycle.
  const statusCtx = { cycleTransactions, period, today };
  const skippedCats = new Set(
    recurringItems
      .filter((r) => r.category_id && recurringStatus(r, statusCtx).key === "skipped")
      .map((r) => r.category_id),
  );

  let fixedCommitted = 0,
    unpaidBills = 0;
  for (const c of fixed) {
    const spent = spentByCat.get(c.id) ?? 0,
      limit = Number(c.monthly_limit);
    if (skippedCats.has(c.id)) fixedCommitted += spent;
    else {
      fixedCommitted += Math.max(limit, spent);
      unpaidBills += Math.max(0, limit - spent);
    }
  }

  // The plan in force at this cycle's start (a change can apply from this cycle or the next).
  const plan = planFor(settings, period.startStr);
  const savingsTarget = saveFirstAmount(plan);
  const savingsSetAside = Math.max(savingsTarget, regularSaved);
  // What this cycle's entries leave, before the no-income rule below.
  const net =
    income +
    carryIn +
    movedIn -
    savingsSetAside -
    windfallSaved -
    reservedThisCycle -
    fixedCommitted -
    cardDebtCarry -
    flexSpent -
    tripSpent -
    tripHeld -
    carryOut;
  // No income recorded (or carried in) this cycle yet: nothing is safe to spend (never a negative figure).
  const safe = income > 0 || carryIn > 0 || movedIn > 0 ? net + lastCycleChange : 0;

  const flexBudget = flex.reduce((s, c) => s + Number(c.monthly_limit), 0);
  const expectedByToday = Math.round((flexBudget * period.daysElapsed) / period.totalDays);

  return {
    cycleTransactions,
    byId,
    flex,
    fixed,
    spentByCat,
    skippedCats,
    income,
    carryIn,
    carryOut,
    savingsTarget,
    regularSaved,
    windfallSaved,
    /** Savings for the hero line: the monthly target (or more, if more was saved) plus windfall savings. */
    savedTotal: savingsSetAside + windfallSaved,
    reservedThisCycle,
    reserveIn,
    reserveOut,
    reserveLeft: reserveIn - reserveOut,
    fixedCommitted,
    cardDebtCarry,
    unpaidBills,
    flexSpent,
    tripSpent,
    tripHeld,
    flexBudget,
    /** Income, carry and spending of this cycle's own entries, whether or not income has come in. */
    net,
    lastCycleChange,
    safe,
    perDay: Math.floor(Math.max(0, safe) / Math.max(1, period.daysRemaining)),
    /** Hero bar parts; the UI divides each by max(income, 1). */
    bar: {
      savings: savingsSetAside + windfallSaved + reservedThisCycle,
      bills: fixedCommitted + cardDebtCarry,
      spent: flexSpent + tripSpent + tripHeld,
      safe,
    },
    /** Positive = under where an even spend of the flexible budget would be by today. */
    paceDiff: expectedByToday - flexSpent,
  };
}
