// Trips (handoff v6 §7; plans/v6-handoff-plan.md D7, D8, D14). Ported from the handoff's
// trips-data.js with the real rows: a trip (trips table) and its entries (transactions with its
// trip_id: expenses, repayments, and the leftover's money_move rows once it ended). Amounts are
// minor units; dates 'YYYY-MM-DD'. Only your share of an expense counts (D7).

import { othersOwe } from "./split.mjs";
import { plan } from "./moneySplit.mjs";
import { addDaysStr } from "./cycle.mjs";
import { inr } from "./money.mjs";
import { quantile } from "./forecast.mjs";

/**
 * @typedef {{ id: string, name: string, start_date: string, end_date: string, pre_from: string,
 *   fund: "goal" | "safe", goal_id?: string | null, trip_limit?: number | null, people?: string[] | null,
 *   ended_at?: string | null, group_currency?: string | null }} Trip
 * @typedef {{ id: string, type: string, amount: number, date: string, trip_id?: string | null,
 *   category_id?: string | null, payee?: string | null, shares?: Record<string, number> | null,
 *   goal_cover?: number | null, from_goal?: string | null, from_reserve?: boolean | null,
 *   source?: string | null, created_at?: string, paid_by?: string | null, my_share?: number | null,
 *   repays?: string | null, via?: string | null, payment_method?: string | null, extra?: string | null,
 *   reimbursement_id?: string | null, recorded_currency?: string }} Entry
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

/**
 * Everyday expenses (no trip) as one "trip": pass it to owedBy, backByTx, tripPeople and reimburse
 * for money others owe you outside trips (handoff update, Dashboard: money others owe you).
 * @type {Trip}
 */
export const EVERYDAY = /** @type {Trip} */ (/** @type {unknown} */ ({ id: null, people: [] }));
/** Entry `t` is on `trip` (EVERYDAY: on none). @param {Entry} t @param {Trip} trip */
const on = (t, trip) => (t.trip_id ?? null) === (trip.id ?? null);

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
    if (!on(t, trip)) continue;
    if (t.type === "expense")
      for (const [name, v] of Object.entries(t.shares ?? {})) {
        const p = row(name);
        p.owed += Number(v);
        p.items++;
      }
    else if (t.type === "repayment" && t.payee && !t.extra) row(t.payee).back += Number(t.amount);
    else if (t.type === "settlement" && t.payee && t.extra === "owe") {
      // You paid them more than you owed, and they owe it back.
      const p = row(t.payee);
      p.owed += Number(t.amount);
      p.items++;
    }
  }
  const list = [...people.values()].map((p) => ({ ...p, left: Math.max(0, p.owed - p.back) }));
  return list.sort((a, b) => Number(a.left === 0) - Number(b.left === 0));
}

/**
 * What you owe people who paid for you on the trip (paid_by expenses, your my_share; extra they
 * paid you back that you owe them) and what
 * you've paid them back (settlements, netted ones too). Paid-up people last.
 * @param {Trip} trip @param {Entry[]} entries
 * @returns {Array<{ name: string, owe: number, paid: number, left: number, items: number }>}
 */
export function iOwe(trip, entries) {
  /** @type {Map<string, { name: string, owe: number, paid: number, left: number, items: number }>} */
  const people = new Map();
  const row = (/** @type {string} */ name) => {
    if (!people.has(name)) people.set(name, { name, owe: 0, paid: 0, left: 0, items: 0 });
    return /** @type {{ name: string, owe: number, paid: number, left: number, items: number }} */ (people.get(name));
  };
  for (const t of entries) {
    if (!on(t, trip)) continue;
    if (t.type === "expense" && t.paid_by) {
      const p = row(t.paid_by);
      p.owe += Number(t.my_share ?? 0);
      p.items++;
    } else if (t.type === "settlement" && t.payee && !t.extra) row(t.payee).paid += Number(t.amount);
    else if (t.type === "repayment" && t.payee && t.extra === "owe") {
      // They paid you more than they owed, and you owe it back.
      const p = row(t.payee);
      p.owe += Number(t.amount);
      p.items++;
    }
  }
  const list = [...people.values()].map((p) => ({ ...p, left: Math.max(0, p.owe - p.paid) }));
  return list.sort((a, b) => Number(a.left === 0) - Number(b.left === 0));
}

