// Trips (handoff v6 §7; plans/v6-handoff-plan.md D7, D8, D14). Ported from the handoff's
// trips-data.js with the real rows: a trip (trips table) and its entries (transactions with its
// trip_id: expenses, repayments, and the leftover's money_move rows once it ended). Amounts are
// minor units; dates 'YYYY-MM-DD'. Only your share of an expense counts (D7).

import { othersOwe } from "./split.mjs";
import { plan } from "./moneySplit.mjs";

/**
 * @typedef {{ id: string, name: string, start_date: string, end_date: string, pre_from: string,
 *   fund: "goal" | "safe", goal_id?: string | null, trip_limit?: number | null, people?: string[] | null,
 *   ended_at?: string | null }} Trip
 * @typedef {{ id: string, type: string, amount: number, date: string, trip_id?: string | null,
 *   category_id?: string | null, payee?: string | null, shares?: Record<string, number> | null,
 *   goal_cover?: number | null, from_goal?: string | null, from_reserve?: boolean | null,
 *   source?: string | null, created_at?: string }} Entry
 */

/** The split row for you; the others are names. */
export const YOU = "You";

/** Days from a to b. @param {string} a @param {string} b */
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

/**
 * A trip's status from its dates (§7): nothing switches it on, so a planned trip is active on its
 * start day. "finished": past its end but not ended yet.
 * @param {Trip} t @param {string} today
 * @returns {"past" | "upcoming" | "active" | "finished"}
 */
export const statusOf = (t, today) =>
  t.ended_at ? "past" : today < t.start_date ? "upcoming" : today > t.end_date ? "finished" : "active";

/**
 * Open trips by start date, and the one to show first: the active (or finished but open) one,
 * else the next upcoming one.
 * @template {Trip} T @param {T[]} trips @param {string} today
 * @returns {{ open: T[], first: T | null }}
 */
export function openTrips(trips, today) {
  const open = trips.filter((t) => !t.ended_at).sort((a, b) => (a.start_date < b.start_date ? -1 : 1));
  const first =
    open.find((t) => statusOf(t, today) === "active") ??
    open.find((t) => statusOf(t, today) === "finished") ??
    open.find((t) => statusOf(t, today) === "upcoming") ??
    null;
  return { open, first };
}

/**
 * The open trip (besides `exceptId`) whose dates meet start..end: open trips can't overlap, so an
 * expense always lands in one.
 * @template {Trip} T @param {T[]} trips @param {string} start @param {string} end @param {string | null} [exceptId]
 * @returns {T | null}
 */
export const overlapOf = (trips, start, end, exceptId = null) =>
  trips
    .filter((t) => !t.ended_at && t.id !== exceptId && t.start_date <= end && t.end_date >= start)
    .sort((a, b) => (a.start_date < b.start_date ? -1 : 1))[0] ?? null;

/** Your share of an expense (D7). @param {Entry} t */
export const mine = (t) => Number(t.amount) - othersOwe(t);

/**
 * What each person owes you for the trip and has paid back. Settled people last.
 * @param {Trip} trip @param {Entry[]} entries
 * @returns {Array<{ name: string, owed: number, back: number, left: number, items: number }>}
 */
export function owedBy(trip, entries) {
  /** @type {Map<string, { name: string, owed: number, back: number, left: number, items: number }>} */
  const people = new Map();
  const row = (/** @type {string} */ name) => {
    if (!people.has(name)) people.set(name, { name, owed: 0, back: 0, left: 0, items: 0 });
    return /** @type {{ name: string, owed: number, back: number, left: number, items: number }} */ (people.get(name));
  };
  for (const t of entries) {
    if (t.trip_id !== trip.id) continue;
    if (t.type === "expense")
      for (const [name, v] of Object.entries(t.shares ?? {})) {
        const p = row(name);
        p.owed += Number(v);
        p.items++;
      }
    else if (t.type === "repayment" && t.payee) row(t.payee).back += Number(t.amount);
  }
  const list = [...people.values()].map((p) => ({ ...p, left: Math.max(0, p.owed - p.back) }));
  return list.sort((a, b) => Number(a.left === 0) - Number(b.left === 0));
}

/**
 * The trip's figures (§7 hero, cards, End trip).
 * @param {Trip} trip
 * @param {Entry[]} entries every entry (the trip's are picked out)
 * @param {{ today: string, goalHeld?: number | null }} opts goalHeld: what the trip's goal holds now
 *   (sub-goals summed); a goal trip's budget is what the goal paid so far plus that (D8). Once the
 *   trip ended, it's what the goal paid plus the leftover that was moved on.
 */
