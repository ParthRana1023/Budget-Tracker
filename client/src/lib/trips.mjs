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
 * Expenses that can be added as bookings: not on a trip, dated from the booking start to the day
 * before the trip, and not paid from a goal or the reserve (tag_trip refuses those).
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
      t.date < trip.start_date,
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