/**
 * Payments spread over expenses. One linked to an expense (repays) lands there first; anything
 * unlinked, or past that share, fills the person's oldest open shares (trips-data.js alloc).
 * @param {Entry[]} txs @param {(x: Entry, person: string) => number | null} shareOf
 * @param {Entry[]} recs payments, payee = whose share they're for
 * @returns {{ back: Record<string, Record<string, number>>, last: Record<string, Entry>,
 *   uses: Record<string, Record<string, number>> }}
 *   back[expense id][person]: paid so far; last[`${expense id}|${person}`]: the latest payment on it;
 *   uses[payment id][expense id]: how much of that payment went to that expense
 */
function alloc(txs, shareOf, recs) {
  const sorted = [...txs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  /** @type {Record<string, Record<string, number>>} */
  // No prototype: a person named "__proto__" or "constructor" is just a key.
  const back = Object.fromEntries(sorted.map((x) => [x.id, Object.create(null)]));
  /** @type {Record<string, Entry>} */
  const last = {};
  /** @type {Record<string, Record<string, number>>} */
  const uses = {};
  const put = (/** @type {Entry} */ x, /** @type {string} */ p, /** @type {number} */ use, /** @type {Entry} */ r) => {
    back[x.id][p] = (back[x.id][p] ?? 0) + use;
    (uses[r.id] ??= {})[x.id] = (uses[r.id]?.[x.id] ?? 0) + use;
    // The latest payment by date, then by when it was saved (not the order it was spread in).
    const k = `${x.id}|${p}`,
      was = last[k];
    if (!was || [r.date, r.created_at ?? ""].join() >= [was.date, was.created_at ?? ""].join()) last[k] = r;
  };
  /** @type {Array<{ r: Entry, amount: number }>} */
  const pool = [];
  for (const r of [...recs].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const p = /** @type {string} */ (r.payee);
    const x = r.repays ? sorted.find((y) => y.id === r.repays) : undefined;
    const sh = x ? shareOf(x, p) : null;
    if (x && sh != null) {
      const use = Math.max(0, Math.min(sh - (back[x.id][p] ?? 0), Number(r.amount)));
      if (use > 0) put(x, p, use, r);
      if (Number(r.amount) - use > 0) pool.push({ r, amount: Number(r.amount) - use });
    } else pool.push({ r, amount: Number(r.amount) });
  }
  for (const { r, amount } of pool) {
    const p = /** @type {string} */ (r.payee);
    let left = amount;
    for (const x of sorted) {
      const sh = shareOf(x, p);
      if (left <= 0 || sh == null) continue;
      const use = Math.min(sh - (back[x.id][p] ?? 0), left);
      if (use > 0) {
        put(x, p, use, r);
        left -= use;
      }
    }
  }
  return { back, last, uses };
}

/** What others paid you back, per expense you paid for them. @param {Trip} trip @param {Entry[]} entries */
export const backByTx = (trip, entries) =>
  alloc(
    entries.filter((x) => on(x, trip) && x.type === "expense" && x.shares && Object.keys(x.shares).length),
    (x, p) => (x.shares && Object.hasOwn(x.shares, p) && x.shares[p] != null ? Number(x.shares[p]) : null),
    entries.filter((r) => on(r, trip) && r.type === "repayment" && r.payee && !r.extra),
  );

/** What you paid back, per expense someone else paid for you. @param {Trip} trip @param {Entry[]} entries */
export const outByTx = (trip, entries) =>
  alloc(
    entries.filter((x) => on(x, trip) && x.type === "expense" && x.paid_by),
    (x, p) => (x.paid_by === p ? Number(x.my_share ?? 0) : null),
    entries.filter((r) => on(r, trip) && r.type === "settlement" && r.payee && !r.extra),
  );

/**
 * What deleting the expenses `ids` takes with it, as if they had never been logged: a payment that
 * only went to them goes too; one that also went to other expenses (or wasn't fully placed) keeps
 * the rest. A netted payment's other half (same person, day and amount, offset) changes with it.
 * An extra recorded from one of them isn't a payment for it: you choose what happens to it (tiedExtras).
 * @param {string[]} ids @param {Entry[]} entries
 * @returns {{ drop: string[], shrink: Array<{ id: string, amount: number }> }}
 */
export function paymentsFor(ids, entries) {
  const gone = new Set(ids);
  /** @type {Map<string, number>} */
  const cut = new Map();
  const trips = new Set(entries.filter((t) => gone.has(t.id)).map((t) => t.trip_id ?? null));
  for (const id of trips) {
    const trip = /** @type {Trip} */ (/** @type {unknown} */ ({ id, people: [] }));
    for (const { uses } of [backByTx(trip, entries), outByTx(trip, entries)])
      for (const [pid, by] of Object.entries(uses)) {
        const n = Object.entries(by).reduce((s, [x, v]) => s + (gone.has(x) ? v : 0), 0);
        if (n > 0) cut.set(pid, (cut.get(pid) ?? 0) + n);
      }
  }
  for (const [pid, n] of [...cut]) {
    const r = entries.find((t) => t.id === pid);
    if (r?.payment_method !== "offset") continue;
    const twin = entries.find(
      (t) =>
        t.id !== pid &&
        !cut.has(t.id) &&
        t.payment_method === "offset" &&
        (t.reimbursement_id ?? null) === (r.reimbursement_id ?? null) &&
        (t.trip_id ?? null) === (r.trip_id ?? null) &&
        t.type === (r.type === "repayment" ? "settlement" : "repayment") &&
        t.payee === r.payee &&
        t.date === r.date &&
        Number(t.amount) === Number(r.amount),
    );
    if (twin) cut.set(twin.id, n);
  }
  /** @type {string[]} */
  const drop = [];
  /** @type {Array<{ id: string, amount: number }>} */
  const shrink = [];
  for (const [pid, n] of cut) {
    const left = Number(entries.find((t) => t.id === pid)?.amount ?? 0) - n;
    if (left > 0) shrink.push({ id: pid, amount: left });
    else drop.push(pid);
  }
  return { drop, shrink };
}

/**
 * Extras (paid past what was owed) recorded from the expenses `ids`: deleting those asks what
 * happens to each.
 * @template {Entry} T
 * @param {string[]} ids @param {T[]} entries @returns {T[]}
 */
export const tiedExtras = (ids, entries) => entries.filter((t) => t.extra && t.repays && ids.includes(t.repays));

/**
 * bulk_delete's arguments for deleting `ids` with the payments that go with them (paymentsFor).
 * `choice` says what happens to each tied extra (tiedExtras): "drop" deletes it, "owe" / "keep"
 * keeps it on its own as that; one not in it stays as it is, untied.
 * @param {string[]} ids @param {Entry[]} entries @param {Record<string, "owe" | "keep" | "drop">} [choice]
 */
export function deleteArgs(ids, entries, choice = {}) {
  const { drop, shrink } = paymentsFor(ids, entries);
  const extras = tiedExtras(ids, entries);
  const gone = extras.filter((t) => choice[t.id] === "drop").map((t) => t.id);
  return {
    p_ids: [...new Set([...ids, ...drop, ...gone])],
    p_shrink: shrink.filter((x) => !ids.includes(x.id)),
    p_detach: extras.filter((t) => choice[t.id] !== "drop").map((t) => ({ id: t.id, extra: choice[t.id] ?? t.extra })),
  };
}

/**
 * Everyone on the trip, both ways: owed/back/left (they owe you), owe/paid/oLeft (you owe them).
 * The trip's people first, then anyone else in its entries.
 * @param {Trip} trip @param {Entry[]} entries
 */
export function tripPeople(trip, entries) {
  const ob = new Map(owedBy(trip, entries).map((p) => [p.name, p]));
  const io = new Map(iOwe(trip, entries).map((p) => [p.name, p]));
  const names = [...new Set([...(trip.people ?? []), ...ob.keys(), ...io.keys()])];
  return names.map((name) => {
    const o = ob.get(name);
    const w = io.get(name);
    return {
      name,
      owed: o?.owed ?? 0,
      back: o?.back ?? 0,
      left: o?.left ?? 0,
      items: o?.items ?? 0,
      owe: w?.owe ?? 0,
      paid: w?.paid ?? 0,
      oLeft: w?.left ?? 0,
      oItems: w?.items ?? 0,
    };
  });
}

/**
 * @typedef {{ type: "repayment" | "settlement", payee: string, amount: number, payment_method: string,
 *   via?: string, repays?: string, extra?: string }} ReimbRow
 */

/**
 * Record reimbursement (Trips.dc.html savePay): the rows to add, or what's wrong.
 * "in": `person` paid you back. With `auto`, past their own share it covers others who owe you
 * (via: person), or with `cover` the amounts given for each; or, with `extra` "owe" / "keep", the
 * part past their own share is one extra row: you owe it back, or it's yours. Without `auto`, it's
 * for `person` alone (and `repays`, if given).
 * "out": you paid `person` back. `offset` first nets what they owe you against it (a settlement
 * and a repayment, both `offset`, moving nothing). With `auto` and no `repays`, past what you owe
 * them it covers others you owe (via: person), or with `cover` the amounts given; with `extra` "owe",
 * past all you owe them is one extra row they owe you back.
 * Callers add trip_id, date, note.
 * @param {Trip} trip @param {Entry[]} entries
 * @param {{ dir: "in" | "out", person: string, amount: number, how: string, auto?: boolean,
 *   repays?: string | null, offset?: boolean, extra?: "others" | "owe" | "keep",
 *   cover?: Record<string, number> }} f amount: minor units, besides any netting
 * @returns {{ error: string } | { error?: undefined, rows: ReimbRow[], parts: Array<[string, number]>,
 *   netted: number, rest: number, over: number }}
 *   parts: who each paid amount covers (an extra row isn't a part); rest: still owed between you and
 *   `person` that way after this; over: paid past what `person` owes ("in" with `auto`)
 */
export function reimburse(trip, entries, f) {
  const ps = tripPeople(trip, entries);
  const me = ps.find((p) => p.name === f.person);
  if (!me) return { error: f.dir === "out" ? "Pick who you paid." : "Pick who paid you back." };
  const a = Math.round(f.amount);
  const via = (/** @type {string} */ p) => (p !== f.person ? { via: f.person } : {});
  const link = f.repays ? { repays: f.repays } : {};
  if (f.dir === "out") {
    const x = f.repays ? entries.find((t) => t.id === f.repays) : undefined;
    const base = x
      ? Math.max(0, Number(x.my_share ?? 0) - (outByTx(trip, entries).back[x.id]?.[f.person] ?? 0))
      : me.oLeft;
    const off = f.offset ? Math.min(me.left, base) : 0;
    if (a + off <= 0) return { error: `Enter an amount above ${inr(0)}.` };
    /** @type {ReimbRow[]} */
    const net = off
      ? [
          { type: "settlement", payee: f.person, amount: off, payment_method: "offset", ...link },
          { type: "repayment", payee: f.person, amount: off, payment_method: "offset" },
        ]
      : [];
    // Paid past all you owe them: they owe the extra back, or (header, `cover`) it covers others you owe.
    const over = Math.max(0, a + off - me.oLeft);
    const own = Math.max(0, me.oLeft - off);
    if (over > 0 && f.extra === "owe") {
      /** @type {ReimbRow[]} */
      const paid =
        own > 0 ? [{ type: "settlement", payee: f.person, amount: own, payment_method: f.how, ...link }] : [];
      return {
        rows: [
          ...net,
          ...paid,
          { type: "settlement", payee: f.person, amount: over, payment_method: f.how, extra: "owe", ...link },
        ],
        parts: own > 0 ? [[f.person, own]] : [],
        netted: off,
        rest: 0,
        over,
      };
    }
    if (over > 0 && f.cover && f.auto && !x) {
      /** @type {Array<[string, number]>} */
      const parts = own > 0 ? [[f.person, own]] : [];
      let placed = 0;
      for (const [name, v0] of Object.entries(f.cover)) {
        const v = Math.round(v0);
        if (!(v > 0)) continue;
        const p = ps.find((q) => q.name === name && q.name !== f.person && q.oLeft > 0);
        if (!p) return { error: `You don’t owe ${name} anything.` };
        if (v > p.oLeft) return { error: `You only owe ${name} ${inr(p.oLeft)}.` };
        parts.push([name, v]);
        placed += v;
      }
      if (placed !== over) return { error: `Spread all of the extra ${inr(over)}: ${inr(placed)} placed so far.` };
      return {
        rows: [
          ...net,
          ...parts.map(
            ([p, v]) =>
              /** @type {ReimbRow} */ ({ type: "settlement", payee: p, amount: v, payment_method: f.how, ...via(p) }),
          ),
        ],
        parts,
        netted: off,
        rest: 0,
        over,
      };
    }
    if (f.auto && !x) {
      // Them first, then everyone else you still owe.
      const order = [me, ...ps.filter((p) => p.name !== f.person && p.oLeft > 0)];
      const cap = (/** @type {typeof me} */ p) => Math.max(0, p.oLeft - (p === me ? off : 0));
      const all = order.reduce((s, p) => s + cap(p), 0);
      if (a > all) return { error: `That’s ${inr(a - all)} more than you owe everyone together (${inr(all)}).` };
      /** @type {Array<[string, number]>} */
      const parts = [];
      let rem = a;
      for (const p of order) {
        const v = Math.min(cap(p), rem);
        if (v > 0) parts.push([p.name, v]);
        rem -= v;
      }
      const mineNow = parts.find((q) => q[0] === f.person)?.[1] ?? 0;
      return {
        rows: [
          ...net,
          ...parts.map(
            ([p, v]) =>
              /** @type {ReimbRow} */ ({ type: "settlement", payee: p, amount: v, payment_method: f.how, ...via(p) }),
          ),
        ],
        parts,
        netted: off,
        rest: me.oLeft - off - mineNow,
        over,
      };
    }
    if (a + off > me.oLeft)
      return {
        error: `You only owe ${f.person} ${inr(me.oLeft)}${off ? `, and ${inr(off)} of it is already netted out.` : "."}`,
      };
    /** @type {ReimbRow[]} */
    const paid = a ? [{ type: "settlement", payee: f.person, amount: a, payment_method: f.how, ...link }] : [];
    return { rows: [...net, ...paid], parts: a ? [[f.person, a]] : [], netted: off, rest: me.oLeft - a - off, over: 0 };
  }
  if (!(a > 0)) return { error: `Enter an amount above ${inr(0)}.` };
  /** @type {Array<[string, number]>} */
  const parts = [];
  /** @type {ReimbRow[]} */
  const more = [];
  const over = f.auto ? Math.max(0, a - me.left) : 0;
  const others = ps.filter((p) => p.name !== f.person && p.left > 0);
  if (over > 0 && f.extra && f.extra !== "others") {
    if (me.left > 0) parts.push([f.person, me.left]);
    more.push({ type: "repayment", payee: f.person, amount: over, payment_method: f.how, extra: f.extra, ...link });
  } else if (over > 0 && f.cover) {
    if (me.left > 0) parts.push([f.person, me.left]);
    let placed = 0;
    for (const [name, v0] of Object.entries(f.cover)) {
      const v = Math.round(v0);
      if (!(v > 0)) continue;
      const p = others.find((q) => q.name === name);
      if (!p) return { error: `${name} doesn’t owe you anything.` };
      if (v > p.left) return { error: `${name} only owes ${inr(p.left)}.` };
      parts.push([name, v]);
      placed += v;
    }
    if (placed !== over) return { error: `Spread all of the extra ${inr(over)}: ${inr(placed)} placed so far.` };
  } else if (f.auto) {
    const order = [me, ...others].filter((p) => p.left > 0);
    const all = order.reduce((s, p) => s + p.left, 0);
    if (a > all) return { error: `That’s ${inr(a - all)} more than everyone owes you together (${inr(all)}).` };
    let rem = a;
    for (const p of order) {
      const v = Math.min(p.left, rem);
      if (v > 0) parts.push([p.name, v]);
      rem -= v;
    }
  } else {
    if (a > me.left) return { error: `${f.person} only owes ${inr(me.left)}.` };
    parts.push([f.person, a]);
  }
  return {
    rows: [
      ...parts.map(
        ([p, v]) =>
          /** @type {ReimbRow} */ ({
            type: "repayment",
            payee: p,
            amount: v,
            payment_method: f.how,
            ...(p === f.person ? link : {}),
            ...via(p),
          }),
      ),
      ...more,
    ],
    parts,
    netted: 0,
    rest: me.left - (parts.find((q) => q[0] === f.person)?.[1] ?? 0),
    over,
  };
}

/**
 * Forgive the rest: after `rows` (Record reimbursement's), what `person` still owes is let go. Each
 * open share of theirs drops to what's paid back on it (gone at 0), so the rest counts as yours.
 * Only the linked or selected expenses when specified; none dated before `from` (closed cycles).
 * @param {Trip} trip @param {Entry[]} entries @param {Array<Partial<Entry> & { date: string }>} rows
 * @param {string} person @param {{ txId?: string | null, txIds?: string[], from?: string }} [opts]
 * @returns {{ changes: Array<{ id: string, shares: Record<string, number> }>, amount: number }}
 */
export function forgiveShares(trip, entries, rows, person, { txId = null, txIds, from = "" } = {}) {
  const now = new Date().toISOString();
  const sim = [
    ...entries,
    ...rows.map((r, i) => /** @type {Entry} */ ({ id: `new:${i}`, trip_id: trip.id ?? null, created_at: now, ...r })),
  ];
  const { back } = backByTx(trip, sim);
  /** @type {Array<{ id: string, shares: Record<string, number> }>} */
  const changes = [];
  let amount = 0;
  for (const x of entries) {
    if (
      !on(x, trip) ||
      x.type !== "expense" ||
      !x.shares ||
      !Object.hasOwn(x.shares, person) ||
      x.shares[person] == null
    )
      continue;
    if ((txIds ? !txIds.includes(x.id) : txId && x.id !== txId) || x.date < from || x.recorded_currency) continue;
    const got = back[x.id]?.[person] ?? 0,
      sh = Number(x.shares[person]);
    if (got >= sh) continue;
    amount += sh - got;
    const rest = Object.fromEntries(
      Object.entries(x.shares)
        .filter(([k]) => k !== person)
        .map(([k, v]) => [k, Number(v)]),
    );
    changes.push({ id: x.id, shares: got > 0 ? { ...rest, [person]: got } : rest });
  }
  return { changes, amount };
}

/**
 * The other way (you paid `person` back a rounded amount and they let the rest go): your share of
 * each expense they paid for you drops to what you've paid on it. One with nothing paid on it stays
 * (a share can't be 0). Same `txId` / `from` as forgiveShares.
 * @param {Trip} trip @param {Entry[]} entries @param {Array<Partial<Entry> & { date: string }>} rows
 * @param {string} person @param {{ txId?: string | null, from?: string }} [opts]
 * @returns {{ changes: Array<{ id: string, my_share: number }>, amount: number }}
 */
export function forgiveMine(trip, entries, rows, person, { txId = null, from = "" } = {}) {
  const now = new Date().toISOString();
  const sim = [
    ...entries,
    ...rows.map((r, i) => /** @type {Entry} */ ({ id: `new:${i}`, trip_id: trip.id ?? null, created_at: now, ...r })),
  ];
  const { back } = outByTx(trip, sim);
  /** @type {Array<{ id: string, my_share: number }>} */
  const changes = [];
  let amount = 0;
  for (const x of entries) {
    if (!on(x, trip) || x.type !== "expense" || x.paid_by !== person) continue;
    if ((txId && x.id !== txId) || x.date < from || x.recorded_currency) continue;
    const paid = back[x.id]?.[person] ?? 0,
      sh = Number(x.my_share ?? 0);
    if (paid <= 0 || paid >= sh) continue;
    amount += sh - paid;
    changes.push({ id: x.id, my_share: paid });
  }
  return { changes, amount };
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
  const scheduled = entries.filter(
    (t) => t.trip_id === trip.id && t.type === "expense" && t.date > today && t.date <= trip.end_date,
  );
  const own = entries.filter((t) => t.trip_id === trip.id && t.date <= today);
  const tx = own.filter((t) => t.type === "expense");
  const pre = tx.filter((t) => t.date < trip.start_date).reduce((s, t) => s + mine(t), 0);
  const during = tx.reduce((s, t) => s + mine(t), 0) - pre;
  // Someone else paid those: you paid nothing yet, you owe your share (iOwe).
  const paid = tx.reduce((s, t) => s + (t.paid_by ? 0 : Number(t.amount)), 0);
  const spent = pre + during;
  const people = trip.group_currency ? [] : owedBy(trip, own);
  const owing = trip.group_currency ? [] : iOwe(trip, own);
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
  const remainingDays = trip.ended_at || dayN === 0 ? 0 : Math.max(0, len - dayN);
  const byDay = new Map();
  for (const t of tx) {
    if (t.date >= trip.start_date && t.date <= trip.end_date) {
      byDay.set(t.date, (byDay.get(t.date) ?? 0) + mine(t));
    }
  }
  const spendingDays = [...byDay.values()].filter((amount) => amount > 0);
  const baseline = quantile(spendingDays, 0.5);
  const runRate =
    spendingDays.length < 2 || !dayN
      ? null
      : spendingDays.reduce((sum, amount) => sum + Math.min(amount, baseline * 3), 0) / dayN;
  const committed = remainingDays ? scheduled.reduce((sum, entry) => sum + mine(entry), 0) : 0;
  const projected = spent + committed + (runRate ?? 0) * remainingDays;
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
    forOthers: tx.reduce((s, t) => s + (t.paid_by ? 0 : othersOwe(t)), 0),
    people,
    owedTotal: people.reduce((s, p) => s + p.owed, 0),
    backTotal: people.reduce((s, p) => s + p.back, 0),
    outstanding: people.reduce((s, p) => s + p.left, 0),
    /** People who paid for you: what you owe them and have paid back. */
    owing,
    oweTotal: owing.reduce((s, p) => s + p.owe, 0),
    oweLeft: owing.reduce((s, p) => s + p.left, 0),
    drawn,
    budget,
    left: Math.max(0, budget - spent),
    over,
    len,
    dayN,
    upcoming: today < trip.start_date,
    done: today > trip.end_date,
    perDay,
    runRate,
    projected,
    projOver: Math.max(0, projected - budget),
    /** A day's spend that keeps the rest of the trip inside the budget. */
    keepPace: remainingDays ? Math.max(0, budget - spent - committed) / remainingDays : 0,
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
 * One trip's analysis (handoff v7 tripStats; decision E), from summarize. `daily`: your share spent
 * on each trip day (bookings excluded), null for days not reached yet; per day = trip-day spend ÷
 * days so far. `running`: the running total by date from the first booking (or the booking start)
 * to the trip's last day, up to today; `projected` carries an active trip on at its pace a day.
 * @param {Trip} trip @param {Entry[]} entries @param {{ today: string, goalHeld?: number | null }} opts
 */
export function tripStats(trip, entries, opts) {
  const { today } = opts;
  const sm = summarize(trip, entries, opts);
  const status = statusOf(trip, today);
  /** @type {Map<string, number>} */
  const byDate = new Map();
  for (const t of sm.tx) byDate.set(t.date, (byDate.get(t.date) ?? 0) + mine(t));
  const daily = Array.from({ length: sm.len }, (_, i) => {
    const date = addDaysStr(trip.start_date, i);
    return { date, amount: date > today ? null : (byDate.get(date) ?? 0) };
  });
  const dayN = daily.filter((d) => d.amount !== null).length;
  const perDay = dayN ? sm.during / dayN : 0;
  const biggest = daily.reduce(
    (m, d) => (d.amount !== null && d.amount > (m?.amount ?? 0) ? { date: d.date, amount: d.amount } : m),
    /** @type {{ date: string, amount: number } | null} */ (null),
  );
  const from = [trip.pre_from || trip.start_date, trip.start_date, ...byDate.keys()].sort()[0];
  const n = daysBetween(from, trip.end_date) + 1;
  const reached = Math.min(n, daysBetween(from, today) + 1);
  let total = 0;
  const running = Array.from({ length: Math.max(0, reached) }, (_, i) => {
    const date = addDaysStr(from, i);
    total += byDate.get(date) ?? 0;
    return { date, total };
  });
  const projected = status === "active" && sm.projected > sm.spent && reached < n ? sm.projected : 0;
  return {
    ...sm,
    status,
    byCat: byCategory(sm.tx),
    daily,
    dayN,
    perDay,
    biggest,
    /** Share of the trip's cost booked before it started, %. */
    bookedPct: Math.round((sm.pre / Math.max(1, sm.spent)) * 100),
    /** Nights, for "stay ₹X a night". */
    nights: Math.max(1, sm.len - 1),
    running: { from, startIndex: daysBetween(from, trip.start_date), days: n, points: running, projected },
  };
}

/**
 * "Against your other trips": this trip's per day against the average a day on every other trip
 * that has started (their trip-day spend over their days so far). Null until both have days.
 * @param {ReturnType<typeof tripStats>} st @param {Array<ReturnType<typeof tripStats>>} all every trip's stats
 * @returns {{ pct: number, avg: number } | null} pct: above (+) or below (−) the others' average
 */
export function vsOthers(st, all) {
  const others = all.filter((x) => x.trip.id !== st.trip.id && x.dayN > 0);
  const days = others.reduce((s, x) => s + x.dayN, 0);
  const avg = days ? others.reduce((s, x) => s + x.during, 0) / days : 0;
  return st.dayN && avg ? { pct: Math.round((st.perDay / avg - 1) * 100), avg } : null;
}

/**
 * All trips (handoff v7 "All trips"; decision E): every trip's stats, newest first, planned trips'
 * bookings included. Average trip over finished ones (past, or past their end); per day away over
 * every trip day so far; within budget over finished trips that had one; categories across trips;
 * trip money by month, from the first month with any to this month (24 at most).
 * @param {Trip[]} trips @param {Entry[]} entries @param {string} today
 * @param {(trip: Trip) => number} [held] what a goal trip's goal holds now (goalHeld), for open goal trips
 */
export function allTripsStats(trips, entries, today, held = () => 0) {
  const all = [...trips]
    .sort((a, b) => (a.start_date < b.start_date ? 1 : -1))
    .map((t) => tripStats(t, entries, { today, goalHeld: held(t) }));
  const taken = all.filter((x) => x.dayN > 0);
  const done = all.filter((x) => x.status === "past" || x.status === "finished");
  const judged = done.filter((x) => x.budget > 0);
  const total = all.reduce((s, x) => s + x.spent, 0);
  const days = taken.reduce((s, x) => s + x.dayN, 0);
  /** @type {Map<string | null, number>} */
  const cats = new Map();
  /** @type {Map<string, { total: number, byTrip: Record<string, number> }>} */
  const mon = new Map();
  for (const x of all) {
    for (const c of x.byCat) cats.set(c.category_id, (cats.get(c.category_id) ?? 0) + c.amount);
    for (const t of x.tx) {
      const m = mon.get(t.date.slice(0, 7)) ?? { total: 0, byTrip: {} };
      m.total += mine(t);
      m.byTrip[x.trip.id] = (m.byTrip[x.trip.id] ?? 0) + mine(t);
      mon.set(t.date.slice(0, 7), m);
    }
  }
  const keys = [...mon.keys(), today.slice(0, 7)].sort();
  /** @type {Array<{ month: string, total: number, byTrip: Record<string, number> }>} */
  const months = [];
  for (let k = keys[0]; k <= keys[keys.length - 1] && months.length < 24;) {
    months.push({ month: k, ...(mon.get(k) ?? { total: 0, byTrip: {} }) });
    const [y, m] = k.split("-").map(Number);
    k = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  }
  return {
    trips: all,
    total,
    days,
    avgDay: days ? taken.reduce((s, x) => s + x.during, 0) / days : 0,
    finished: done.length,
    avgTrip: done.length ? done.reduce((s, x) => s + x.spent, 0) / done.length : 0,
    bookedPct: Math.round((all.reduce((s, x) => s + x.pre, 0) / Math.max(1, total)) * 100),
    judged: judged.length,
    within: judged.filter((x) => x.spent <= x.budget).length,
    categories: [...cats.entries()]
      .map(([category_id, amount]) => ({ category_id, amount, pct: Math.round((amount / Math.max(1, total)) * 100) }))
      .filter((c) => c.amount > 0)
      .sort((a, b) => b.amount - a.amount),
    months,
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