export function summarize(trip, entries, { today, goalHeld = 0 }) {
  const own = entries.filter((t) => t.trip_id === trip.id);
  const tx = own.filter((t) => t.type === "expense");
  const pre = tx.filter((t) => t.date < trip.start_date).reduce((s, t) => s + mine(t), 0);
  const during = tx.reduce((s, t) => s + mine(t), 0) - pre;
  const paid = tx.reduce((s, t) => s + Number(t.amount), 0);
  const spent = pre + during;
  const people = owedBy(trip, entries);
  const drawn = tx.reduce((s, t) => s + (t.from_goal ? Number(t.goal_cover ?? 0) : 0), 0);
  const movedOn = own.reduce(
    (s, t) => s + (t.type === "money_move" && t.source === "trip_leftover" ? Number(t.amount) : 0),
    0,
  );
  const budget =
    trip.fund === "goal"
      ? drawn + (trip.ended_at ? movedOn : Math.max(0, Number(goalHeld ?? 0)))
      : Number(trip.trip_limit ?? 0);
  const len = daysBetween(trip.start_date, trip.end_date) + 1;
  const dayN = Math.max(0, Math.min(len, daysBetween(trip.start_date, today) + 1));
  const perDay = dayN ? during / dayN : 0;
  const projected = spent + perDay * Math.max(0, len - dayN);
  const over = Math.max(0, spent - budget);
  // Over budget: the budget-covered part splits between bookings and the trip by their size (§7).
  const covered = Math.min(spent, budget);
  const segPre = spent ? Math.round((covered * pre) / spent) : 0;
  return {
    trip,
    tx,
    pre,
    during,
    spent,
    paid,
    /** Paid for others. */
    forOthers: paid - spent,
    people,
    owedTotal: people.reduce((s, p) => s + p.owed, 0),
    backTotal: people.reduce((s, p) => s + p.back, 0),
    outstanding: people.reduce((s, p) => s + p.left, 0),
    drawn,
    budget,
    left: Math.max(0, budget - spent),
    over,
    len,
    dayN,
    upcoming: today < trip.start_date,
    done: today > trip.end_date,
    perDay,
    projected,
    projOver: Math.max(0, projected - budget),
    /** A day's spend that keeps the rest of the trip inside the budget. */
    keepPace: len > dayN ? Math.max(0, budget - spent) / (len - dayN) : 0,
    /** Progress bar segments (§7): widths over max(spent, budget). */
    bar: { total: Math.max(spent, budget), pre: segPre, during: covered - segPre, over },
  };
}

/**
 * What a goal holds now: its sub-goals summed when it has any (as end_trip empties them), each
 * leaf's saved_before plus its contributions, never below 0.
 * @param {string | null | undefined} goalId
 * @param {Array<{ id: string, parent_id?: string | null, saved_before?: number | string | null }>} goals
 * @param {Array<{ goal_id: string, amount: number | string }>} contributions
 */
export function goalHeld(goalId, goals, contributions) {
  if (!goalId) return 0;
  const kids = goals.filter((g) => g.parent_id === goalId);
  const leaves = kids.length ? kids : goals.filter((g) => g.id === goalId);
  return leaves.reduce(
    (s, g) =>
      s +
      Math.max(
        0,
        Number(g.saved_before ?? 0) +
          contributions.filter((c) => c.goal_id === g.id).reduce((t, c) => t + Number(c.amount), 0),
      ),
    0,
  );
}

/**
 * Your share by category, biggest first, with its % of the trip.
 * @param {Entry[]} tx the trip's expenses
 * @returns {Array<{ category_id: string | null, amount: number, pct: number }>}
 */
export function byCategory(tx) {
  /** @type {Map<string | null, number>} */
  const m = new Map();
  for (const t of tx) m.set(t.category_id ?? null, (m.get(t.category_id ?? null) ?? 0) + mine(t));
  const total = [...m.values()].reduce((a, b) => a + b, 0);
  return [...m.entries()]
    .map(([category_id, amount]) => ({ category_id, amount, pct: total ? Math.round((amount / total) * 100) : 0 }))
    .filter((r) => r.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

/**
 * One bar per trip day: your share spent that day; past, today, or future (drawn at the average).
 * @param {Trip} trip @param {Entry[]} tx the trip's expenses @param {string} today
 * @returns {Array<{ date: string, day: number, amount: number, when: "past" | "today" | "future" }>}
 */
export function perDay(trip, tx, today) {
  const len = daysBetween(trip.start_date, trip.end_date) + 1;
  const start = Date.parse(trip.start_date);
  return Array.from({ length: len }, (_, i) => {
    const date = new Date(start + i * 864e5).toISOString().slice(0, 10);
    const amount = tx.filter((t) => t.date === date).reduce((s, t) => s + mine(t), 0);
    return { date, day: i + 1, amount, when: date < today ? "past" : date === today ? "today" : "future" };
  });
}

/**
 * Budget burn: your share spent so far, day by day. Day 0 is the bookings made before the trip; each
 * trip day adds its spend. Days not reached yet carry on at the trip's average a day (projected).
 * `pace` spreads what the bookings left of the budget evenly over the trip days.
 * @param {ReturnType<typeof summarize>} sm @param {string} today
 * @returns {{ budget: number, points: Array<{ date: string | null, day: number, spent: number, pace: number,
 *   when: "past" | "today" | "future" }> }}
 */
export function burn(sm, today) {
  const room = Math.max(0, sm.budget - sm.pre);
  const pace = (/** @type {number} */ d) => Math.round(sm.pre + (room * d) / sm.len);
  let run = sm.pre;
  const points = perDay(sm.trip, sm.tx, today).map((d) => {
    run += d.when === "future" ? sm.perDay : d.amount;
    return { date: d.date, day: d.day, spent: Math.round(run), pace: pace(d.day), when: d.when };
  });
  /** @type {"past" | "today" | "future"} */
  const before = today >= sm.trip.start_date ? "past" : "today";
  return { budget: sm.budget, points: [{ date: null, day: 0, spent: sm.pre, pace: sm.pre, when: before }, ...points] };
}

/**
 * All trips compared (Trips page "All trips"): every trip that has started, oldest first, with its
 * cost, cost a day and budget result; totals; and the category mix across them. Cost a day is the
 * trip's whole cost (bookings too) over its days, or over the days so far while it runs.
 * @param {Trip[]} trips @param {Entry[]} entries @param {string} today
 * @param {(trip: Trip) => number} [held] what a goal trip's goal holds now (goalHeld), for open goal trips
 */
export function allTrips(trips, entries, today, held = () => 0) {
  const rows = trips
    .filter((t) => t.start_date <= today)
    .sort((a, b) => (a.start_date < b.start_date ? -1 : 1))
    .map((t) => {
      const sm = summarize(t, entries, { today, goalHeld: held(t) });
      const days = t.ended_at || sm.done ? sm.len : Math.max(1, sm.dayN);
      return {
        trip: t,
        spent: sm.spent,
        pre: sm.pre,
        during: sm.during,
        budget: sm.budget,
        /** Budget minus spent: below 0 is over. */
        diff: sm.budget - sm.spent,
        days,
        perDay: Math.round(sm.spent / days),
        cats: byCategory(sm.tx),
      };
    });
  const spent = rows.reduce((s, r) => s + r.spent, 0);
  const days = rows.reduce((s, r) => s + r.days, 0);
  /** @type {Map<string | null, Record<string, number>>} */
  const mix = new Map();
  for (const r of rows)
    for (const c of r.cats) mix.set(c.category_id, { ...mix.get(c.category_id), [r.trip.id]: c.amount });
  const categories = [...mix.entries()]
    .map(([category_id, byTrip]) => {
      const total = Object.values(byTrip).reduce((a, b) => a + b, 0);
      return { category_id, total, pct: spent ? Math.round((total / spent) * 100) : 0, byTrip };
    })
    .sort((a, b) => b.total - a.total);
  const priciest = rows.reduce(
    (m, r) => (!m || r.spent > m.spent ? r : m),
    /** @type {(typeof rows)[number] | null} */ (null),
  );
  return {
    rows,
    categories,
    totals: {
      count: rows.length,
      spent,
      days,
      avgPerTrip: rows.length ? Math.round(spent / rows.length) : 0,
      avgPerDay: days ? Math.round(spent / days) : 0,
      priciest: priciest?.trip.id ?? null,
    },
  };
}

/**
 * Expenses that can be added to the trip (§7 "Add a booking"): not on a trip, dated from the booking
 * start to the trip's last day (one logged from the Dashboard mid-trip too), and not paid from a goal
 * or the reserve (tag_trip refuses those).
 * @param {Trip} trip @param {Entry[]} entries
 */
export const bookable = (trip, entries) =>
  entries.filter(
    (t) =>
      t.type === "expense" &&
      !t.trip_id &&
      !t.from_reserve &&
      !(t.from_goal && t.goal_cover == null) &&
      t.date >= trip.pre_from &&
      t.date <= trip.end_date,
  );

/**
 * An expense split with people (§7 "I paid for others too"), using Money Split's three modes:
 * `v.dests` are the people besides you; you come last, so you take the rounding.
 * @param {import("./moneySplit.mjs").SplitValue} v @param {number} total
 * @returns {{ mine: number, shares: Record<string, number> }} shares: the others', above 0
 */
export function peopleShares(v, total) {
  const p = plan({ ...v, mode: "split", dests: [...v.dests.filter((d) => d !== YOU), YOU] }, total);
  const shares = Object.fromEntries(Object.entries(p).filter(([k, x]) => k !== YOU && x > 0));
  return { mine: total - Object.values(shares).reduce((a, b) => a + b, 0), shares };
}
